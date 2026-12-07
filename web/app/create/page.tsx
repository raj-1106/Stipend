"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { decodeEventLog, type Address } from "viem";
import { Notice } from "@/components/ui";
import { leashFactoryAbi } from "@/lib/abi";
import { publicClient } from "@/lib/chain";
import { config, isConfigured, WINDOW_SECONDS } from "@/lib/config";
import { explainError } from "@/lib/errors";
import { asAddress, fmtOkb, parseOkb, shortAddr } from "@/lib/format";
import { writeAndWait } from "@/lib/tx";
import { loadOwnerVaults } from "@/lib/vault";
import { useWallet } from "@/lib/wallet";

const TIMELOCKS = [
  { label: "1 hour", seconds: 3600n },
  { label: "24 hours", seconds: 86_400n },
  { label: "7 days", seconds: 604_800n },
];

function OkbInput({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="input-unit">
      <input id={id} value={value} inputMode="decimal" onChange={(e) => onChange(e.target.value)} />
      <span className="unit">OKB</span>
    </div>
  );
}

function StepHeader({ n, title }: { n: number; title: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
      <span className="step">{n}</span>
      <h2>{title}</h2>
    </div>
  );
}

export default function CreateVaultPage() {
  const router = useRouter();
  const { account, client, wrongChain } = useWallet();

  const [agent, setAgent] = useState("");
  const [perTx, setPerTx] = useState("0.002");
  const [periodCap, setPeriodCap] = useState("0.005");
  const [large, setLarge] = useState("0.001");
  const [floor, setFloor] = useState("0.001");
  const [timelock, setTimelock] = useState(0);
  const [recipients, setRecipients] = useState<Address[]>([]);
  const [newRec, setNewRec] = useState("");
  const [deposit, setDeposit] = useState("0.01");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [myVaults, setMyVaults] = useState<Address[]>([]);

  // undefined until read; the create button stays disabled so the wallet never shows a wrong total
  const [creationFee, setCreationFee] = useState<bigint>();

  useEffect(() => {
    if (!config.factory) return;
    publicClient
      .readContract({ address: config.factory, abi: leashFactoryAbi, functionName: "creationFee" })
      .then(setCreationFee, () => setCreationFee(undefined));
  }, []);

  useEffect(() => {
    if (!account || !config.factory) return;
    loadOwnerVaults(config.factory, account).then(setMyVaults, () => setMyVaults([]));
  }, [account]);

  const agentAddr = asAddress(agent);
  const perTxWei = parseOkb(perTx);
  const periodWei = parseOkb(periodCap);
  const largeWei = parseOkb(large);
  const floorWei = parseOkb(floor);
  const depositWei = parseOkb(deposit);

  const problems: string[] = [];
  if (!agentAddr) problems.push("Enter the agent's address.");
  else if (account && agentAddr.toLowerCase() === account.toLowerCase())
    problems.push("The agent key must be different from your wallet.");
  if (perTxWei === undefined || perTxWei === 0n) problems.push("Per-spend cap must be above zero.");
  if (periodWei === undefined) problems.push("Enter the rolling cap.");
  if (largeWei === undefined) problems.push("Enter the ask-me limit.");
  if (floorWei === undefined) problems.push("Enter the balance floor.");
  if (depositWei === undefined) problems.push("Enter the initial deposit.");
  if (perTxWei !== undefined && periodWei !== undefined && perTxWei > periodWei)
    problems.push("The per-spend cap cannot be above the rolling cap.");
  if (perTxWei !== undefined && largeWei !== undefined && largeWei > perTxWei)
    problems.push("The ask-me limit cannot be above the per-spend cap.");
  if (recipients.length === 0) problems.push("Add at least one recipient the agent may pay.");

  const ready = problems.length === 0 && creationFee !== undefined && Boolean(account) && !wrongChain && isConfigured && !busy;
  const tl = TIMELOCKS[timelock];

  function addRecipient() {
    const a = asAddress(newRec);
    if (!a) {
      setError("That is not a valid address.");
      return;
    }
    if (!recipients.some((r) => r.toLowerCase() === a.toLowerCase())) setRecipients([...recipients, a]);
    setNewRec("");
    setError(undefined);
  }

  async function submit() {
    const wallet = client();
    if (!wallet || !account || !agentAddr || perTxWei === undefined || periodWei === undefined) return;
    if (largeWei === undefined || floorWei === undefined || depositWei === undefined) return;
    setBusy(true);
    setError(undefined);
    try {
      const receipt = await writeAndWait(wallet, {
        address: config.factory!,
        abi: leashFactoryAbi,
        functionName: "createVault",
        args: [
          {
            owner: account,
            agent: agentAddr,
            period: WINDOW_SECONDS,
            timelock: tl.seconds,
            floor: floorWei,
            perTxCap: perTxWei,
            periodCap: periodWei,
            largeThreshold: largeWei,
            circuits: config.processor!,
            circuitId: config.circuitId!,
          },
          recipients,
        ],
        value: depositWei + (creationFee ?? 0n),
      });
      let vault: Address | undefined;
      for (const log of receipt.logs) {
        try {
          const ev = decodeEventLog({ abi: leashFactoryAbi, data: log.data, topics: log.topics });
          if (ev.eventName === "VaultCreated") vault = ev.args.vault;
        } catch {
          // not a factory event
        }
      }
      if (!vault) throw new Error("The vault was created but its address could not be read from the receipt.");
      router.push(`/vault/?a=${vault}`);
    } catch (e) {
      setError(explainError(e));
      setBusy(false);
    }
  }

  return (
    <div className="page" style={{ paddingTop: 36, gap: 28 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <h1 style={{ margin: 0, fontSize: 32, lineHeight: 1.15, letterSpacing: "-0.02em" }}>Create an agent vault</h1>
        <p className="muted" style={{ margin: 0, fontSize: 16, lineHeight: 1.5, maxWidth: 620 }}>
          Give your agent a budget, not your keys. You set the rules once. A circuit on X Layer checks every spend against
          them.
        </p>
      </div>

      <div className="cols" style={{ gap: 28 }}>
        <form
          className="col-main"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <section className="card">
            <StepHeader n={1} title="Agent" />
            <div className="field">
              <label className="label" htmlFor="agent">
                Agent key address
              </label>
              <input
                id="agent"
                className="input mono"
                placeholder="0x… the key your agent signs with"
                value={agent}
                onChange={(e) => setAgent(e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
              <span className="help">The agent can only call spend. It can never withdraw, change rules or pause the vault.</span>
            </div>
          </section>

          <section className="card">
            <StepHeader n={2} title="Budget" />
            <div className="grid-2">
              <div className="field">
                <label className="label" htmlFor="pertx">
                  Per-spend cap
                </label>
                <OkbInput id="pertx" value={perTx} onChange={setPerTx} />
              </div>
              <div className="field">
                <label className="label" htmlFor="period">
                  Rolling cap (24 hours)
                </label>
                <OkbInput id="period" value={periodCap} onChange={setPeriodCap} />
              </div>
              <div className="field">
                <label className="label" htmlFor="large">
                  Ask me above
                </label>
                <OkbInput id="large" value={large} onChange={setLarge} />
              </div>
              <div className="field">
                <label className="label" htmlFor="floor">
                  Balance floor
                </label>
                <OkbInput id="floor" value={floor} onChange={setFloor} />
              </div>
              <div className="field span-2" style={{ gridColumn: "span 2" }}>
                <label className="label" htmlFor="timelock">
                  Delay before limits can be raised or funds withdrawn
                </label>
                <select
                  id="timelock"
                  className="select"
                  style={{ maxWidth: 240 }}
                  value={timelock}
                  onChange={(e) => setTimelock(Number(e.target.value))}
                >
                  {TIMELOCKS.map((t, i) => (
                    <option key={t.label} value={i}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <span className="help">Lowering limits and pausing are always instant.</span>
              </div>
            </div>
          </section>

          <section className="card">
            <StepHeader n={3} title="Who the agent may pay" />
            {recipients.length > 0 ? (
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
                {recipients.map((r) => (
                  <li
                    key={r}
                    style={{ display: "flex", alignItems: "center", gap: 12, border: "1px solid var(--line)", borderRadius: 10, padding: "6px 6px 6px 14px" }}
                  >
                    <span className="mono" style={{ flexGrow: 1, fontSize: 14, wordBreak: "break-all" }}>
                      {r}
                    </span>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Remove recipient ${shortAddr(r)}`}
                      onClick={() => setRecipients(recipients.filter((x) => x !== r))}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <label htmlFor="newrec" className="sr-only">
                New recipient address
              </label>
              <input
                id="newrec"
                className="input mono"
                style={{ flex: "1 1 240px", width: "auto", borderStyle: "dashed" }}
                placeholder="0x… address to allow"
                value={newRec}
                onChange={(e) => setNewRec(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addRecipient();
                  }
                }}
                autoComplete="off"
                spellCheck={false}
              />
              <button type="button" className="btn" onClick={addRecipient}>
                Add
              </button>
            </div>
            <span className="help">
              The first payment to each recipient waits for your approval. After that, small payments to them go through on
              their own.
            </span>
          </section>

          <section className="card">
            <StepHeader n={4} title="Rules and funding" />
            <div style={{ display: "flex", gap: 14, alignItems: "flex-start", border: "2px solid var(--ink)", borderRadius: 12, padding: 16 }}>
              <span style={{ width: 18, height: 18, borderRadius: 999, border: "5px solid var(--ink)", flexShrink: 0, marginTop: 2, boxSizing: "border-box" }} />
              <div style={{ display: "flex", flexDirection: "column", gap: 4, flexGrow: 1 }}>
                <span style={{ fontSize: 15, fontWeight: 600 }}>
                  Stipend Policy v1 <span className="chip chip-allow" style={{ marginLeft: 6 }}>Recommended</span>
                </span>
                <span className="help">
                  7 checks, 15 gates. Allows, holds for you, or denies. <Link href="/policy/">See every outcome</Link>
                </span>
              </div>
            </div>
            <div className="field" style={{ maxWidth: 240 }}>
              <label className="label" htmlFor="fund">
                Initial deposit
              </label>
              <OkbInput id="fund" value={deposit} onChange={setDeposit} />
            </div>
          </section>
        </form>

        <aside className="col-side">
          <section className="card">
            <h2>What this vault will do</h2>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 14, fontSize: 14, lineHeight: 1.5 }}>
              <li style={{ display: "flex", gap: 10 }}>
                <span className="chip chip-allow" style={{ height: 22, alignSelf: "flex-start" }}>✓</span>
                <span>
                  <strong>Allows</strong> up to {perTxWei !== undefined ? fmtOkb(perTxWei) : "…"} OKB per spend and{" "}
                  {periodWei !== undefined ? fmtOkb(periodWei) : "…"} OKB per rolling 24 hours, to listed recipients you have
                  already approved.
                </span>
              </li>
              <li style={{ display: "flex", gap: 10 }}>
                <span className="chip chip-hold" style={{ height: 22, alignSelf: "flex-start" }}>◔</span>
                <span>
                  <strong>Holds for you</strong> the first payment to any recipient, and any spend above{" "}
                  {largeWei !== undefined ? fmtOkb(largeWei) : "…"} OKB.
                </span>
              </li>
              <li style={{ display: "flex", gap: 10 }}>
                <span className="chip chip-deny" style={{ height: 22, alignSelf: "flex-start" }}>✕</span>
                <span>
                  <strong>Denies</strong> anyone not on the list, anything over the caps, and anything that leaves less than{" "}
                  {floorWei !== undefined ? fmtOkb(floorWei) : "…"} OKB.
                </span>
              </li>
              <li style={{ display: "flex", gap: 10 }}>
                <span className="chip chip-neutral" style={{ height: 22, alignSelf: "flex-start" }}>‖</span>
                <span>
                  <strong>You can pause instantly.</strong> Raising limits or withdrawing waits {tl.label}.
                </span>
              </li>
            </ul>
            <div style={{ background: "var(--ink)", color: "#fff", borderRadius: 12, padding: 16, display: "flex", flexDirection: "column", gap: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", color: "#b7c2bb" }}>
                If the agent key is stolen
              </span>
              <span style={{ fontSize: 15, lineHeight: 1.5 }}>
                At most <strong>{periodWei !== undefined ? fmtOkb(periodWei) : "…"} OKB</strong> can leave in any 24 hours, only
                to the {recipients.length} listed recipient{recipients.length === 1 ? "" : "s"}, until you pause.
              </span>
            </div>
          </section>

          <section className="card-warn">
            <span style={{ fontSize: 14, fontWeight: 600, color: "#6b3a00" }}>About the circuit</span>
            <span style={{ fontSize: 13, lineHeight: 1.5, color: "#5a3a12" }}>
              The rules run on a TapeOut circuit on X Layer. TapeOut contracts are third-party, upgradeable and unaudited. The
              vault re-checks every hard limit itself, so a faulty circuit cannot allow more than the caps.
            </span>
          </section>

          {problems.length > 0 && (agent || recipients.length > 0) ? (
            <ul className="help" style={{ margin: 0, paddingLeft: 18 }}>
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : null}
          {error ? <Notice kind="err">{error}</Notice> : null}
          <button type="button" className="btn btn-primary btn-big" disabled={!ready} onClick={() => void submit()}>
            {busy ? "Waiting for your wallet…" : `Create vault and deposit ${depositWei !== undefined ? fmtOkb(depositWei) : "…"} OKB`}
          </button>
          <span className="help" style={{ textAlign: "center" }}>
            {!account ? "Connect your wallet to continue. " : wrongChain ? "Switch your wallet to X Layer. " : ""}
            {creationFee ? `Stipend charges a one-time ${fmtOkb(creationFee)} OKB creation fee, paid when you sign. ` : ""}Network fee is estimated live in your wallet before you sign.
          </span>

          {myVaults.length > 0 ? (
            <section className="card">
              <h2>Your vaults</h2>
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
                {myVaults.map((v) => (
                  <li key={v}>
                    <Link className="mono" href={`/vault/?a=${v}`}>
                      {shortAddr(v)}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
