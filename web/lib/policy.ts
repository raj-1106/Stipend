// Mirrors PolicyNetlist.model in the Solidity tests. The on-chain circuit is checked against this on the Policy page.

export type Verdict = "allow" | "hold" | "deny";

export const INPUTS = [
  { label: "Under the per-spend cap", group: "Hard limit" },
  { label: "Within the rolling 24 hour cap", group: "Hard limit" },
  { label: "Recipient is on the list", group: "Hard limit" },
  { label: "Leaves the balance floor intact", group: "Hard limit" },
  { label: "Spend is above the ask-me limit", group: "Needs approval" },
  { label: "You have pre-approved this spend", group: "Needs approval" },
  { label: "First payment to this recipient", group: "Needs approval" },
] as const;

/** Circuit output byte for a 7-bit input byte: bit0 = allow, bit1 = escalate. */
export function model(input: number): number {
  const b = (i: number) => (input >> i) & 1;
  const base = b(0) && b(1) && b(2) && b(3);
  const cond = (!b(4) || b(5)) && (!b(6) || b(5));
  if (base && cond) return 1;
  if (base) return 2;
  return 0;
}

export function verdictOf(out: number): Verdict {
  return out === 1 ? "allow" : out === 2 ? "hold" : "deny";
}

export function arrayToBits(bits: number[]): number {
  return bits.reduce((acc, v, i) => acc | (v << i), 0);
}

const FAIL_TEXT = [
  "Over the per-spend cap",
  "Would exceed the rolling cap",
  "Not on the recipient list",
  "Would leave less than the balance floor",
];

/** Plain-language reason for a recorded decision, from the input bits the circuit saw. */
export function reasonFor(verdict: Verdict, bits: number): string {
  if (verdict === "deny") {
    for (let i = 0; i < 4; i++) if (!((bits >> i) & 1)) return FAIL_TEXT[i];
    return "Denied by the policy";
  }
  const large = (bits >> 4) & 1;
  const pre = (bits >> 5) & 1;
  const isNew = (bits >> 6) & 1;
  if (verdict === "hold") {
    if (large && isNew) return "Large spend to a new recipient";
    return large ? "Large spend" : "New recipient";
  }
  if (pre && (large || isNew)) return "You approved it";
  return "Within all limits";
}

/** Plain-language explanation for the interactive checker on the Policy page. */
export function explain(bits: number[]): { verdict: Verdict; reason: string } {
  const failed = INPUTS.slice(0, 4)
    .filter((_, i) => !bits[i])
    .map((d) => d.label.toLowerCase());
  const out = model(arrayToBits(bits));
  if (out === 1) return { verdict: "allow", reason: "Every hard limit passes and nothing needs your approval. The vault pays it." };
  if (out === 2) {
    const why: string[] = [];
    if (bits[4] && !bits[5]) why.push("it is above the ask-me limit");
    if (bits[6] && !bits[5]) why.push("it is the first payment to this recipient");
    return { verdict: "hold", reason: `Limits pass, but ${why.join(" and ")}. It waits for you to approve.` };
  }
  return { verdict: "deny", reason: `It fails a hard limit: ${failed.join(", ")}.` };
}
