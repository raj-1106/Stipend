// End-to-end browser test: the exported site in Edge or Chrome, a mock wallet that forwards to a local anvil fork of
// X Layer, and the real TapeOut policy circuit. Nothing here touches mainnet.
//
// Setup (see the README): anvil fork on :8545, stack deployed, `npm run build`, site served on :3100.
//   cd web/e2e && npm i playwright-core viem && node e2e.mjs
// Environment overrides: RPC, APP, BROWSER_PATH, SHOTS_DIR.
import { chromium } from "playwright-core";
import { createPublicClient, createWalletClient, getAddress, http, parseAbi, parseEther, formatEther, toHex } from "viem";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const RPC = process.env.RPC ?? "http://127.0.0.1:8545";
const APP = process.env.APP ?? "http://127.0.0.1:3100";
const SHOTS = process.env.SHOTS_DIR ?? path.join(here, "shots");
const EDGE =
  process.env.BROWSER_PATH ??
  [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  ].find((p) => existsSync(p));
if (!EDGE) throw new Error("No browser found. Set BROWSER_PATH.");
mkdirSync(SHOTS, { recursive: true });

// Accounts come from the node, then are checksummed. Indexes 0 and 1 carry EIP-7702 code on the X Layer fork.
const anvilAccounts = (
  await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_accounts", params: [] }) })).json()
).result.map((a) => getAddress(a));
const [, , OWNER, AGENT, BOB, DAVE, STRANGER] = anvilAccounts;

const abi = parseAbi([
  "function spend(address to, uint256 amount, bytes memo) returns (uint8)",
  "function perTxCap() view returns (uint256)",
  "function paused() view returns (bool)",
]);
const chain = { id: 196, name: "X Layer fork", nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const pub = createPublicClient({ transport: http(RPC) });
const agentWallet = createWalletClient({ account: AGENT, chain, transport: http(RPC) });

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}
async function rpc(method, params = []) {
  const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}
const bal = async (a) => formatEther(await pub.getBalance({ address: a }));

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await context.addInitScript(({ owner, rpc }) => {
  window.ethereum = {
    request: async ({ method, params }) => {
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [owner];
      if (method === "eth_chainId") return "0xc4";
      if (method === "wallet_switchEthereumChain") return null;
      const res = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params ?? [] }) });
      const j = await res.json();
      if (j.error) {
        const e = new Error(j.error.message);
        e.code = j.error.code;
        e.data = j.error.data;
        throw e;
      }
      return j.result;
    },
    on() {},
    removeListener() {},
  };
}, { owner: OWNER, rpc: RPC });

const page = await context.newPage();
const consoleErrors = [];
const externalHosts = new Set();
page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
page.on("pageerror", (e) => consoleErrors.push("pageerror: " + e.message));
page.on("request", (r) => {
  const u = new URL(r.url());
  if (!["127.0.0.1", "localhost"].includes(u.hostname)) externalHosts.add(u.host);
});
const shot = (n) => page.screenshot({ path: path.join(SHOTS, n + ".png"), fullPage: true });
const text = async () => page.locator("body").innerText();
async function reload() {
  await page.reload();
  await page.waitForLoadState("networkidle");
}
async function waitText(t, timeout = 20000) {
  await page.getByText(t, { exact: false }).first().waitFor({ timeout });
}

