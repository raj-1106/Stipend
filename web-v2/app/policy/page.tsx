"use client";

import { useState } from "react";
import { parseAbi, toHex } from "viem";
import { AddressChip, Notice, Pill, Skeleton, VerdictIcon } from "@/components/ui";
import { Simulator } from "@/components/Simulator";
import { publicClient } from "@/lib/chain";
import { config } from "@/lib/config";
import { explainError } from "@/lib/errors";
import { arrayToBits, explain, INPUTS, model, verdictOf, type Verdict } from "@/lib/policy";

const evalAbi = parseAbi(["function eval(uint256 id, bytes inputs) view returns (bytes)"]);

const HEX = (n: number) => `0x${n.toString(16).padStart(2, "0")}`;
const VERDICT_LABEL: Record<Verdict, string> = {
  allow: "Allowed",
  hold: "Held for your approval",
  deny: "Denied",
};

// Counts and the 8 non-denied rows are computed from the model, not hard-coded.
const COUNTS = { allow: 0, hold: 0, deny: 0 };
for (let i = 0; i < 128; i++) COUNTS[verdictOf(model(i))]++;
const OPEN_ROWS = Array.from({ length: 8 }, (_, k) => {
  const large = k & 1;
  const pre = (k >> 1) & 1;
  const isNew = (k >> 2) & 1;
  const input = 0b1111 | (large << 4) | (pre << 5) | (isNew << 6);
  return { large, pre, isNew, verdict: verdictOf(model(input)) };
});

type Check = { kind: "ok" | "err"; text: string };

