"use client";

import { useState } from "react";
import { VerdictChip } from "@/components/ui";
import { explain, INPUTS } from "@/lib/policy";

// A worked example vault: per-spend cap 1.0, rolling cap 3.0, ask-me limit 0.5 (all in OKB). The same
// 7-input policy as the on-chain circuit decides, so what you see here is what the vault would do.
const AMOUNTS = [0.1, 0.8, 1.5];
const SPENT = [0, 2.5];
const RECIPIENTS = [
  { id: "seen", label: "Listed, paid before" },
  { id: "new", label: "Listed, first payment" },
  { id: "unlisted", label: "Not on the list" },
] as const;

type RecipientId = (typeof RECIPIENTS)[number]["id"];

function Choice<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; text: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="field">
      <span className="label" id={`sim-${label}`}>
        {label}
      </span>
      <div role="radiogroup" aria-labelledby={`sim-${label}`} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {options.map((o) => (
          <button
            key={String(o.id)}
            type="button"
            role="radio"
            aria-checked={o.id === value}
            className="sim-opt"
            onClick={() => onChange(o.id)}
          >
            {o.text}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Simulator() {
  const [amount, setAmount] = useState(AMOUNTS[0]);
  const [spent, setSpent] = useState(SPENT[0]);
  const [rec, setRec] = useState<RecipientId>("seen");

  const bits = [
    amount <= 1,
    spent + amount <= 3,
    rec !== "unlisted",
    true,
    amount > 0.5,
    false,
    rec === "new",
  ].map(Number);
  const { verdict, reason } = explain(bits);

  return (
    <div className="card" style={{ gap: 20 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <Choice
          label="The agent wants to spend"
          value={amount}
          options={AMOUNTS.map((a) => ({ id: a, text: `${a.toFixed(1)} OKB` }))}
          onChange={setAmount}
        />
        <Choice
          label="Already spent in the last 24 hours"
          value={spent}
          options={SPENT.map((s) => ({ id: s, text: `${s.toFixed(1)} OKB` }))}
          onChange={setSpent}
        />
        <Choice
          label="Paying"
          value={rec}
          options={RECIPIENTS.map((r) => ({ id: r.id, text: r.label }))}
          onChange={setRec}
        />
      </div>

      <div
        role="status"
        aria-live="polite"
        style={{ borderRadius: 12, background: "var(--soft)", padding: 16, display: "flex", flexDirection: "column", gap: 10 }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <VerdictChip verdict={verdict} />
          <span style={{ fontWeight: 600 }}>
            {verdict === "allow" ? "The vault pays it" : verdict === "hold" ? "It waits for you" : "The vault refuses it"}
          </span>
        </div>
        <span className="help" style={{ fontSize: 14 }}>
          {reason}
        </span>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }} aria-label="The seven yes or no answers the circuit sees">
          {INPUTS.map((inp, i) => (
            <span key={inp.label} className="chip chip-neutral" style={{ opacity: bits[i] ? 1 : 0.55, fontWeight: 500 }} title={inp.label}>
              {bits[i] ? "yes" : "no"} · {inp.label}
            </span>
          ))}
        </div>
      </div>
      <span className="help">
        Example vault: 1.0 OKB per spend, 3.0 OKB per 24 hours, ask me above 0.5. Nothing here touches a chain.
      </span>
    </div>
  );
}
