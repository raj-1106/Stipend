"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { zeroAddress, type Address } from "viem";
import { AddressChip, Countdown, EmptyState, Meter, Notice, Pill, Segmented, Skeleton, VerdictChip, VerdictIcon } from "@/components/ui";
import { leashVaultAbi } from "@/lib/abi";
import { explainError } from "@/lib/errors";
import { asAddress, countdown, duration, fmtOkb, parseOkb, shortAddr, timeAgo } from "@/lib/format";
import { reasonFor, type Verdict } from "@/lib/policy";
import { sendNative, writeAndWait } from "@/lib/tx";
import { KIND, loadVault, type PendingChange, type VaultState } from "@/lib/vault";
import { useWallet } from "@/lib/wallet";

const HELD_TTL = 86_400;
type Panel = "tighten" | "loosen" | "recipient" | "withdraw" | "deposit" | undefined;
type Msg = { kind: "ok" | "err"; text: string } | undefined;
type Filter = "all" | Verdict;

function describePending(p: PendingChange): string {
  switch (p.kind) {
    case KIND.Loosen:
      return `Raise limits to ${fmtOkb(p.a)} per spend, ${fmtOkb(p.b)} per 24 h, ask above ${fmtOkb(p.c)} OKB`;
    case KIND.Withdraw:
      return `Withdraw ${fmtOkb(p.a)} OKB to ${shortAddr(p.addr)}`;
    case KIND.SetPolicy:
      return `Switch the policy to circuit #${p.a.toString()} at ${shortAddr(p.addr)}`;
    case KIND.AddRecipient:
      return `Allow a new recipient: ${shortAddr(p.addr)}`;
    default:
      return "Unpause the vault";
  }
}

function OkbField({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <div className="input-unit">
        <input id={id} value={value} inputMode="decimal" autoComplete="off" className="mono" onChange={(e) => onChange(e.target.value)} />
        <span className="unit">OKB</span>
      </div>
    </div>
  );
}

export function VaultSkeleton() {
  return (
    <div className="page" aria-busy="true">
      <span className="sr-only" role="status">
        Loading…
      </span>
      <div className="stack" style={{ gap: 12 }}>
        <Skeleton w={96} h={16} />
        <Skeleton w={220} h={34} />
        <div className="row">
          <Skeleton kind="pill" w={150} h={28} />
          <Skeleton kind="pill" w={150} h={28} />
          <Skeleton kind="pill" w={150} h={28} />
        </div>
      </div>
      <Skeleton kind="block" h={140} />
      <div className="cols">
        <div className="col-main">
          <Skeleton kind="block" h={96} />
          <Skeleton kind="block" h={96} />
          <Skeleton kind="block" h={64} />
          <Skeleton kind="block" h={64} />
          <Skeleton kind="block" h={64} />
          <Skeleton kind="block" h={64} />
        </div>
        <div className="col-side">
          <Skeleton kind="block" h={160} />
          <Skeleton kind="block" h={160} />
          <Skeleton kind="block" h={120} />
        </div>
      </div>
    </div>
  );
}