export default function PolicyPage() {
  const [bits, setBits] = useState<number[]>([1, 1, 1, 1, 0, 0, 1]);
  const [check, setCheck] = useState<Check>();
  const [checking, setChecking] = useState(false);

  const input = arrayToBits(bits);
  const out = model(input);
  const { verdict, reason } = explain(bits);
  const onChain = Boolean(config.processor && config.circuitId !== undefined);

  async function verifyAll() {
    if (!config.processor || config.circuitId === undefined) return;
    setChecking(true);
    setCheck(undefined);
    try {
      const results = await publicClient.multicall({
        allowFailure: false,
        contracts: Array.from({ length: 128 }, (_, i) => ({
          address: config.processor!,
          abi: evalAbi,
          functionName: "eval",
          args: [config.circuitId!, toHex(i, { size: 1 })],
        })),
      });
      const wrong = results.findIndex((r, i) => (parseInt(r.slice(2, 4), 16) & 3) !== model(i));
      setCheck(
        wrong === -1
          ? { kind: "ok", text: "All 128 input combinations returned by the on-chain circuit match the model above." }
          : { kind: "err", text: `Mismatch at input ${HEX(wrong)}. The on-chain circuit does not match the published rules.` },
      );
    } catch (e) {
      setCheck({ kind: "err", text: explainError(e) });
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="page">
      <div className="stack" style={{ gap: 8 }}>
        <h1>Every outcome of the policy, in the open</h1>
        <p className="muted" style={{ margin: 0, maxWidth: 680 }}>
          The vault turns each spend into seven yes or no answers. A circuit on X Layer maps them to allow, hold or deny.
          Anyone can run it, so you can check the rules before you trust them.
        </p>
      </div>

      <div className="cols">
        <section className="card col-main" aria-labelledby="try-h">
          <div>
            <h2 id="try-h">Try a spend</h2>
            <span className="help">Flip the answers and watch the circuit decide.</span>
          </div>

          <div className="divider-list">
            {INPUTS.map((d, i) => (
              <div key={d.label} className="row" style={{ gap: 14, flexWrap: "nowrap", minHeight: 56, padding: "6px 0" }}>
                <button
                  type="button"
                  role="switch"
                  className="switch"
                  aria-checked={bits[i] === 1}
                  aria-label={d.label}
                  onClick={() => setBits(bits.map((b, j) => (j === i ? 1 - b : b)))}
                >
                  <span />
                </button>
                <div className="stack" style={{ gap: 2, flexGrow: 1, minWidth: 0 }}>
                  <span style={{ fontSize: 15, fontWeight: 500 }}>{d.label}</span>
                  <span className="help">{d.group}</span>
                </div>
                <span className="mono muted">{bits[i] ? "yes" : "no"}</span>
              </div>
            ))}
          </div>

          <div
            role="status"
            aria-live="polite"
            className="preview stack"
            style={{ gap: 8, padding: "16px 20px", background: `var(--${verdict}-bg)`, borderColor: `var(--${verdict}-line)` }}
          >
            <div className="row" style={{ gap: 10 }}>
              <VerdictIcon verdict={verdict} size={20} />
              <span style={{ fontSize: 22, fontWeight: 700, letterSpacing: "-0.01em" }}>{VERDICT_LABEL[verdict]}</span>
            </div>
            <span style={{ fontSize: 14, lineHeight: "20px" }}>{reason}</span>
            <span className="mono muted">
              circuit input {HEX(input)} → output {HEX(out)}
            </span>
          </div>
        </section>

        <aside className="col-side">
          <section className="card" aria-labelledby="circuit-h">
            <h2 id="circuit-h">The circuit</h2>
            <dl className="stack" style={{ gap: 10, margin: 0, fontSize: 14 }}>
              {[
                ["Name", <strong key="n">Stipend Policy v1</strong>],
                ["Inputs", "7 yes or no answers"],
                ["Outputs", "allow, hold"],
                ["Size", "15 NAND gates"],
                [
                  "Processor",
                  config.processor ? (
                    <AddressChip key="p" address={config.processor} full explorer />
                  ) : (
                    <span key="p" className="mono muted">
                      [not configured]
                    </span>
                  ),
                ],
                [
                  "Circuit ID",
                  <span key="c" className={`mono${config.circuitId === undefined ? " muted" : ""}`}>
                    {config.circuitId?.toString() ?? "[not configured]"}
                  </span>,
                ],
              ].map(([k, v]) => (
                <div key={String(k)} className="row-between" style={{ alignItems: "flex-start" }}>
                  <dt className="muted">{k}</dt>
                  <dd style={{ margin: 0, textAlign: "right", minWidth: 0 }}>{v}</dd>
                </div>
              ))}
            </dl>
            <button
              type="button"
              className={`btn btn-secondary${checking ? " is-loading" : ""}`}
              disabled={!onChain || checking}
              aria-busy={checking}
              onClick={() => void verifyAll()}
            >
              {checking ? "Checking the chain…" : "Verify all 128 outcomes on-chain"}
            </button>
            {!onChain ? <span className="help">Not configured, so there is nothing to check.</span> : null}
            {checking ? <Skeleton w="100%" h={14} /> : null}
            {check ? (
              <Notice
                kind={check.kind}
                action={
                  check.kind === "err" ? (
                    <button type="button" className="btn btn-secondary" onClick={() => void verifyAll()}>
                      Retry
                    </button>
                  ) : undefined
                }
              >
                {check.text}
              </Notice>
            ) : null}
          </section>
          <Notice kind="warn" title="The vault does not blindly trust this">
            TapeOut is third-party, upgradeable and unaudited. Even if the circuit said yes, the vault itself refuses anything
            over the caps, off the list, or below the floor.
          </Notice>
        </aside>
      </div>

      <section className="card" aria-labelledby="all-h">
        <div>
          <h2 id="all-h">All 128 outcomes</h2>
          <span className="help">Seven answers make 128 combinations. Here is where each one lands.</span>
        </div>
        <div className="feature-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
          {(
            [
              ["allow", "Allowed", "All hard limits pass and no approval is missing"],
              ["hold", "Held for you", "Limits pass, but it is large or a new recipient"],
              ["deny", "Denied", "At least one hard limit fails"],
            ] as const
          ).map(([v, title, note]) => (
            <div key={v} className="preview stack" style={{ gap: 6, padding: 16, background: `var(--${v}-bg)`, borderColor: `var(--${v}-line)` }}>
              <span className="num" style={{ fontSize: 32, lineHeight: "36px", fontWeight: 700, color: `var(--${v})` }}>
                {COUNTS[v]}
              </span>
              <span>
                <Pill tone={v}>{title}</Pill>
              </span>
              <span style={{ fontSize: 13 }}>{note}</span>
            </div>
          ))}
        </div>

        <h3>When every hard limit passes, the 8 remaining cases</h3>
        <div className="scroll-x" style={{ overflowX: "auto" }}>
          <table className="t">
            <thead>
              <tr>
                <th>Large spend</th>
                <th>You pre-approved</th>
                <th>First payment to recipient</th>
                <th>Outcome</th>
              </tr>
            </thead>
            <tbody>
              {OPEN_ROWS.map((r) => (
                <tr key={`${r.large}${r.pre}${r.isNew}`}>
                  <td>{r.large ? "Yes" : "No"}</td>
                  <td>{r.pre ? "Yes" : "No"}</td>
                  <td>{r.isNew ? "Yes" : "No"}</td>
                  <td>
                    <Pill tone={r.verdict === "allow" ? "allow" : "hold"}>{r.verdict === "allow" ? "Allowed" : "Held"}</Pill>
                    <span className="muted">
                      {r.verdict === "hold" ? (r.large ? (r.isNew ? " large and new" : " large spend") : " new recipient") : r.pre && (r.large || r.isNew) ? " you approved it" : ""}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <span className="help">
          The other {COUNTS.deny} combinations all have at least one failed hard limit, so they are denied whatever the other
          answers are.
        </span>
      </section>

      <section aria-labelledby="sim-h">
        <h2 id="sim-h" className="land-h" style={{ fontSize: 18, lineHeight: "24px", marginBottom: 12 }}>
          Simulate a spend
        </h2>
        <Simulator />
      </section>
    </div>
  );
}
