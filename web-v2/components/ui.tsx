"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { fmtOkb, shortAddr } from "@/lib/format";
import type { Verdict } from "@/lib/policy";

const ICON = { fill: "none", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

export function VerdictIcon({ verdict, size = 12 }: { verdict: Verdict; size?: number }) {
  if (verdict === "allow") {
    return (
      <svg width={size} height={size} viewBox="0 0 12 12" stroke="currentColor" {...ICON}>
        <path d="M2.8 6.3l2.2 2.2L9.2 4" />
      </svg>
    );
  }
  if (verdict === "hold") {
    return (
      <svg width={size} height={size} viewBox="0 0 12 12" stroke="currentColor" {...ICON}>
        <circle cx="6" cy="6" r="4.4" />
        <path d="M6 3.6V6l1.6 1" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" stroke="currentColor" {...ICON}>
      <path d="M3 3l6 6M9 3l-6 6" />
    </svg>
  );
}

const LABEL: Record<Verdict, string> = { allow: "Allowed", hold: "Held", deny: "Denied" };

export function VerdictChip({ verdict }: { verdict: Verdict }) {
  return (
    <span className={`pill pill-${verdict}`}>
      <VerdictIcon verdict={verdict} />
      {LABEL[verdict]}
    </span>
  );
}

export type PillTone = "allow" | "hold" | "deny" | "neutral" | "active" | "paused";

/** Pill with a leading icon (none for neutral). Children are the visible text. */
export function Pill({ tone, children }: { tone: PillTone; children: ReactNode }) {
  return (
    <span className={`pill pill-${tone}`}>
      {tone === "allow" || tone === "active" ? <VerdictIcon verdict="allow" /> : null}
      {tone === "hold" ? <VerdictIcon verdict="hold" /> : null}
      {tone === "deny" ? <VerdictIcon verdict="deny" /> : null}
      {tone === "paused" ? (
        <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" {...ICON}>
          <path d="M4 3v6M8 3v6" />
        </svg>
      ) : null}
      {children}
    </span>
  );
}

const NOTICE_PATH = {
  info: "M12 11v5M12 8h.01",
  ok: "M8 12.5l2.7 2.7L16 9.5",
  warn: "M12 9v4M12 16h.01",
  err: "M9.5 9.5l5 5M14.5 9.5l-5 5",
} as const;

export function Notice({
  kind,
  title,
  action,
  children,
}: {
  kind: "err" | "ok" | "info" | "warn";
  title?: string;
  /** Optional right-aligned control, e.g. a Retry or Switch button. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={`notice notice-${kind}`} role={kind === "err" ? "alert" : "status"}>
      <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" {...ICON}>
        {kind === "warn" ? <path d="M12 3.5l9 16H3z" /> : <circle cx="12" cy="12" r="9" />}
        <path d={NOTICE_PATH[kind]} />
      </svg>
      <div className="notice-body">
        {title ? <div className="notice-title">{title}</div> : null}
        {children}
      </div>
      {action ? <div className="notice-action">{action}</div> : null}
    </div>
  );
}

/**
 * Cap meter. `used` and `limit` are wei. Always renders a text line under the bar so colour is never
 * the only signal. Default formatter is fmtOkb with an OKB suffix.
 */
export function Meter({
  label,
  used,
  limit,
  format = fmtOkb,
  unit = "OKB",
}: {
  label: string;
  used: bigint;
  limit: bigint;
  format?: (v: bigint) => string;
  unit?: string;
}) {
  const pct = limit > 0n ? Number((used * 100n) / limit) : 0;
  const full = limit > 0n ? used >= limit : false;
  const warn = !full && pct >= 80;
  const left = limit > used ? limit - used : 0n;
  const text = full
    ? "Cap reached"
    : warn
      ? `${pct}% used, near the cap`
      : `${pct}% used, ${format(left)} ${unit} left`;
  const readout = `${format(used)} / ${format(limit)} ${unit}`;
  return (
    <div className={`meter${full ? " is-full" : warn ? " is-warn" : ""}`}>
      <div className="meter-head">
        <span>{label}</span>
        <span className="mono">{readout}</span>
      </div>
      <div
        className="meter-track"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={Number(limit)}
        aria-valuenow={Number(used > limit ? limit : used)}
        aria-valuetext={`${format(used)} of ${format(limit)} ${unit} used, ${pct}%`}
      >
        <div className="meter-fill" style={{ width: `${Math.min(pct, 100)}%` }} />
      </div>
      <span className="meter-text">{text}</span>
    </div>
  );
}

function fmtSpan(secs: number): string {
  const m = Math.ceil(secs / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`;
}

/**
 * Time left until `until` (unix seconds). kind "expires" reads "Expires in 3h 12m" / "Expired" (red);
 * kind "ready" reads "Ready in 4m" / "Ready to apply". `now` is chain time (unix seconds), the same clock the
 * contract and the Execute/Approve gates use. Not announced.
 */
export function Countdown({ until, now, kind = "expires" }: { until: number; now: number; kind?: "expires" | "ready" }) {
  const left = until - now;
  const done = left <= 0;
  const cls = done ? (kind === "expires" ? " is-expired" : "") : left < 600 ? " is-soon" : "";
  const text = done
    ? kind === "expires"
      ? "Expired"
      : "Ready to apply"
    : `${kind === "expires" ? "Expires in" : "Ready in"} ${fmtSpan(left)}`;
  return (
    <span className={`countdown${cls}`} role="timer">
      <VerdictIcon verdict="hold" size={14} />
      {text}
    </span>
  );
}

export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon" aria-hidden="true">
        {icon ?? (
          <svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" {...ICON}>
            <rect x="4" y="6" width="16" height="12" rx="3" />
            <path d="M4 10h16" />
          </svg>
        )}
      </div>
      <h3>{title}</h3>
      {children ? <p>{children}</p> : null}
      {action}
    </div>
  );
}

/** Placeholder block. Put `aria-busy` and a Loading text on the container, not here. */
export function Skeleton({ kind = "line", w, h }: { kind?: "line" | "block" | "pill"; w?: number | string; h?: number | string }) {
  const style: CSSProperties = { width: w, height: h };
  return <div className={`skel skel-${kind}`} style={style} aria-hidden="true" />;
}

/** Mono address chip with a copy button (and optional explorer link). `full` shows the whole address, wrapped. */
export function AddressChip({
  address,
  full,
  copy = true,
  explorer,
}: {
  address: string;
  full?: boolean;
  copy?: boolean;
  explorer?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onCopy = () => {
    void navigator.clipboard?.writeText(address).then(() => {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    }, () => undefined);
  };
  return (
    <span className={`addr${full ? " addr-full" : ""}`} title={address}>
      <span className="addr-text" aria-hidden="true">
        {full ? address : shortAddr(address)}
      </span>
      <span className="sr-only">{address}</span>
      {copy ? (
        <button type="button" className="addr-btn" onClick={onCopy} aria-label="Copy address">
          {copied ? (
            <>
              <VerdictIcon verdict="allow" size={14} />
              Copied
            </>
          ) : (
            <svg width="14" height="14" viewBox="0 0 24 24" stroke="currentColor" {...ICON}>
              <rect x="9" y="9" width="11" height="11" rx="2" />
              <path d="M5 15V6a2 2 0 012-2h9" />
            </svg>
          )}
        </button>
      ) : null}
      {explorer ? (
        <a
          className="addr-btn"
          href={`https://www.oklink.com/x-layer/address/${address}`}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="View on explorer"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" stroke="currentColor" {...ICON}>
            <path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 01-2 2H6a2 2 0 01-2-2V8a2 2 0 012-2h4" />
          </svg>
        </a>
      ) : null}
      <span className="sr-only" role="status">
        {copied ? "Address copied" : ""}
      </span>
    </span>
  );
}

export type StepDef = { id: string; label: string; done?: boolean };

/** Create-flow stepper. `current` is a 0-based index. Each step links to the section `#id`. */
export function Stepper({ steps, current }: { steps: StepDef[]; current: number }) {
  return (
    <>
      <ol className="stepper" aria-label="Steps">
        {steps.map((s, i) => (
          <li key={s.id} className={s.done ? "is-done" : i === current ? "is-current" : "is-todo"}>
            <a href={`#${s.id}`} aria-current={i === current ? "step" : undefined}>
              <span className="step-num">{s.done ? <VerdictIcon verdict="allow" size={14} /> : i + 1}</span>
              {s.label}
            </a>
          </li>
        ))}
      </ol>
      <div className="stepper-bar">
        <span>
          Step {current + 1} of {steps.length}: {steps[current]?.label}
        </span>
        <div className="stepper-segs" aria-hidden="true">
          {steps.map((s, i) => (
            <i key={s.id} className={i <= current ? "is-on" : undefined} />
          ))}
        </div>
      </div>
    </>
  );
}

export type SegOption<T extends string> = { value: T; label: string; count?: number; icon?: ReactNode };

/** Filter group of toggle buttons (aria-pressed). Pass `icon` for verdict options so colour is never alone. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: SegOption<T>[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.icon}
          {o.label}
          {o.count !== undefined ? <span className="num">{o.count}</span> : null}
        </button>
      ))}
    </div>
  );
}
