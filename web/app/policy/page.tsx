"use client";

import { useState } from "react";
import { parseAbi, toHex } from "viem";
import { Notice, VerdictIcon } from "@/components/ui";
import { publicClient } from "@/lib/chain";
import { config } from "@/lib/config";
import { explainError } from "@/lib/errors";
import { arrayToBits, explain, INPUTS, model, verdictOf, type Verdict } from "@/lib/policy";

const evalAbi = parseAbi(["function eval(uint256 id, bytes inputs) view returns (bytes)"]);

const HEX = (n: number) => `0x${n.toString(16).padStart(2, "0")}`;
const VERDICT_STYLE: Record<Verdict, { bg: string; fg: string; border: string; label: string }> = {
  allow: { bg: "var(--allow-bg)", fg: "var(--allow-dk)", border: "var(--allow-fg)", label: "Allowed" },
  hold: { bg: "var(--hold-bg)", fg: "var(--hold-dk)", border: "var(--hold-fg)", label: "Held for your approval" },
  deny: { bg: "var(--deny-bg)", fg: "var(--deny-dk)", border: "var(--deny-fg)", label: "Denied" },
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
  const vs = VERDICT_STYLE[verdict];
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
    <div className="page" style={{ paddingTop: 36, gap: 28 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <h1 style={{ margin: 0, fontSize: 32, lineHeight: 1.15, letterSpacing: "-0.02em" }}>Every outcome of the policy, in the open</h1>
        <p className="muted" style={{ margin: 0, fontSize: 16, lineHeight: 1.5, maxWidth: 680 }}>
          The vault turns each spend into seven yes or no answers. A circuit on X Layer maps them to allow, hold or deny.
          Anyone can run it, so you can check the rules before you trust them.
        </p>
      </div>

      <div className="cols">
        <section className="card col-main" style={{ gap: 18 }}>
          <div>
            <h2 style={{ margin: 0 }}>Try a spend</h2>
            <span className="help">Flip the answers and watch the circuit decide.</span>
          </div>

          <div style={{ display: "flex", flexDirection: "column" }}>
            {INPUTS.map((d, i) => (
              <div key={d.label} style={{ display: "flex", alignItems: "center", gap: 14, padding: "12px 0", borderBottom: "1px solid var(--soft)" }}>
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
                <div style={{ display: "flex", flexDirection: "column", gap: 2, flexGrow: 1, minWidth: 0 }}>
                  <span style={{ fontSize: 15, fontWeight: 500 }}>{d.label}</span>
                  <span className="help" style={{ fontSize: 12 }}>
                    {d.group}
                  </span>
                </div>
                <span className="mono muted">{bits[i] ? "yes" : "no"}</span>
              </div>
            ))}
          </div>

          <div
            role="status"
            aria-live="polite"
            style={{ borderRadius: 14, padding: "18px 20px", display: "flex", flexDirection: "column", gap: 8, border: `2px solid ${vs.border}`, background: vs.bg, color: vs.fg }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ background: "#fff", borderRadius: 999, width: 26, height: 26, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                <VerdictIcon verdict={verdict} size={16} />
              </span>
              <span style={{ fontSize: 22, fontWeight: 700, letterSpacing: "-0.01em" }}>{vs.label}</span>
            </div>
            <span style={{ fontSize: 14, lineHeight: 1.5 }}>{reason}</span>
            <span className="mono">
              circuit input {HEX(input)} → output {HEX(out)}
            </span>
          </div>
        </section>

        <aside className="col-side">
          <section className="card">
            <h2>The circuit</h2>
            <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "auto 1fr", gap: "10px 16px", fontSize: 14 }}>
              <dt className="muted">Name</dt>
              <dd style={{ margin: 0, fontWeight: 600 }}>Stipend Policy v1</dd>
              <dt className="muted">Inputs</dt>
              <dd style={{ margin: 0 }}>7 yes or no answers</dd>
              <dt className="muted">Outputs</dt>
              <dd style={{ margin: 0 }}>allow, hold</dd>
              <dt className="muted">Size</dt>
              <dd style={{ margin: 0 }}>15 NAND gates</dd>
              <dt className="muted">Processor</dt>
              <dd className="mono" style={{ margin: 0, wordBreak: "break-all" }}>
                {config.processor ?? "[not configured]"}
              </dd>
              <dt className="muted">Circuit ID</dt>
              <dd className="mono" style={{ margin: 0 }}>
                {config.circuitId?.toString() ?? "[not configured]"}
              </dd>
            </dl>
            <button type="button" className="btn" disabled={!onChain || checking} onClick={() => void verifyAll()}>
              {checking ? "Checking the chain…" : "Verify all 128 outcomes on-chain"}
            </button>
            {check ? <Notice kind={check.kind}>{check.text}</Notice> : null}
          </section>
          <section className="card-warn">
            <span style={{ fontSize: 14, fontWeight: 600, color: "#6b3a00" }}>The vault does not blindly trust this</span>
            <span style={{ fontSize: 13, lineHeight: 1.5, color: "#5a3a12" }}>
              TapeOut is third-party, upgradeable and unaudited. Even if the circuit said yes, the vault itself refuses anything
              over the caps, off the list, or below the floor.
            </span>
          </section>
        </aside>
      </div>

      <section className="card" style={{ gap: 18 }}>
        <div>
          <h2 style={{ margin: 0 }}>All 128 outcomes</h2>
          <span className="help">Seven answers make 128 combinations. Here is where each one lands.</span>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 14 }}>
          {(
            [
              ["allow", "Allowed", "All hard limits pass and no approval is missing"],
              ["hold", "Held for you", "Limits pass, but it is large or a new recipient"],
              ["deny", "Denied", "At least one hard limit fails"],
            ] as const
          ).map(([v, title, note]) => (
            <div key={v} style={{ borderRadius: 12, background: `var(--${v}-bg)`, padding: 16, display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontSize: 32, fontWeight: 700, color: `var(--${v}-fg)` }}>{COUNTS[v]}</span>
              <span style={{ fontSize: 14, fontWeight: 600, color: `var(--${v}-dk)` }}>{title}</span>
              <span style={{ fontSize: 13, color: `var(--${v}-dk)` }}>{note}</span>
            </div>
          ))}
        </div>

        <h3 style={{ margin: "8px 0 0", fontSize: 15 }}>When every hard limit passes, the 8 remaining cases</h3>
        <div style={{ overflowX: "auto" }}>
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
                    <strong style={{ color: r.verdict === "allow" ? "var(--allow-fg)" : "var(--hold-fg)" }}>
                      {r.verdict === "allow" ? "Allowed" : "Held"}
                    </strong>
                    {r.verdict === "hold" ? (r.large ? (r.isNew ? " · large and new" : " · large spend") : " · new recipient") : r.pre && (r.large || r.isNew) ? " · you approved it" : ""}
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
    </div>
  );
}
