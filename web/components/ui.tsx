import type { ReactNode } from "react";
import type { Verdict } from "@/lib/policy";

export function VerdictIcon({ verdict, size = 12 }: { verdict: Verdict; size?: number }) {
  if (verdict === "allow") {
    return (
      <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden="true">
        <path d="M2.8 6.3l2.2 2.2L9.2 4" stroke="#0B6B41" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (verdict === "hold") {
    return (
      <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden="true">
        <path d="M6 2.5V6l2.2 1.4" stroke="#8F4700" strokeWidth="1.6" fill="none" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3 3l6 6M9 3l-6 6" stroke="#A3201A" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

const LABEL: Record<Verdict, string> = { allow: "Allowed", hold: "Held", deny: "Denied" };

export function VerdictChip({ verdict }: { verdict: Verdict }) {
  return (
    <span className={`chip chip-${verdict}`}>
      <VerdictIcon verdict={verdict} />
      {LABEL[verdict]}
    </span>
  );
}

export function Stat({ label, children, note, tone }: { label: string; children: ReactNode; note?: ReactNode; tone?: "hold" }) {
  return (
    <section
      className="card"
      style={{ gap: 6, padding: 20, ...(tone === "hold" ? { border: "2px solid #E7B168" } : null) }}
    >
      <span style={{ fontSize: 13, fontWeight: tone === "hold" ? 600 : 500, color: tone === "hold" ? "var(--hold-fg)" : "var(--muted)" }}>
        {label}
      </span>
      <span style={{ fontSize: 30, fontWeight: 700, letterSpacing: "-0.02em" }}>{children}</span>
      {note ? <span className="help">{note}</span> : null}
    </section>
  );
}

export function Notice({ kind, children }: { kind: "err" | "ok"; children: ReactNode }) {
  return (
    <div className={`toast toast-${kind}`} role={kind === "err" ? "alert" : "status"}>
      {children}
    </div>
  );
}
