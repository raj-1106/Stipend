import { formatEther, isAddress, parseEther, type Address } from "viem";

export function shortAddr(a: string): string {
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

/** Wei to a short OKB string: at most 4 decimals, trailing zeros trimmed. */
export function fmtOkb(wei: bigint): string {
  if (wei > 0n && wei < 100_000_000_000_000n) return "<0.0001";
  const [whole, frac = ""] = formatEther(wei).split(".");
  const trimmed = frac.slice(0, 4).replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole;
}

/** Parses a user-typed OKB amount. Returns undefined when it is not a valid non-negative number. */
export function parseOkb(input: string): bigint | undefined {
  const t = input.trim();
  if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) return undefined;
  try {
    return parseEther(t.endsWith(".") ? t.slice(0, -1) : t);
  } catch {
    return undefined;
  }
}

export function asAddress(input: string): Address | undefined {
  const t = input.trim();
  return isAddress(t, { strict: false }) ? (t as Address) : undefined;
}

export function timeAgo(unixSeconds: number, now = Date.now() / 1000): string {
  const d = Math.max(0, Math.round(now - unixSeconds));
  if (d < 60) return "just now";
  if (d < 3600) return `${Math.floor(d / 60)} min ago`;
  if (d < 86_400) return `${Math.floor(d / 3600)} h ago`;
  return `${Math.floor(d / 86_400)} d ago`;
}

/** A fixed length of time: "1 hour", "24 hours", "7 days". Falls back to a countdown for odd values. */
export function duration(seconds: number): string {
  if (seconds > 0 && seconds % 86_400 === 0) {
    const d = seconds / 86_400;
    return `${d} day${d === 1 ? "" : "s"}`;
  }
  if (seconds > 0 && seconds % 3600 === 0) {
    const h = seconds / 3600;
    return `${h} hour${h === 1 ? "" : "s"}`;
  }
  return countdown(seconds);
}

/** "21 h 40 min" style countdown for a number of seconds. */
export function countdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h} h ${String(m).padStart(2, "0")} min`;
}
