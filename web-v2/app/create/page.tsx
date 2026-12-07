"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { decodeEventLog, type Address } from "viem";
import { AddressChip, Notice, Pill, Skeleton, Stepper } from "@/components/ui";
import { leashFactoryAbi } from "@/lib/abi";
import { publicClient } from "@/lib/chain";
import { config, isConfigured, WINDOW_SECONDS } from "@/lib/config";
import { explainError } from "@/lib/errors";
import { asAddress, fmtOkb, parseOkb, shortAddr } from "@/lib/format";
import { writeAndWait } from "@/lib/tx";
import { useWallet } from "@/lib/wallet";

const TIMELOCKS = [
  { label: "1 hour", seconds: 3600n },
  { label: "24 hours", seconds: 86_400n },
  { label: "7 days", seconds: 604_800n },
];

function OkbInput({ id, value, onChange, describedBy }: { id: string; value: string; onChange: (v: string) => void; describedBy?: string }) {
  return (
    <div className="input-unit">
      <input
        id={id}
        className="mono"
        value={value}
        inputMode="decimal"
        autoComplete="off"
        aria-describedby={describedBy}
        onChange={(e) => onChange(e.target.value)}
      />
      <span className="unit">OKB</span>
    </div>
  );
}

function StepHeader({ n, title, id }: { n: number; title: string; id: string }) {
  return (
    <div className="row">
      <span className="step">{n}</span>
      <h2 id={id}>{title}</h2>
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

  // undefined until read; the create button stays disabled so the wallet never shows a wrong total
  const [creationFee, setCreationFee] = useState<bigint>();

  useEffect(() => {
    if (!config.factory) return;
    publicClient
      .readContract({ address: config.factory, abi: leashFactoryAbi, functionName: "creationFee" })
      .then(setCreationFee, () => setCreationFee(undefined));
  }, []);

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

  // A step is done when the fields it owns validate; no gating, the stepper only reflects progress.
  const agentOk = Boolean(agentAddr) && !(account && agentAddr?.toLowerCase() === account.toLowerCase());
  const budgetOk =
    perTxWei !== undefined &&
    perTxWei > 0n &&
    periodWei !== undefined &&
    largeWei !== undefined &&
    floorWei !== undefined &&
    perTxWei <= periodWei &&
    largeWei <= perTxWei;
  const doneFlags = [agentOk, budgetOk, recipients.length > 0, depositWei !== undefined];
  const firstOpen = doneFlags.indexOf(false);
  const current = firstOpen === -1 ? doneFlags.length - 1 : firstOpen;
  const steps = [
    { id: "agent", label: "Agent" },
    { id: "budget", label: "Budget" },
    { id: "recipients", label: "Who the agent may pay" },
    { id: "funding", label: "Rules and funding" },
  ].map((s, i) => ({ ...s, done: doneFlags[i] && (i < current || firstOpen === -1) }));
  const agentInvalid = agent !== "" && !agentOk;
  const agentError = !agentInvalid
    ? undefined
    : !agentAddr
      ? "Enter the agent's address."
      : "The agent key must be different from your wallet.";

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
    <div className="page">
      <div className="stack" style={{ gap: 8 }}>
        <h1>Create an agent vault</h1>
        <p className="muted" style={{ margin: 0, maxWidth: 640 }}>
          Give your agent a budget, not your keys. You set the rules once. A circuit on X Layer checks every spend against
          them.
        </p>
      </div>

      <Stepper steps={steps} current={current} />

      <div className="cols">
        <form
          className="col-main"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <section className="card" id="agent" aria-labelledby="agent-h" style={{ scrollMarginTop: 80 }}>
            <StepHeader n={1} title="Agent" id="agent-h" />
            <div className="field">
              <label className="label" htmlFor="agent-key">
                Agent key address
              </label>
              <input
                id="agent-key"
                className={`input mono${agentInvalid ? " is-invalid" : ""}`}
                placeholder="0x… the key your agent signs with"
                value={agent}
                onChange={(e) => setAgent(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={agentInvalid}
                aria-describedby={agentError ? "agent-error agent-help" : "agent-help"}
              />
              {agentError ? (
                <span id="agent-error" className="error">
                  {agentError}
                </span>
              ) : null}
              <span id="agent-help" className="help">
                The agent can only call spend. It can never withdraw, change rules or pause the vault.
              </span>
            </div>
          </section>

          <section className="card" id="budget" aria-labelledby="budget-h" style={{ scrollMarginTop: 80 }}>
            <StepHeader n={2} title="Budget" id="budget-h" />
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
                <OkbInput id="floor" value={floor} onChange={setFloor} describedBy="floor-help" />
                <span id="floor-help" className="help">
                  Cannot be changed later.
                </span>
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
                  aria-describedby="timelock-help"
                >
                  {TIMELOCKS.map((t, i) => (
                    <option key={t.label} value={i}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <span id="timelock-help" className="help">
                  Lowering limits and pausing are always instant. Fixed at creation. Cannot be changed.
                </span>
              </div>
            </div>
          </section>

          <section className="card" id="recipients" aria-labelledby="recipients-h" style={{ scrollMarginTop: 80 }}>
            <StepHeader n={3} title="Who the agent may pay" id="recipients-h" />
            {recipients.length > 0 ? (
              <ul className="stack" style={{ gap: 8, listStyle: "none", margin: 0, padding: 0 }}>
                {recipients.map((r) => (
                  <li key={r} className="row" style={{ flexWrap: "nowrap", justifyContent: "space-between", gap: 8 }}>
                    <AddressChip address={r} full copy={false} />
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
            <div className="row" style={{ gap: 8 }}>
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
              <button type="button" className="btn btn-secondary" onClick={addRecipient}>
                Add
              </button>
            </div>
            <span className="help">
              The first payment to each recipient waits for your approval. After that, small payments to them go through on
              their own.
            </span>
          </section>

          <section className="card" id="funding" aria-labelledby="funding-h" style={{ scrollMarginTop: 80 }}>
            <StepHeader n={4} title="Rules and funding" id="funding-h" />
            <div className="preview stack" style={{ gap: 4, padding: 16, borderColor: "var(--accent)" }}>
              <span style={{ fontSize: 15, fontWeight: 600 }}>
                Stipend Policy v1{" "}
                <span style={{ marginLeft: 6 }}>
                  <Pill tone="allow">Recommended</Pill>
                </span>
              </span>
              <span className="help">
                7 checks, 15 gates. Allows, holds for you, or denies. <Link href="/policy/">See every outcome</Link>
              </span>
            </div>
            <div className="field" style={{ maxWidth: 240 }}>
              <label className="label" htmlFor="fund">
                Initial deposit
              </label>
              <OkbInput id="fund" value={deposit} onChange={setDeposit} />
            </div>
          </section>
        </form>

        <aside className="col-side" aria-label="Summary">
          <section className="card" aria-labelledby="sum-h">
            <h2 id="sum-h">What this vault will do</h2>
            <ul className="stack" style={{ gap: 14, listStyle: "none", margin: 0, padding: 0, fontSize: 14, lineHeight: "20px" }}>
              <li className="stack" style={{ gap: 4, alignItems: "flex-start" }}>
                <Pill tone="allow">Allows</Pill>
                <span>
                  Up to {perTxWei !== undefined ? fmtOkb(perTxWei) : "…"} OKB per spend and{" "}
                  {periodWei !== undefined ? fmtOkb(periodWei) : "…"} OKB per rolling 24 hours, to listed recipients you have
                  already approved.
                </span>
              </li>
              <li className="stack" style={{ gap: 4, alignItems: "flex-start" }}>
                <Pill tone="hold">Holds for you</Pill>
                <span>
                  The first payment to any recipient, and any spend above {largeWei !== undefined ? fmtOkb(largeWei) : "…"} OKB.
                </span>
              </li>
              <li className="stack" style={{ gap: 4, alignItems: "flex-start" }}>
                <Pill tone="deny">Denies</Pill>
                <span>
                  Anyone not on the list, anything over the caps, and anything that leaves less than{" "}
                  {floorWei !== undefined ? fmtOkb(floorWei) : "…"} OKB.
                </span>
              </li>
              <li className="stack" style={{ gap: 4, alignItems: "flex-start" }}>
                <Pill tone="neutral">You can pause instantly</Pill>
                <span>Raising limits or withdrawing waits {tl.label}.</span>
              </li>
            </ul>
            <div className="preview stack" style={{ gap: 6, padding: 16, borderTop: "2px solid var(--accent)" }}>
              <span className="eyebrow">If the agent key is stolen</span>
              <span style={{ fontSize: 15, lineHeight: "22px" }}>
                At most <strong>{periodWei !== undefined ? fmtOkb(periodWei) : "…"} OKB</strong> can leave in any 24 hours, only
                to the {recipients.length} listed recipient{recipients.length === 1 ? "" : "s"}, until you pause.
              </span>
            </div>
            <div className="stack" style={{ gap: 8, fontSize: 14 }}>
              <div className="limit-row">
                <span>Deposit</span>
                <span className="mono">{depositWei !== undefined ? `${fmtOkb(depositWei)} OKB` : "…"}</span>
              </div>
              <div className="limit-row">
                <span>One-time creation fee</span>
                {creationFee !== undefined ? <span className="mono">{fmtOkb(creationFee)} OKB</span> : <Skeleton w={72} h={14} />}
              </div>
              <div className="limit-row" style={{ borderTop: "1px solid var(--line)", paddingTop: 8, fontWeight: 700 }}>
                <span>Total to sign</span>
                <span className="mono">
                  {depositWei !== undefined && creationFee !== undefined ? `${fmtOkb(depositWei + creationFee)} OKB` : "…"}
                </span>
              </div>
            </div>
          </section>

          <Notice kind="warn" title="About the circuit">
            The rules run on a TapeOut circuit on X Layer. TapeOut contracts are third-party, upgradeable and unaudited. The
            vault re-checks every hard limit itself, so a faulty circuit cannot allow more than the caps.
          </Notice>

          {problems.length > 0 && (agent || recipients.length > 0) ? (
            <ul className="help" style={{ margin: 0, paddingLeft: 18 }}>
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : null}
          {error ? <Notice kind="err">{error}</Notice> : null}
          <button
            type="button"
            className={`btn btn-primary btn-lg${busy ? " is-loading" : ""}`}
            disabled={!ready}
            aria-busy={busy}
            onClick={() => void submit()}
          >
            {busy ? "Waiting for your wallet…" : `Create vault and deposit ${depositWei !== undefined ? fmtOkb(depositWei) : "…"} OKB`}
          </button>
          <span className="help" style={{ textAlign: "center" }}>
            {!account ? "Connect your wallet to continue. " : wrongChain ? "Switch your wallet to X Layer. " : ""}
            {creationFee ? `Stipend charges a one-time ${fmtOkb(creationFee)} OKB creation fee, paid when you sign. ` : ""}Network fee is estimated live in your wallet before you sign.
          </span>
        </aside>
      </div>
    </div>
  );
}
