#!/usr/bin/env node
// Publishes the static export (web/out) to a TapeOut circuit container on X Layer, so the site is served by DeWEB.
//
//   node scripts/publish-deweb.mjs --processor 0x… --circuit-id 1                 # real chain, asks for your key
//   node scripts/publish-deweb.mjs --processor 0x… --circuit-id 1 --dry-run       # print the plan, send nothing
//   node scripts/publish-deweb.mjs … --rpc http://127.0.0.1:8545 --sender 0x… --yes   # local fork, unlocked account
//
// Safety: no key is read from a file, env var or argument. On a real chain the key is typed into a hidden prompt and
// kept in memory only. The script prints every cost and waits for you to type "yes" before sending anything.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import {
  createPublicClient, createWalletClient, formatEther, getAddress, http, parseAbi, toHex, zeroHash, defineChain,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

// X Layer (chain 196) addresses from TapeKit's kernel config. Each is re-verified on chain below before use.
const REGISTRY = "0xd6efb7adcc9c83dc4924ad56f6a8e4e969b9adb6";
const OPENER = "0x536add8f30f03b69f6fbf29d425a816a0dc50106";
const FACTORY = "0x1f09daefa827f02cbb40967cc91b259763760761";
const REGISTRY_IMPL = "0xa85c4143d1d4a77f54b8e4ecc9e6d1418afea45f";
const IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const CHUNK_MAX = 24_000;
const MAX_FILE = 8_400_000;

const registryAbi = parseAbi([
  "function fileInfo(address container, string path) view returns (uint32 size, string contentType, bytes32 sha256Hash, uint40 updatedAt, uint256 chunkCount)",
  "function putFile(address container, string path, string contentType, bytes32 sha256Hash, bytes data)",
  "function appendChunk(address container, string path, uint256 expectIndex, bytes data)",
  "function pathCount(address container) view returns (uint256)",
]);
const openerAbi = parseAbi([
  "function FEE() view returns (uint256)",
  "function accountOf(address circuits, uint256 tokenId) view returns (address)",
  "function isOpened(address circuits, uint256 tokenId) view returns (bool)",
  "function open(address circuits, uint256 tokenId) payable returns (address)",
]);
const circuitsAbi = parseAbi(["function ownerOf(uint256 tokenId) view returns (address)"]);
const factoryAbi = parseAbi(["function cpuCount() view returns (uint256)", "function cpuAt(uint256 i) view returns (address)"]);

const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".json": "application/json", ".txt": "text/plain; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
  ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".map": "application/json", ".webmanifest": "application/manifest+json",
};

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
}
const flag = (name) => process.argv.includes(`--${name}`);
const die = (m) => {
  console.error(`\nError: ${m}`);
  process.exit(1);
};

function walk(dir, base = dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? walk(p, base) : [path.relative(base, p).split(path.sep).join("/")];
  });
}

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

const rpc = arg("rpc", process.env.NEXT_PUBLIC_RPC_URL ?? "https://rpc.xlayer.tech");
const dir = path.resolve(arg("dir", "out"));
const processor = arg("processor", process.env.NEXT_PUBLIC_PROCESSOR);
const circuitId = BigInt(arg("circuit-id", process.env.NEXT_PUBLIC_CIRCUIT_ID ?? "-1"));
const sender = arg("sender");
const dryRun = flag("dry-run");
if (!processor || circuitId < 0n) die("Pass --processor <address> and --circuit-id <n>.");

const chain = defineChain({ id: 196, name: "X Layer", nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } });
const pub = createPublicClient({ chain, transport: http(rpc) });