try {
  // ---------------------------------------------------------------- create page
  await page.goto(APP + "/create/");
  await page.waitForLoadState("networkidle");
  await waitText("Create an agent vault");
  check("create page renders", true);
  await waitText("0x3C44");
  check("wallet shows as connected", true);

  await page.getByLabel("Agent key address").fill(OWNER);
  await waitText("The agent key must be different from your wallet");
  check("rejects agent == owner", await page.getByRole("button", { name: /Create vault/ }).isDisabled());

  await page.getByLabel("Agent key address").fill(AGENT);
  for (const r of [BOB, DAVE]) {
    await page.getByLabel("New recipient address").fill(r);
    await page.getByRole("button", { name: "Add", exact: true }).click();
  }
  check("summary reflects the form", (await text()).includes("At most 3 OKB can leave in any 24 hours, only to the 2 listed recipients"));
  await waitText("one-time");
  check("the creation fee is disclosed before signing", (await text()).includes("creation fee"));
  await shot("01-create");

  const submit = page.getByRole("button", { name: /Create vault and deposit 10 OKB/ });
  check("create button enabled when valid", await submit.isEnabled());
  const ownerBeforeCreate = parseFloat(await bal(OWNER));
  await submit.click();
  await page.waitForURL(/\/vault\/\?a=0x[0-9a-fA-F]{40}/, { timeout: 60000 });
  const vault = new URL(page.url()).searchParams.get("a");
  check("vault created and redirected", Boolean(vault), vault);
  const spentByOwner = ownerBeforeCreate - parseFloat(await bal(OWNER));
  check("owner paid the deposit plus the creation fee", spentByOwner > 10.0009 && spentByOwner < 10.01, `${spentByOwner.toFixed(5)} OKB incl. gas`);

  // ---------------------------------------------------------------- dashboard basics
  await waitText("Agent vault");
  await waitText("Stipend Policy v1");
  let t = await text();
  check("vault holds exactly the 10 OKB deposit (fee was not taken from it)", (await bal(vault)) === "10");
  check("dashboard lists both recipients", t.includes("0x15d3") && t.includes("0x9965"));
  check("dashboard shows Active", t.includes("Active"));
  await shot("02-dashboard-empty");

  // ---------------------------------------------------------------- agent spends, UI reacts
  const spend = (to, eth, memo = "") => agentWallet.writeContract({ address: vault, abi, functionName: "spend", args: [to, parseEther(eth), toHex(memo)] });
  const mined = (h) => pub.waitForTransactionReceipt({ hash: h });

  const strangerBefore = await pub.getBalance({ address: STRANGER });
  const bobStart = await pub.getBalance({ address: BOB });
  await mined(await spend(BOB, "0.1", "rebalance pool fee"));
  await mined(await spend(STRANGER, "0.1"));
  await reload();
  await waitText("Needs your approval");
  t = await text();
  check("first payment to a new recipient is held", t.includes("0.1 OKB") && t.includes("New recipient") && t.includes("rebalance pool fee"));
  check("non-listed recipient shows as denied", t.includes("Denied") && t.includes("Not on the recipient list"));
  check(
    "held and denied spends moved no funds",
    (await pub.getBalance({ address: STRANGER })) === strangerBefore && (await pub.getBalance({ address: BOB })) === bobStart,
  );
  const bobBefore = parseFloat(await bal(BOB));
  await shot("03-held-and-denied");

  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await waitText("Approve: done.");
  const bobAfter = parseFloat(await bal(BOB));
  check("approve pays the recipient on chain", Math.abs(bobAfter - bobBefore - 0.1) < 1e-9, `bob +${(bobAfter - bobBefore).toFixed(4)}`);
  await waitText("Paid before");
  check("recipient flips to Paid before", true);

  await mined(await spend(BOB, "0.2"));
  await mined(await spend(BOB, "0.8", "big one"));
  await mined(await spend(BOB, "1.5"));
  await reload();
  t = await text();
  check("small spend to a seen recipient is allowed", t.includes("Within all limits"));
  check("large spend is held", t.includes("Large spend"));
  check("over-cap spend is denied", t.includes("Over the per-spend cap"));
  await shot("04-activity");

  await page.getByRole("button", { name: "Reject", exact: true }).click();
  await waitText("Reject: done.");
  check("reject clears the held spend", !(await text()).includes("big one"));

  // ---------------------------------------------------------------- owner controls
  await page.getByRole("button", { name: "Lower limits now" }).click();
  await page.getByLabel("Per spend").fill("0.4");
  await page.getByLabel("Rolling 24 hours").fill("2");
  await page.getByLabel("Ask me above").fill("0.2");
  await page.getByRole("button", { name: "Lower limits", exact: true }).click();
  await waitText("Lower limits: done.");
  const cap = await pub.readContract({ address: vault, abi, functionName: "perTxCap" });
  check("tighten lowers the cap on chain", cap === parseEther("0.4"), formatEther(cap));

  await page.getByRole("button", { name: "Request higher limits" }).click();
  await page.getByLabel("Per spend").fill("0.1");
  await page.getByRole("button", { name: "Request change" }).click();
  const errToast = await page.locator(".toast-err").first().innerText({ timeout: 15000 }).catch(() => "(no error toast appeared)");
  check("raising below current is blocked by the contract", errToast.includes("not allowed"), errToast);
  await shot("04b-blocked-request");
  await page.getByRole("button", { name: "Request higher limits" }).click(); // close panel

  await page.getByRole("button", { name: "Pause vault" }).click();
  await waitText("Pause: done.");
  check("pause marks the vault paused", (await text()).includes("Paused") && (await pub.readContract({ address: vault, abi, functionName: "paused" })));
  // anvil mines a reverting tx instead of rejecting it, so check the receipt status (or a thrown error).
  let reverted = false;
  const balBeforePausedSpend = await pub.getBalance({ address: BOB });
  try {
    const rc = await mined(await spend(BOB, "0.05"));
    reverted = rc.status === "reverted";
  } catch {
    reverted = true;
  }
  check("agent cannot spend while paused", reverted && (await pub.getBalance({ address: BOB })) === balBeforePausedSpend);
  await shot("05-paused");

  await page.getByRole("button", { name: "Request unpause" }).click();
  await waitText("Change waiting");
  check("unpause is queued behind the delay", (await text()).includes("Unpause the vault"));
  check("apply is disabled before the delay", await page.getByRole("button", { name: "Apply", exact: true }).isDisabled());
  await rpc("evm_increaseTime", [3700]);
  await rpc("evm_mine");
  await reload();
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await waitText("Apply change: done.");
  check("apply after the delay unpauses", !(await pub.readContract({ address: vault, abi, functionName: "paused" })));

  const ownerBefore = parseFloat(await bal(OWNER));
  await page.getByRole("button", { name: "Request withdrawal" }).click();
  await page.getByLabel("Amount").fill("1");
  await page.getByRole("button", { name: "Review" }).click();
  check("withdraw shows a review step with amount and destination", (await text()).includes("Request to withdraw 1 OKB to"));
  await page.getByRole("button", { name: "Confirm request" }).click();
  await waitText("Request withdrawal: done.");
  await rpc("evm_increaseTime", [3700]);
  await rpc("evm_mine");
  await reload();
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await waitText("Apply change: done.");
  const ownerAfter = parseFloat(await bal(OWNER));
  check("withdrawal moves funds to the owner", ownerAfter - ownerBefore > 0.99, `owner +${(ownerAfter - ownerBefore).toFixed(4)}`);
  await shot("06-after-withdraw");

  // ---------------------------------------------------------------- read-only visitor
  const visitor = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const vp = await visitor.newPage();
  await vp.goto(`${APP}/vault/?a=${vault}`);
  await vp.waitForLoadState("networkidle");
  await vp.getByText("Agent vault").first().waitFor({ timeout: 20000 });
  const vt = await vp.locator("body").innerText();
  check("visitor without a wallet sees a read-only vault", vt.includes("You are viewing this vault") && vt.includes("No wallet found"));
  check("visitor cannot press Pause", await vp.getByRole("button", { name: "Pause vault" }).isDisabled());
  await visitor.close();

  // ---------------------------------------------------------------- policy page
  await page.goto(APP + "/policy/");
  await page.waitForLoadState("networkidle");
  await waitText("Every outcome of the policy");
  t = await text();
  check("policy page shows 5 / 3 / 120", /5\s*\n?\s*Allowed/.test(t) && /3\s*\n?\s*Held for you/.test(t) && /120\s*\n?\s*Denied/.test(t));
  check("default scenario is held", t.includes("Held for your approval") && t.includes("0x4f → output 0x02"));
  await page.getByRole("switch", { name: "First payment to this recipient" }).click();
  check("toggling to a known recipient allows it", (await text()).includes("Allowed") && (await text()).includes("0x0f → output 0x01"));
  await page.getByRole("switch", { name: "Recipient is on the list" }).click();
  check("breaking a hard limit denies it", (await text()).includes("It fails a hard limit: recipient is on the list"));
  await page.getByRole("button", { name: "Verify all 128 outcomes on-chain" }).click();
  await waitText("All 128 input combinations returned by the on-chain circuit match", 40000);
  check("all 128 rows verified against the live circuit", true);
  await shot("07-policy");

  // ---------------------------------------------------------------- mobile
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${APP}/vault/?a=${vault}`);
  await page.waitForLoadState("networkidle");
  await waitText("Agent vault");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check("no horizontal page scroll at phone width", overflow <= 1, `overflow ${overflow}px`);
  await shot("08-mobile-dashboard");
  await page.goto(APP + "/create/");
  await page.waitForLoadState("networkidle");
  const overflow2 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check("create page fits phone width", overflow2 <= 1, `overflow ${overflow2}px`);
  await shot("09-mobile-create");
} catch (e) {
  check("script ran to completion", false, e.message.split("\n")[0]);
  await shot("zz-failure").catch(() => {});
}

check("no browser console errors", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | "));
check("no requests to outside hosts", externalHosts.size === 0, [...externalHosts].join(", "));
await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
