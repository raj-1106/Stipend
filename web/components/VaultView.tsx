"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { zeroAddress, type Address } from "viem";
import { Notice, Stat, VerdictChip } from "@/components/ui";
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
        <input id={id} value={value} inputMode="decimal" onChange={(e) => onChange(e.target.value)} />
        <span className="unit">OKB</span>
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
        <Notice kind="err">
          No vault address in the link. <Link href="/create/">Create a vault</Link> or open a link that ends in ?a=0x…
        </Notice>
      </div>
    );
  }
  if (loadError && !state) {
    return (
      <div className="page">
        <Notice kind="err">Could not load this vault: {loadError}</Notice>
      </div>
    );
  }
  if (!state) return <div className="page muted">Loading vault…</div>;

  const s = state;
  const chainNow = s.chainTime + (Math.max(nowMs, s.fetchedAtMs) - s.fetchedAtMs) / 1000;
  const isOwner = Boolean(account) && account!.toLowerCase() === s.owner.toLowerCase();
  const canAct = isOwner && !wrongChain && !busy;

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

  const rolling = s.periodCap > 0n ? Number((s.windowSpent * 100n) / s.periodCap) : 0;
  const left = s.periodCap > s.windowSpent ? s.periodCap - s.windowSpent : 0n;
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

  const pending = s.pending;
  const pendingReady = pending ? chainNow >= pending.readyAt : false;

  return (
    <div className="page">
      <div style={{ display: "flex", alignItems: "flex-end", gap: 16, flexWrap: "wrap" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, flexGrow: 1 }}>
          <Link href="/create/" style={{ fontSize: 13, textDecoration: "none" }}>
            ← All vaults
          </Link>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <h1 style={{ margin: 0, fontSize: 30, letterSpacing: "-0.02em" }}>Agent vault</h1>
            {s.paused ? (
              <span className="chip chip-deny" style={{ fontSize: 13, padding: "5px 12px" }}>Paused</span>
            ) : (
              <span className="chip chip-allow" style={{ fontSize: 13, padding: "5px 12px" }}>✓ Active</span>
            )}
          </div>
          <span className="mono muted" style={{ wordBreak: "break-all" }}>
            Vault {shortAddr(s.address)} · Agent {shortAddr(s.agent)} · Owner {shortAddr(s.owner)}
          </span>
        </div>
        <button className="btn" onClick={() => openPanel("deposit")} disabled={!account || wrongChain || Boolean(busy)}>
          Deposit
        </button>
        {!s.paused ? (
          <button className="btn btn-danger" disabled={!canAct} onClick={() => void act("Pause", () => write("pause"))}>
            Pause vault
          </button>
        ) : (
          <button
            className="btn"
            disabled={!canAct || Boolean(pending)}
            onClick={() => void act("Request unpause", () => write("request", [KIND.Unpause, 0n, 0n, 0n, zeroAddress]))}
          >
            Request unpause
          </button>
        )}
      </div>

      {!isOwner ? (
        <Notice kind="ok">
          {account
            ? `You are viewing this vault. Connect as the owner (${shortAddr(s.owner)}) to change anything.`
            : "You are viewing this vault. Connect the owner's wallet to approve spends or change limits."}
        </Notice>
      ) : null}
      {msg ? <Notice kind={msg.kind}>{msg.text}</Notice> : null}
      {busy ? <Notice kind="ok">{busy}… confirm in your wallet and wait for the network.</Notice> : null}
      {panel === "deposit" ? (
        <section className="card">
          <h2>Deposit</h2>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
            <div style={{ flex: "0 1 240px" }}>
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

      <div className="stat-grid">
        <Stat label="Balance" note={`Floor ${fmtOkb(s.floor)} OKB is always kept`}>
          {fmtOkb(s.balance)} <span className="unit" style={{ fontSize: 15, fontWeight: 500 }}>OKB</span>
        </Stat>
        <section className="card" style={{ gap: 6, padding: 20 }}>
          <span style={{ fontSize: 13, fontWeight: 500 }} className="muted">Spent in rolling 24 hours</span>
          <span style={{ fontSize: 30, fontWeight: 700, letterSpacing: "-0.02em" }}>
            {fmtOkb(s.windowSpent)} <span className="muted" style={{ fontSize: 15, fontWeight: 500 }}>of {fmtOkb(s.periodCap)} OKB</span>
          </span>
          <div className="bar" role="img" aria-label={`${Math.min(rolling, 100)} percent of the rolling cap used`}>
            <div style={{ width: `${Math.min(rolling, 100)}%`, background: rolling >= 80 ? "#b35a00" : "var(--ink)" }} />
          </div>
          <span className="help" style={{ color: rolling >= 80 ? "var(--hold-fg)" : undefined, fontWeight: rolling >= 80 ? 500 : 400 }}>
            {rolling}% used. {fmtOkb(left)} OKB left
          </span>
        </section>
        <Stat
          label="Waiting for you"
          tone={s.held.length > 0 ? "hold" : undefined}
          note={s.held.length ? `Oldest expires in ${countdown(Math.min(...s.held.map((h) => h.created + HELD_TTL)) - chainNow)}` : "Nothing needs approval"}
        >
          {s.held.length} <span className="muted" style={{ fontSize: 15, fontWeight: 500 }}>spend{s.held.length === 1 ? "" : "s"}</span>
        </Stat>
        <section className="card" style={{ gap: 6, padding: 20 }}>
          <span style={{ fontSize: 13, fontWeight: 500 }} className="muted">Policy circuit</span>
          <span style={{ fontSize: 18, fontWeight: 700 }}>Stipend Policy v1</span>
          <Link href="/policy/" className="help">
            Circuit #{s.circuitId.toString()} · view outcomes
          </Link>
        </section>
      </div>

      <div className="cols">
        <div className="col-main" style={{ gap: 24 }}>
          <section className="card">
            <h2>Needs your approval</h2>
            {s.held.length === 0 ? <span className="help">Nothing is waiting. Held spends from the agent appear here.</span> : null}
            {s.held.map((h) => {
              const secondsLeft = h.created + HELD_TTL - chainNow;
              const expired = secondsLeft <= 0;
              return (
                <div
                  key={h.id.toString()}
                  style={{ border: "1px solid #f0d9b0", background: "#fffcf5", borderRadius: 12, padding: 16, display: "flex", flexWrap: "wrap", gap: 14, alignItems: "center" }}
                >
                  <div style={{ flex: "1 1 260px", display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 20, fontWeight: 700 }}>{fmtOkb(h.amount)} OKB</span>
                      <span className="muted" style={{ fontSize: 14 }}>to</span>
                      <span className="mono">{shortAddr(h.to)}</span>
                    </div>
                    {h.memo ? <span className="help">“{h.memo}”</span> : null}
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                      {(h.bits >> 4) & 1 ? <span className="chip chip-hold">Large spend</span> : null}
                      {(h.bits >> 6) & 1 ? <span className="chip chip-hold">New recipient</span> : null}
                      <span className="help" style={{ fontSize: 12 }}>
                        {expired ? "Expired" : `Expires in ${countdown(secondsLeft)}`}
                      </span>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      className="btn btn-primary"
                      disabled={!canAct || expired || s.paused}
                      onClick={() => void act("Approve", () => write("approve", [h.id]))}
                    >
                      Approve
                    </button>
                    <button className="btn" disabled={!canAct} onClick={() => void act("Reject", () => write("reject", [h.id]))}>
                      Reject
                    </button>
                  </div>
                </div>
              );
            })}
          </section>

          <section className="card">
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <h2 style={{ flexGrow: 1 }}>Agent activity</h2>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }} role="group" aria-label="Filter activity">
                {(
                  [
                    ["all", `All ${s.activity.length}`, "var(--ink)", "#fff"],
                    ["allow", `Allowed ${counts.allow}`, "var(--allow-bg)", "var(--allow-fg)"],
                    ["hold", `Held ${counts.hold}`, "var(--hold-bg)", "var(--hold-fg)"],
                    ["deny", `Denied ${counts.deny}`, "var(--deny-bg)", "var(--deny-fg)"],
                  ] as const
                ).map(([f, label, bg, fg]) => (
                  <button
                    key={f}
                    className="pill-filter"
                    aria-pressed={filter === f}
                    onClick={() => setFilter(f)}
                    style={{ background: filter === f ? (f === "all" ? "var(--ink)" : bg) : "var(--soft)", color: filter === f ? fg : "var(--muted)", fontWeight: filter === f ? 600 : 500, outline: filter === f ? `2px solid ${fg}` : "none", outlineOffset: -2 }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {shown.length === 0 ? (
              <span className="help">No activity yet. Each spend the agent attempts appears here, allowed or not.</span>
            ) : (
              <div style={{ overflowX: "auto" }}>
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
                        <td className="mono">{shortAddr(a.to)}</td>
                        <td className="mono" style={{ textAlign: "right" }}>
                          {fmtOkb(a.amount)}
                        </td>
                        <td className="muted">{reasonFor(a.verdict, a.bits)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <span className="help">Shows the last 32 decisions, read from the vault itself.</span>
          </section>
        </div>

        <div className="col-side" style={{ gap: 24 }}>
          <section className="card" style={{ gap: 14 }}>
            <div>
              <h2>Rolling 24 hours</h2>
              <span className="help">Allowed spend per hour from recent activity, newest on the right</span>
            </div>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 3, height: 96 }} role="img" aria-label="Bar chart of allowed spend per hour over the last 24 hours">
              {hours.map((v, i) => (
                <div
                  key={i}
                  style={{ flex: 1, height: maxHour > 0n && v > 0n ? `${Math.max(6, Number((v * 100n) / maxHour))}%` : "4%", background: v > 0n ? "var(--ink)" : "var(--line-strong)", borderRadius: "3px 3px 0 0" }}
                />
              ))}
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }} className="muted">
              <span>24 h ago</span>
              <span>now</span>
            </div>
          </section>

          {pending ? (
            <section className="card" style={{ gap: 14 }}>
              <h2>Change waiting</h2>
              <div style={{ background: "var(--ground)", borderRadius: 12, padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
                <span style={{ fontSize: 15, fontWeight: 600 }}>{describePending(pending)}</span>
                <span className="help">
                  {pendingReady ? "The delay has passed. You can apply it now." : `Can be applied in ${countdown(pending.readyAt - chainNow)}`}
                </span>
                <div style={{ display: "flex", gap: 8, marginTop: 4, flexWrap: "wrap" }}>
                  <button className="btn btn-primary" disabled={!canAct || !pendingReady} onClick={() => void act("Apply change", () => write("execute"))}>
                    Apply
                  </button>
                  <button className="btn" disabled={!canAct} onClick={() => void act("Cancel change", () => write("cancel"))}>
                    Cancel change
                  </button>
                </div>
              </div>
            </section>
          ) : null}

          <section className="card" style={{ gap: 14 }}>
            <h2>Limits</h2>
            <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "1fr auto", gap: "10px 12px", fontSize: 14 }}>
              <dt className="muted">Per spend</dt>
              <dd className="mono" style={{ margin: 0, textAlign: "right" }}>{fmtOkb(s.perTxCap)} OKB</dd>
              <dt className="muted">Rolling 24 hours</dt>
              <dd className="mono" style={{ margin: 0, textAlign: "right" }}>{fmtOkb(s.periodCap)} OKB</dd>
              <dt className="muted">Ask me above</dt>
              <dd className="mono" style={{ margin: 0, textAlign: "right" }}>{fmtOkb(s.largeThreshold)} OKB</dd>
              <dt className="muted">Balance floor</dt>
              <dd className="mono" style={{ margin: 0, textAlign: "right" }}>{fmtOkb(s.floor)} OKB</dd>
              <dt className="muted">Delay to raise limits</dt>
              <dd className="mono" style={{ margin: 0, textAlign: "right" }}>{duration(s.timelock)}</dd>
            </dl>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button className="btn" disabled={!canAct} onClick={() => openPanel("tighten")}>
                Lower limits now
              </button>
              <button className="btn" disabled={!canAct || Boolean(pending)} onClick={() => openPanel("loosen")}>
                Request higher limits
              </button>
            </div>
            {panel === "tighten" || panel === "loosen" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 12, borderTop: "1px solid var(--line)", paddingTop: 14 }}>
                <OkbField id="f-pertx" label="Per spend" value={fPerTx} onChange={setFPerTx} />
                <OkbField id="f-period" label="Rolling 24 hours" value={fPeriod} onChange={setFPeriod} />
                <OkbField id="f-large" label="Ask me above" value={fLarge} onChange={setFLarge} />
                <span className="help">
                  {panel === "tighten" ? "Each value can only go down. This takes effect at once." : `Each value can only go up. It applies after the ${duration(s.timelock)} delay.`}
                </span>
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
            ) : null}
          </section>

          <section className="card" style={{ gap: 12 }}>
            <h2>Allowed recipients</h2>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column" }}>
              {s.recipients.map((r) => (
                <li key={r.address} style={{ display: "flex", alignItems: "center", gap: 10, padding: "4px 0", borderBottom: "1px solid var(--soft)" }}>
                  <span className="mono" style={{ flexGrow: 1, opacity: r.allowed ? 1 : 0.5 }}>{shortAddr(r.address)}</span>
                  {!r.allowed ? (
                    <span className="chip chip-deny">Removed</span>
                  ) : r.seen ? (
                    <span className="chip chip-allow">Paid before</span>
                  ) : (
                    <span className="chip chip-hold">New</span>
                  )}
                  {r.allowed ? (
                    <button className="icon-btn" aria-label={`Remove ${shortAddr(r.address)}`} disabled={!canAct} onClick={() => void act("Remove recipient", () => write("removeRecipient", [r.address]))}>
                      ×
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
            <button className="btn btn-dashed" disabled={!canAct || Boolean(pending)} onClick={() => openPanel("recipient")}>
              Request new recipient ({duration(s.timelock)} delay)
            </button>
            {panel === "recipient" ? (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <label htmlFor="f-rec" className="sr-only">New recipient address</label>
                <input id="f-rec" className="input mono" style={{ flex: "1 1 220px", width: "auto" }} placeholder="0x… address to allow" value={fAddr} onChange={(e) => setFAddr(e.target.value)} spellCheck={false} />
                <button
                  className="btn btn-primary"
                  disabled={!canAct || !asAddress(fAddr)}
                  onClick={() => void act("Request recipient", () => write("request", [KIND.AddRecipient, 0n, 0n, 0n, asAddress(fAddr)!]), () => setPanel(undefined))}
                >
                  Request
                </button>
              </div>
            ) : null}
          </section>

          <section className="card" style={{ gap: 10 }}>
            <h2>Withdraw</h2>
            <span className="help">
              Moving funds out waits for the {duration(s.timelock)} delay, so a stolen owner key cannot empty the vault at once.
            </span>
            <button className="btn" disabled={!canAct || Boolean(pending)} onClick={() => openPanel("withdraw")}>
              Request withdrawal
            </button>
            {panel === "withdraw" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <OkbField id="w-amt" label="Amount" value={fAmount} onChange={(v) => { setFAmount(v); setConfirmWithdraw(false); }} />
                <div className="field">
                  <label className="label" htmlFor="w-to">Send to</label>
                  <input id="w-to" className="input mono" value={fAddr} onChange={(e) => { setFAddr(e.target.value); setConfirmWithdraw(false); }} spellCheck={false} />
                </div>
                {!confirmWithdraw ? (
                  <button className="btn" disabled={!canAct || !parseOkb(fAmount) || !asAddress(fAddr)} onClick={() => setConfirmWithdraw(true)}>
                    Review
                  </button>
                ) : (
                  <div style={{ background: "var(--hold-bg)", borderRadius: 12, padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
                    <span style={{ fontSize: 14, color: "var(--hold-dk)", lineHeight: 1.5 }}>
                      Request to withdraw <strong>{fmtOkb(parseOkb(fAmount) ?? 0n)} OKB</strong> to <strong className="mono">{asAddress(fAddr)}</strong>. You can apply it after the delay.
                    </span>
                    <button
                      className="btn btn-primary"
                      disabled={!canAct}
                      onClick={() => void act("Request withdrawal", () => write("request", [KIND.Withdraw, parseOkb(fAmount)!, 0n, 0n, asAddress(fAddr)!]), () => setPanel(undefined))}
                    >
                      Confirm request
                    </button>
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