// ---- 1. verify the chain and the contracts we are about to write to --------------------------------------------
if ((await pub.getChainId()) !== 196) die("This RPC is not chain 196.");
for (const [name, a] of [["SiteRegistry", REGISTRY], ["Opener", OPENER], ["TapeOut factory", FACTORY], ["Processor", processor]]) {
  if (!(await pub.getCode({ address: a }))) die(`${name} ${a} has no code on this chain.`);
}
const slot = await pub.getStorageAt({ address: REGISTRY, slot: IMPL_SLOT });
if (!slot || !slot.toLowerCase().endsWith(REGISTRY_IMPL.slice(2))) die("SiteRegistry implementation is not the one TapeKit pins. Refusing to write.");
if (!(await pub.readContract({ address: FACTORY, abi: factoryAbi, functionName: "cpuCount" }))) die("Factory reports no processors.");

// ---- 2. read the build ------------------------------------------------------------------------------------------
let files;
try {
  files = walk(dir).sort();
} catch {
  die(`Cannot read ${dir}. Run "npm run build" first.`);
}
if (!files.includes("index.html")) die("The build has no index.html at its root.");
const plan = files.map((rel) => {
  const data = readFileSync(path.join(dir, rel));
  if (data.length > MAX_FILE) die(`${rel} is ${data.length} bytes, over the ${MAX_FILE} byte limit.`);
  if (rel === "sw.js" || rel.startsWith(".tape/")) die(`${rel} is a path DeWEB reserves for its gateway.`);
  const ext = path.extname(rel);
  const chunks = [];
  for (let o = 0; o < data.length; o += CHUNK_MAX) chunks.push(data.subarray(o, o + CHUNK_MAX));
  return { rel, data, chunks, hash: `0x${createHash("sha256").update(data).digest("hex")}`, type: TYPES[ext] ?? "application/octet-stream" };
});
const totalBytes = plan.reduce((n, f) => n + f.data.length, 0);
const totalChunks = plan.reduce((n, f) => n + Math.max(1, f.chunks.length), 0);

// ---- 3. container and ownership ---------------------------------------------------------------------------------
const container = await pub.readContract({ address: OPENER, abi: openerAbi, functionName: "accountOf", args: [processor, circuitId] });
const opened = await pub.readContract({ address: OPENER, abi: openerAbi, functionName: "isOpened", args: [processor, circuitId] });
const openFee = await pub.readContract({ address: OPENER, abi: openerAbi, functionName: "FEE" });
const holder = await pub.readContract({ address: processor, abi: circuitsAbi, functionName: "ownerOf", args: [circuitId] });
const gasPrice = await pub.getGasPrice();

// resume support: skip files already stored with the same hash
const todo = [];
for (const f of plan) {
  let same = false;
  if (opened) {
    const info = await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: "fileInfo", args: [container, f.rel] });
    same = info[4] > 0n && info[2] === f.hash && info[0] === f.data.length;
  }
  if (!same) todo.push(f);
}
const todoChunks = todo.reduce((n, f) => n + Math.max(1, f.chunks.length), 0);
const todoBytes = todo.reduce((n, f) => n + f.data.length, 0);
// Each chunk is stored as contract code: about 200 gas per byte plus roughly 60k of overhead per transaction.
const estGas = BigInt(todoBytes) * 200n + BigInt(todoChunks) * 60_000n;
const estCost = estGas * gasPrice + (opened ? 0n : openFee);

console.log("\nDeWEB publish plan");
console.log("------------------");
console.log(`chain               X Layer (196) via ${rpc}`);
console.log(`site folder         ${dir}`);
console.log(`files               ${plan.length} (${(totalBytes / 1024).toFixed(0)} KB, ${totalChunks} chunks)`);
console.log(`already on chain    ${plan.length - todo.length} files unchanged, ${todo.length} to send (${todoChunks} transactions)`);
console.log(`processor           ${getAddress(processor)}`);
console.log(`circuit id          ${circuitId}  (holder ${getAddress(holder)})`);
console.log(`container           ${container}  (${opened ? "already open" : `NOT open: opening costs ${formatEther(openFee)} OKB`})`);
console.log(`SiteRegistry        ${getAddress(REGISTRY)}`);
console.log(`gas price           ${gasPrice} wei`);
console.log(`estimated cost      about ${formatEther(estCost)} OKB (estimate; the wallet's real figure may differ)`);
if (dryRun || todo.length === 0 && opened) {
  console.log(todo.length === 0 && opened ? "\nNothing to send. The site on chain already matches this build." : "\nDry run: nothing was sent.");
  process.exit(0);
}

