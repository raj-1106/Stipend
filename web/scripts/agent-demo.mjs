#!/usr/bin/env node
// Plays the AI agent against a Stipend vault, so the demo shows every verdict live on the dashboard.
//
//   node scripts/agent-demo.mjs --vault 0x… --rpc https://rpc.xlayer.tech            # asks for the agent key (hidden)
//   node scripts/agent-demo.mjs --vault 0x… --rpc http://127.0.0.1:8545 --sender 0x… --yes   # fork, unlocked account
//
// The agent key only ever calls spend(), so the most this script can do is what the vault's own limits allow.
// No key is read from a file, env var or argument. On a real chain it is typed into a hidden prompt and kept in memory.
//
// Scenario (amounts scale from the vault's own caps, so it fits any vault):
//   1. small spend to a listed recipient          -> held the first time (new recipient)
//   2. the same spend after you approve it        -> allowed (run again with --step 2)
//   3. spend to an address that is not listed     -> denied
//   4. spend above the per-spend cap              -> denied
//   5. spend above the ask-me limit               -> held for approval

import { createInterface } from "node:readline/promises";
import { createPublicClient, createWalletClient, defineChain, formatEther, getAddress, http, parseAbi, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const abi = parseAbi([
  "function spend(address to, uint256 amount, bytes memo) returns (uint8)",
  "function agent() view returns (address)",
  "function perTxCap() view returns (uint256)",
  "function largeThreshold() view returns (uint256)",
  "function paused() view returns (bool)",
  "function recipients() view returns (address[])",
  "function allowed(address) view returns (bool)",
  "function seen(address) view returns (bool)",
  "function activityCount() view returns (uint256)",
  "function recentActivity(uint256 max) view returns ((address to, uint64 time, uint8 verdict, uint8 bits, uint256 amount)[])",
]);

const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i === -1 ? d : process.argv[i + 1];
};
const die = (m) => {
  console.error(`\nError: ${m}`);
  process.exit(1);
};

const vault = arg("vault");
const rpc = arg("rpc", "https://rpc.xlayer.tech");
const sender = arg("sender");
const step = arg("step", "all"); // all | 1 | 2 | 3 | 4 | 5
if (!vault) die("Pass --vault <address>.");

const chain = defineChain({ id: 196, name: "X Layer", nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } });
const pub = createPublicClient({ chain, transport: http(rpc) });
if ((await pub.getChainId()) !== 196) die("This RPC is not chain 196.");
if (!(await pub.getCode({ address: vault }))) die(`No contract at ${vault} on this chain.`);

async function hiddenPrompt(label) {
  if (!process.stdin.isTTY) die("A real chain needs an interactive terminal so the key can be typed hidden.");
  process.stdout.write(label);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding("utf8");
  return new Promise((resolve) => {
    let s = "";
    process.stdin.on("data", function onData(ch) {
      for (const c of ch) {
        if (c === "\r" || c === "\n" || c === "\u0004") {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.removeListener("data", onData);
          process.stdout.write("\n");
          return resolve(s.trim());
        }
        if (c === "\u0003") process.exit(130);
        if (c === "\u007f") s = s.slice(0, -1);
        else s += c;
      }
    });
  });
}

const read = (functionName, args = []) => pub.readContract({ address: vault, abi, functionName, args });
const [agentAddr, perTx, large, paused, recs] = await Promise.all([read("agent"), read("perTxCap"), read("largeThreshold"), read("paused"), read("recipients")]);
if (paused) die("The vault is paused, so the agent cannot spend. Unpause it from the dashboard first.");
const listed = [];
for (const r of recs) if (await read("allowed", [r])) listed.push(r);
if (!listed.length) die("This vault has no allowed recipients.");

let account;
if (sender) account = getAddress(sender);
else {
  let key = await hiddenPrompt("Agent private key (typed hidden, never saved): ");
  if (!key.startsWith("0x")) key = `0x${key}`;
  try {
    account = privateKeyToAccount(key);
  } catch {
    die("That is not a valid private key.");
  }
  key = "";
}
const who = typeof account === "string" ? account : account.address;
if (who.toLowerCase() !== agentAddr.toLowerCase()) die(`${who} is not this vault's agent (${agentAddr}). Only the agent key can spend.`);
const wallet = createWalletClient({ account, chain, transport: http(rpc) });

const target = listed[0];
const seen = await read("seen", [target]);
const small = large / 4n > 0n ? large / 4n : 1n; // a quarter of the ask-me limit
const nobody = getAddress("0x000000000000000000000000000000000000dEaD");

const all = [
  { n: "1", title: seen ? "small spend to a listed recipient (already paid before, so it should be allowed)" : "small spend to a listed recipient (first payment, so it should be held)", to: target, amount: small, memo: "pay data provider" },
  { n: "2", title: "small spend to the same recipient (allowed once you have approved step 1, otherwise still held)", to: target, amount: small, memo: "pay data provider again" },
  { n: "3", title: "spend to an address that is not on the list (should be denied)", to: nobody, amount: small, memo: "unknown address" },
  { n: "4", title: "spend above the per-spend cap (should be denied)", to: target, amount: perTx + 1n, memo: "oversized spend" },
  { n: "5", title: "spend above the ask-me limit (should be held for approval)", to: target, amount: large + 1n <= perTx ? large + 1n : perTx, memo: "large rebalance" },
];
const plan = step === "all" ? all : all.filter((s) => s.n === step);
if (!plan.length) die("--step must be all, 1, 2, 3, 4 or 5.");

console.log(`\nAgent ${who}\nVault ${getAddress(vault)} on ${rpc}\nCaps: ${formatEther(perTx)} per spend, ask above ${formatEther(large)}\n`);
for (const s of plan) console.log(`  ${s.n}. ${s.title}: ${formatEther(s.amount)} OKB to ${s.to}`);

if (!process.argv.includes("--yes")) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const a = (await rl.question(`\nSend ${plan.length} spend transaction(s) from the agent? They can move at most what the vault's limits allow. Type "yes": `)).trim();
  rl.close();
  if (a !== "yes") die("Not confirmed. Nothing was sent.");
}

const WORD = ["DENIED", "ALLOWED", "HELD for owner approval"];
for (const s of plan) {
  const before = await read("activityCount");
  try {
    const hash = await wallet.writeContract({ address: vault, abi, functionName: "spend", args: [s.to, s.amount, toHex(s.memo)], account });
    const rc = await pub.waitForTransactionReceipt({ hash });
    if (rc.status !== "success") throw new Error("transaction reverted");
    const after = await read("activityCount");
    const [row] = after > before ? await read("recentActivity", [1n]) : [];
    console.log(`  ${s.n}. ${row ? WORD[row.verdict] : "no decision recorded"}  (${formatEther(s.amount)} OKB, tx ${hash.slice(0, 12)}…)`);
  } catch (e) {
    console.log(`  ${s.n}. REJECTED by the vault: ${(e.shortMessage ?? e.message).split("\n")[0]}`);
  }
}
console.log("\nOpen the dashboard to see each decision and approve or reject the held spends.");