export function VaultView() {
  const params = useSearchParams();
  const address = asAddress(params.get("a") ?? "");
  const { account, client, wrongChain } = useWallet();

  const [state, setState] = useState<VaultState>();
  const [loadError, setLoadError] = useState<string>();
  // Wall clock kept in state so render stays pure. 0 means "use the moment the data was fetched".
  const [nowMs, setNowMs] = useState(0);
  const [busy, setBusy] = useState<string>();
  const [msg, setMsg] = useState<Msg>();
  const [filter, setFilter] = useState<Filter>("all");
  const [panel, setPanel] = useState<Panel>();

  // form fields shared by the inline panels
  const [fPerTx, setFPerTx] = useState("");
  const [fPeriod, setFPeriod] = useState("");
  const [fLarge, setFLarge] = useState("");
  const [fAddr, setFAddr] = useState("");
  const [fAmount, setFAmount] = useState("");
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);

  const refresh = useCallback(async () => {
    if (!address) return;
    try {
      setState(await loadVault(address));
      setLoadError(undefined);
    } catch (e) {
      setLoadError(explainError(e));
    }
  }, [address]);

  useEffect(() => {
    // Loading from the network on mount is the point of this effect; state is set after the awaited fetch.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    const poll = setInterval(() => void refresh(), 8000);
    const clock = setInterval(() => setNowMs(Date.now()), 10_000);
    return () => {
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [refresh]);

  if (!address) {
    return (
      <div className="page">
        <EmptyState
          title="No vault address in the link"
          action={
            <Link className="btn btn-primary" href="/vaults/">
              Go to your vaults
            </Link>
          }
        >
          Open a link that ends in ?a=0x… or pick a vault from the list. You can also{" "}
          <Link href="/create/">create a vault</Link>.
        </EmptyState>
      </div>
    );
  }
  if (loadError && !state) {
    return (
      <div className="page">
        <Notice
          kind="err"
          title="Could not load this vault"
          action={
            <button className="btn btn-secondary" onClick={() => void refresh()}>
              Retry
            </button>
          }
        >
          {loadError}
        </Notice>
      </div>
    );
  }
  if (!state) return <VaultSkeleton />;

  const s = state;
  const chainNow = s.chainTime + (Math.max(nowMs, s.fetchedAtMs) - s.fetchedAtMs) / 1000;
  const isOwner = Boolean(account) && account!.toLowerCase() === s.owner.toLowerCase();
  const canAct = isOwner && !wrongChain && !busy;
  const hintText = !isOwner ? "Connect the owner wallet to act" : wrongChain ? "Switch to X Layer to act" : undefined;
  const hint = (id: string) =>
    hintText ? (
      <span className="help" id={id}>
        {hintText}
      </span>
    ) : null;
  const dby = (id: string) => (hintText ? id : undefined);

  async function act(label: string, fn: () => Promise<unknown>, after?: () => void) {
    setBusy(label);
    setMsg(undefined);
    try {
      await fn();
      setMsg({ kind: "ok", text: `${label}: done.` });
      after?.();
      await refresh();
    } catch (e) {
      setMsg({ kind: "err", text: explainError(e) });
    } finally {
      setBusy(undefined);
    }
  }

  const write = (functionName: string, args: readonly unknown[] = []) => {
    const w = client();
    if (!w) throw new Error("Connect your wallet first.");
    return writeAndWait(w, { address: address as Address, abi: leashVaultAbi, functionName, args });
  };

  function openPanel(p: Panel) {
    setPanel(panel === p ? undefined : p);
    setConfirmWithdraw(false);
    setFPerTx(fmtOkb(s.perTxCap));
    setFPeriod(fmtOkb(s.periodCap));
    setFLarge(fmtOkb(s.largeThreshold));
    setFAddr(p === "withdraw" ? s.owner : "");
    setFAmount("");
  }

  const counts = { allow: 0, hold: 0, deny: 0 };
  for (const a of s.activity) counts[a.verdict]++;
  const shown = s.activity.filter((a) => filter === "all" || a.verdict === filter);

  // hourly bars from recent allowed spends
  const hours = Array.from({ length: 24 }, () => 0n);
  for (const a of s.activity) {
    const h = Math.floor((chainNow - a.time) / 3600);
    if (a.verdict === "allow" && h >= 0 && h < 24) hours[23 - h] += a.amount;
  }
  const maxHour = hours.reduce((m, v) => (v > m ? v : m), 0n);
  const peakIdx = maxHour > 0n ? hours.findIndex((v) => v === maxHour) : -1;

  const pending = s.pending;
  const pendingReady = pending ? chainNow >= pending.readyAt : false;
  const pendingElapsed = pending && s.timelock > 0 ? Math.max(0, Math.min(100, Math.round((1 - (pending.readyAt - chainNow) / s.timelock) * 100))) : 0;
  const floorPct = s.balance > 0n ? Math.min(100, Number((s.floor * 100n) / s.balance)) : 100;
  const needsYou = s.held.length > 0 || Boolean(pending);

  // old -> new lines for the "lower limits" preview
  const tightenRows = (
    [
      ["Per spend", s.perTxCap, parseOkb(fPerTx)],
      ["Rolling 24 hours", s.periodCap, parseOkb(fPeriod)],
      ["Ask me above", s.largeThreshold, parseOkb(fLarge)],
    ] as const
  ).filter(([, old, next]) => next !== undefined && next !== old);

  return (
    <div className="page">
      <header className="stack" style={{ gap: 12 }}>
        <Link href="/vaults/" className="help">
          ← All vaults
        </Link>
        <div className="row-between">
          <div className="row">
            <h1 style={{ margin: 0 }}>Agent vault</h1>
            {s.paused ? <Pill tone="paused">Paused</Pill> : <Pill tone="active">Active</Pill>}
          </div>
          <div className="row">
            <button className="btn btn-secondary" onClick={() => openPanel("deposit")} disabled={!account || wrongChain || Boolean(busy)}>
              Deposit
            </button>
            {!s.paused ? (
              <button className="btn btn-danger" disabled={!canAct} aria-describedby={dby("hint-head")} onClick={() => void act("Pause", () => write("pause"))}>
                Pause vault
              </button>
            ) : (
              <button
                className="btn btn-secondary"
                disabled={!canAct || Boolean(pending)}
                aria-describedby={dby("hint-head")}
                onClick={() => void act("Request unpause", () => write("request", [KIND.Unpause, 0n, 0n, 0n, zeroAddress]))}
              >
                Request unpause
              </button>
            )}
          </div>
        </div>
        <div className="row" style={{ gap: 20 }}>
          <div className="stack" style={{ gap: 4 }}>
            <span className="eyebrow">Vault</span>
            <AddressChip address={s.address} explorer />
          </div>
          <div className="stack" style={{ gap: 4 }}>
            <span className="eyebrow">Agent</span>
            <AddressChip address={s.agent} />
          </div>
          <div className="stack" style={{ gap: 4 }}>
            <span className="eyebrow">Owner</span>
            <AddressChip address={s.owner} />
          </div>
        </div>
        {hint("hint-head")}
      </header>

      <div className="stack" style={{ gap: 12 }}>
        {!isOwner ? (
          <Notice kind="info">
            {account
              ? `You are viewing this vault. Connect as the owner (${shortAddr(s.owner)}) to change anything.`
              : "You are viewing this vault. Connect the owner's wallet to approve spends or change limits."}
          </Notice>
        ) : null}
        {s.paused ? (
          <Notice kind="warn">Vault is paused. The agent cannot spend. Approve is disabled until you unpause.</Notice>
        ) : null}
        {loadError ? (
          <Notice kind="warn">
            Showing data from {timeAgo(s.chainTime, chainNow)}. Retrying… ({loadError})
          </Notice>
        ) : null}
        {msg ? <Notice kind={msg.kind}>{msg.text}</Notice> : null}
        {busy ? <Notice kind="info">{busy}… confirm in your wallet and wait for the network.</Notice> : null}
      </div>

      {panel === "deposit" ? (
        <section className="card" aria-labelledby="h-deposit">
          <h2 id="h-deposit">Deposit</h2>
          <div className="row" style={{ alignItems: "flex-end" }}>
            <div style={{ flex: "1 1 220px", maxWidth: 320 }}>
              <OkbField id="dep" label="Amount" value={fAmount} onChange={setFAmount} />
            </div>
            <button
              className="btn btn-primary"
              disabled={!account || wrongChain || parseOkb(fAmount) === undefined || parseOkb(fAmount) === 0n || Boolean(busy)}
              onClick={() =>
                void act(
                  "Deposit",
                  () => {
                    const w = client();
                    if (!w) throw new Error("Connect your wallet first.");
                    return sendNative(w, s.address, parseOkb(fAmount)!);
                  },
                  () => setPanel(undefined),
                )
              }
            >
              Send to vault
            </button>
          </div>
        </section>
      ) : null}

      {needsYou ? (
        <section className="card card-queue" aria-labelledby="h-queue">
          <h2 id="h-queue">Needs you</h2>
          {hint("hint-queue")}
          <div className="divider-list stack" style={{ gap: 0 }}>
            {s.held.map((h) => {
              const secondsLeft = h.created + HELD_TTL - chainNow;
              const expired = secondsLeft <= 0;
              return (
                <div key={h.id.toString()} className="row-between" style={{ padding: "14px 0", alignItems: "flex-start" }}>
                  <div className="stack" style={{ gap: 8, minWidth: 0, flex: "1 1 260px" }}>
                    <div className="row" style={{ gap: 8 }}>
                      <span className="money-stat num">
                        {fmtOkb(h.amount)} <span className="unit">OKB</span>
                      </span>
                      <span className="muted">to</span>
                      <AddressChip address={h.to} />
                    </div>
                    {h.memo ? <span className="help">“{h.memo}”</span> : null}
                    <div className="row" style={{ gap: 8 }}>
                      {(h.bits >> 4) & 1 ? <Pill tone="hold">Large spend</Pill> : null}
                      {(h.bits >> 6) & 1 ? <Pill tone="hold">New recipient</Pill> : null}
                      <Countdown until={h.created + HELD_TTL} now={chainNow} kind="expires" />
                    </div>
                  </div>
                  <div className="row">
                    <button
                      className="btn btn-primary"
                      disabled={!canAct || expired || s.paused}
                      aria-describedby={dby("hint-queue")}
                      onClick={() => void act("Approve", () => write("approve", [h.id]))}
                    >
                      Approve
                    </button>
                    <button
                      className="btn btn-danger"
                      disabled={!canAct}
                      aria-describedby={dby("hint-queue")}
                      onClick={() => void act("Reject", () => write("reject", [h.id]))}
                    >
                      Reject
                    </button>
                  </div>
                </div>
              );
            })}
            {pending ? (
              <div className="stack" style={{ gap: 10, padding: "14px 0" }}>
                <div className="row-between" style={{ alignItems: "flex-start" }}>
                  <div className="stack" style={{ gap: 6, minWidth: 0, flex: "1 1 260px" }}>
                    <span className="eyebrow">Change waiting</span>
                    <strong>{describePending(pending)}</strong>
                    {pending.kind === KIND.Withdraw || pending.kind === KIND.SetPolicy || pending.kind === KIND.AddRecipient ? (
                      <AddressChip address={pending.addr} full explorer />
                    ) : null}
                    <Countdown until={pending.readyAt} now={chainNow} kind="ready" />
                  </div>
                  <div className="row">
                    <button
                      className="btn btn-primary"
                      disabled={!canAct || !pendingReady}
                      aria-describedby={dby("hint-queue")}
                      onClick={() => void act("Apply change", () => write("execute"))}
                    >
                      Execute
                    </button>
                    <button
                      className="btn btn-secondary"
                      disabled={!canAct}
                      aria-describedby={dby("hint-queue")}
                      onClick={() => void act("Cancel change", () => write("cancel"))}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
                <div className="bar" role="img" aria-label={`${pendingElapsed} percent of the ${duration(s.timelock)} delay has passed`}>
                  <div style={{ width: `${pendingElapsed}%`, background: "var(--accent)" }} />
                </div>
                <span className="help">
                  {pendingReady
                    ? "The delay has passed. You can apply it now."
                    : `Can be applied in ${countdown(pending.readyAt - chainNow)}. One change at a time: apply or cancel this one first.`}
                </span>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="card card-elev" aria-labelledby="h-balance">
        <div className="row-between" style={{ alignItems: "flex-start", gap: 24 }}>
          <div className="stack" style={{ gap: 12, flex: "1 1 320px", minWidth: 0 }}>
            <span className="eyebrow" id="h-balance">
              Balance
            </span>
            <span className="money-hero num">
              {fmtOkb(s.balance)} <span className="unit">OKB</span>
            </span>
            <div className="stack" style={{ gap: 6 }}>
              <div className="bar" role="img" aria-label={`Floor is ${floorPct} percent of the balance`}>
                <div style={{ width: `${floorPct}%`, background: "var(--hold)" }} />
              </div>
              <span className="help row" style={{ gap: 6 }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="5" y="11" width="14" height="9" rx="2" />
                  <path d="M8 11V8a4 4 0 018 0v3" />
                </svg>
                Floor {fmtOkb(s.floor)} OKB, immutable: always kept
              </span>
            </div>
          </div>
          <div className="stack" style={{ flex: "1 1 240px", minWidth: 0 }}>
            <div className="stack" style={{ gap: 4 }}>
              <span className="stat-label">Waiting for you</span>
              <span className="num">
                {s.held.length} spend{s.held.length === 1 ? "" : "s"}
              </span>
              <span className="help">
                {s.held.length ? `Oldest expires in ${countdown(Math.min(...s.held.map((h) => h.created + HELD_TTL)) - chainNow)}` : "Nothing needs approval"}
              </span>
            </div>
            <div className="stack" style={{ gap: 4 }}>
              <span className="stat-label">Policy circuit</span>
              <span>Stipend Policy v1</span>
              <Link href="/policy/" className="help">
                Circuit #{s.circuitId.toString()} · view outcomes
              </Link>
            </div>
          </div>
        </div>
      </section>

      <div className="cols">
        <div className="col-main">
          <section className="card" aria-labelledby="h-limits">
            <h2 id="h-limits">Limits</h2>
            <Meter label="Rolling 24 hours" used={s.windowSpent} limit={s.periodCap} />
            <div className="divider-list stack" style={{ gap: 0 }}>
              <div className="limit-row" style={{ padding: "10px 0" }}>
                <span className="muted">Per spend</span>
                <span className="mono">{fmtOkb(s.perTxCap)} OKB</span>
              </div>
              <div className="limit-row" style={{ padding: "10px 0" }}>
                <span className="muted">Ask me above</span>
                <span className="mono">{fmtOkb(s.largeThreshold)} OKB</span>
              </div>
              <div className="limit-row" style={{ padding: "10px 0" }}>
                <span className="muted">Balance floor (immutable)</span>
                <span className="mono">{fmtOkb(s.floor)} OKB</span>
              </div>
              <div className="limit-row" style={{ padding: "10px 0" }}>
                <span className="muted">Delay to raise limits</span>
                <span className="mono">{duration(s.timelock)}</span>
              </div>
            </div>
            <div className="row">
              <button className="btn btn-secondary" disabled={!canAct} aria-describedby={dby("hint-limits")} onClick={() => openPanel("tighten")}>
                Lower limits now
              </button>
              <button
                className="btn btn-secondary"
                disabled={!canAct || Boolean(pending)}
                aria-describedby={dby("hint-limits")}
                onClick={() => openPanel("loosen")}
              >
                Request higher limits
              </button>
            </div>
            {hint("hint-limits")}
            {pending ? <span className="help">One change at a time. Apply or cancel the pending change first.</span> : null}
            {panel === "tighten" || panel === "loosen" ? (
              <div className="stack" style={{ gap: 12 }}>
                <div className="grid-2">
                  <OkbField id="f-pertx" label="Per spend" value={fPerTx} onChange={setFPerTx} />
                  <OkbField id="f-period" label="Rolling 24 hours" value={fPeriod} onChange={setFPeriod} />
                  <OkbField id="f-large" label="Ask me above" value={fLarge} onChange={setFLarge} />
                </div>
                <span className="help">
                  {panel === "tighten" ? "Each value can only go down. This takes effect at once." : `Each value can only go up. It applies after the ${duration(s.timelock)} delay.`}
                </span>
                <div className="preview">
                  {panel === "tighten" ? (
                    tightenRows.length ? (
                      <>
                        Takes effect now.
                        {tightenRows.map(([name, old, next]) => (
                          <div key={name} className="limit-row">
                            <span>{name}</span>
                            <span className="mono">
                              {fmtOkb(old)} → {fmtOkb(next!)} OKB
                            </span>
                          </div>
                        ))}
                      </>
                    ) : (
                      "Change a value to see what happens."
                    )
                  ) : (
                    `Applies ${duration(s.timelock)} after you sign. You can cancel before then. Until then limits stay as they are.`
                  )}
                </div>
                <div>
                  <button
                    className="btn btn-primary"
                    disabled={!canAct || [fPerTx, fPeriod, fLarge].some((v) => parseOkb(v) === undefined)}
                    onClick={() => {
                      const a = parseOkb(fPerTx)!;
                      const b = parseOkb(fPeriod)!;
                      const c = parseOkb(fLarge)!;
                      void act(panel === "tighten" ? "Lower limits" : "Request higher limits", () => (panel === "tighten" ? write("tighten", [a, b, c]) : write("request", [KIND.Loosen, a, b, c, zeroAddress])), () => setPanel(undefined));
                    }}
                  >
                    {panel === "tighten" ? "Lower limits" : "Request change"}
                  </button>
                </div>
              </div>
            ) : null}
          </section>

          <section className="card" aria-labelledby="h-activity">
            <div className="row-between">
              <h2 id="h-activity">Agent activity</h2>
              <Segmented<Filter>
                label="Filter activity"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "all", label: "All", count: s.activity.length },
                  { value: "allow", label: "Allowed", count: counts.allow, icon: <VerdictIcon verdict="allow" /> },
                  { value: "hold", label: "Held", count: counts.hold, icon: <VerdictIcon verdict="hold" /> },
                  { value: "deny", label: "Denied", count: counts.deny, icon: <VerdictIcon verdict="deny" /> },
                ]}
              />
            </div>
            {s.activity.length === 0 ? (
              <span className="help">No activity yet. Each spend the agent attempts appears here, allowed or not.</span>
            ) : shown.length === 0 ? (
              <span className="help">No {filter} decisions in the last 32.</span>
            ) : (
              <table className="t t-stack">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Verdict</th>
                    <th>To</th>
                    <th style={{ textAlign: "right" }}>Amount</th>
                    <th>Why</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((a, i) => (
                    <tr key={`${a.time}-${i}`}>
                      <td style={{ whiteSpace: "nowrap" }} title={new Date(a.time * 1000).toLocaleString()}>
                        {timeAgo(a.time, chainNow)}
                      </td>
                      <td>
                        <VerdictChip verdict={a.verdict} />
                      </td>
                      <td className="mono" title={a.to}>{shortAddr(a.to)}</td>
                      <td className="mono num" style={{ textAlign: "right" }}>
                        {fmtOkb(a.amount)}
                      </td>
                      <td className="muted">{reasonFor(a.verdict, a.bits)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <span className="help">Shows the last 32 decisions, read from the vault itself.</span>
          </section>
        </div>

        <div className="col-side">
          <section className="card" aria-labelledby="h-chart">
            <div className="stack" style={{ gap: 4 }}>
              <h2 id="h-chart">Rolling 24 hours</h2>
              <span className="help">Allowed spend per hour from recent activity, newest on the right</span>
            </div>
            <div
              style={{ display: "flex", alignItems: "flex-end", gap: 3, height: 96, borderBottom: "1px solid var(--line)" }}
              role="img"
              aria-label={peakIdx >= 0 ? `Allowed spend by hour; peak ${fmtOkb(maxHour)} OKB ${23 - peakIdx} hours ago` : "No allowed spends in the last 24 hours"}
            >
              {hours.map((v, i) => (
                <div
                  key={i}
                  style={{ flex: 1, height: maxHour > 0n && v > 0n ? `${Math.max(6, Number((v * 100n) / maxHour))}%` : "4%", background: v > 0n ? "var(--accent)" : "var(--track)", borderRadius: "3px 3px 0 0" }}
                />
              ))}
            </div>
            <div className="row-between help">
              <span>24 h ago</span>
              <span>now</span>
            </div>
            {maxHour === 0n ? <span className="help">No allowed spends in the last 24 hours.</span> : null}
          </section>

          <section className="card" aria-labelledby="h-recipients">
            <h2 id="h-recipients">Allowed recipients</h2>
            <div className="divider-list stack" style={{ gap: 0 }}>
              {s.recipients.map((r) => (
                <div key={r.address} className="row-between" style={{ padding: "8px 0", flexWrap: "nowrap" }}>
                  <div className="row" style={{ gap: 8, minWidth: 0, opacity: r.allowed ? 1 : 0.6 }}>
                    <AddressChip address={r.address} />
                    {!r.allowed ? <Pill tone="deny">Removed</Pill> : r.seen ? <Pill tone="allow">Paid before</Pill> : <Pill tone="hold">New</Pill>}
                  </div>
                  {r.allowed ? (
                    <button
                      className="icon-btn"
                      aria-label={`Remove ${shortAddr(r.address)}`}
                      disabled={!canAct}
                      aria-describedby={dby("hint-rec")}
                      onClick={() => void act("Remove recipient", () => write("removeRecipient", [r.address]))}
                    >
                      ×
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
            <button className="btn btn-dashed" disabled={!canAct || Boolean(pending)} aria-describedby={dby("hint-rec")} onClick={() => openPanel("recipient")}>
              Request new recipient ({duration(s.timelock)} delay)
            </button>
            {hint("hint-rec")}
            {panel === "recipient" ? (
              <div className="stack" style={{ gap: 12 }}>
                <div className="field">
                  <label htmlFor="f-rec" className="label">
                    New recipient address
                  </label>
                  <input id="f-rec" className="input mono" placeholder="0x… address to allow" autoComplete="off" value={fAddr} onChange={(e) => setFAddr(e.target.value)} spellCheck={false} />
                </div>
                <div className="preview">Allowed after the {duration(s.timelock)} delay. The first payment to them is held for you.</div>
                <div>
                  <button
                    className="btn btn-primary"
                    disabled={!canAct || !asAddress(fAddr)}
                    onClick={() => void act("Request recipient", () => write("request", [KIND.AddRecipient, 0n, 0n, 0n, asAddress(fAddr)!]), () => setPanel(undefined))}
                  >
                    Request
                  </button>
                </div>
              </div>
            ) : null}
          </section>

          <section className="card" aria-labelledby="h-withdraw">
            <h2 id="h-withdraw">Withdraw</h2>
            <span className="help">
              Moving funds out waits for the {duration(s.timelock)} delay, so a stolen owner key cannot empty the vault at once.
            </span>
            <button className="btn btn-secondary" disabled={!canAct || Boolean(pending)} aria-describedby={dby("hint-wd")} onClick={() => openPanel("withdraw")}>
              Request withdrawal
            </button>
            {hint("hint-wd")}
            {panel === "withdraw" ? (
              <div className="stack" style={{ gap: 12 }}>
                <OkbField id="w-amt" label="Amount" value={fAmount} onChange={(v) => { setFAmount(v); setConfirmWithdraw(false); }} />
                <div className="field">
                  <label className="label" htmlFor="w-to">Send to</label>
                  <input id="w-to" className="input mono" autoComplete="off" value={fAddr} onChange={(e) => { setFAddr(e.target.value); setConfirmWithdraw(false); }} spellCheck={false} />
                </div>
                {!confirmWithdraw ? (
                  <button className="btn btn-secondary" disabled={!canAct || !parseOkb(fAmount) || !asAddress(fAddr)} onClick={() => setConfirmWithdraw(true)}>
                    Review
                  </button>
                ) : (
                  <div className="preview stack" style={{ gap: 10 }}>
                    <span>
                      Request to withdraw <strong>{fmtOkb(parseOkb(fAmount) ?? 0n)} OKB</strong> to <strong className="mono" style={{ overflowWrap: "anywhere" }}>{asAddress(fAddr)}</strong>. You can apply it after the delay.
                    </span>
                    <div>
                      <button
                        className="btn btn-primary"
                        disabled={!canAct}
                        onClick={() => void act("Request withdrawal", () => write("request", [KIND.Withdraw, parseOkb(fAmount)!, 0n, 0n, asAddress(fAddr)!]), () => setPanel(undefined))}
                      >
                        Confirm request
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : null}
          </section>
        </div>
      </div>
    </div>
  );
}