// ---- 4. signer ----------------------------------------------------------------------------------------------------
let account;
if (sender) {
  account = getAddress(sender);
} else {
  let key = await hiddenPrompt("Private key for the circuit holder (typed hidden, never saved): ");
  if (!key.startsWith("0x")) key = `0x${key}`;
  try {
    account = privateKeyToAccount(key);
  } catch {
    die("That is not a valid private key.");
  }
  key = "";
}
const addr = typeof account === "string" ? account : account.address;
if (addr.toLowerCase() !== holder.toLowerCase()) die(`The signer ${addr} does not hold circuit #${circuitId} (holder is ${holder}). Only the holder can write the site.`);
const wallet = createWalletClient({ account, chain, transport: http(rpc) });

if (!flag("yes")) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ans = (await rl.question(`\nSend ${todoChunks + (opened ? 0 : 1)} transactions from ${addr} to ${getAddress(REGISTRY)}? Type "yes" to continue: `)).trim();
  rl.close();
  if (ans !== "yes") die("Not confirmed. Nothing was sent.");
}

// ---- 5. send ------------------------------------------------------------------------------------------------------
async function send(label, req) {
  const hash = await wallet.writeContract({ ...req, account });
  const rc = await pub.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") die(`${label} reverted (tx ${hash}).`);
}

if (!opened) {
  process.stdout.write(`opening container (${formatEther(openFee)} OKB)… `);
  await send("open", { address: OPENER, abi: openerAbi, functionName: "open", args: [processor, circuitId], value: openFee });
  console.log("done");
}
let n = 0;
for (const f of todo) {
  const chunks = f.chunks.length ? f.chunks : [new Uint8Array()];
  process.stdout.write(`[${++n}/${todo.length}] ${f.rel} (${f.data.length} B, ${chunks.length} chunk${chunks.length > 1 ? "s" : ""})… `);
  await send(`putFile ${f.rel}`, { address: REGISTRY, abi: registryAbi, functionName: "putFile", args: [container, f.rel, f.type, f.hash, toHex(chunks[0])] });
  for (let i = 1; i < chunks.length; i++) {
    await send(`appendChunk ${f.rel}#${i}`, { address: REGISTRY, abi: registryAbi, functionName: "appendChunk", args: [container, f.rel, BigInt(i), toHex(chunks[i])] });
  }
  console.log("ok");
}

// ---- 6. verify what is on chain ----------------------------------------------------------------------------------
let bad = 0;
for (const f of plan) {
  const info = await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: "fileInfo", args: [container, f.rel] });
  if (info[2] !== f.hash || info[0] !== f.data.length || info[4] !== BigInt(Math.max(1, f.chunks.length))) {
    bad++;
    console.error(`MISMATCH ${f.rel}`);
  }
}
const count = await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: "pathCount", args: [container] });
console.log(`\nverified ${plan.length - bad}/${plan.length} files against their SHA-256 on chain; container holds ${count} paths`);
if (bad) process.exit(1);
console.log(`container ${container}`);
let procIndex = "?";
const cnt = Number(await pub.readContract({ address: FACTORY, abi: factoryAbi, functionName: "cpuCount" }));
for (let i = 0; i < cnt; i++) {
  if ((await pub.readContract({ address: FACTORY, abi: factoryAbi, functionName: "cpuAt", args: [BigInt(i)] })).toLowerCase() === processor.toLowerCase()) procIndex = String(i);
}
console.log(`on-chain name (once bound) ${circuitId}.2.${procIndex}.tape   (name format from TapeKit config, not verified on a real gateway)`);
void zeroHash;
