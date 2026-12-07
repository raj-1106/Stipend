import Link from "next/link";
import { Simulator } from "@/components/Simulator";
import { AddressChip, Notice, Pill, VerdictChip, VerdictIcon } from "@/components/ui";
import { config } from "@/lib/config";

const FEED = [
  { verdict: "allow", amount: "0.20", why: "Within all limits", to: "data provider" },
  { verdict: "hold", amount: "0.80", why: "Large spend, waiting for you", to: "exchange" },
  { verdict: "deny", amount: "5.00", why: "Over the per-spend cap", to: "data provider" },
  { verdict: "deny", amount: "0.10", why: "Not on the recipient list", to: "unknown address" },
] as const;

const STEPS = [
  {
    title: "Set a budget once",
    body: "Deposit funds into your own vault. Pick a per-spend cap, a 24 hour cap, an ask-me limit and a balance floor. List who the agent may pay.",
  },
  {
    title: "The agent only spends",
    body: "Your agent holds a key that can do one thing: ask the vault to pay. It cannot withdraw, change a limit or add a recipient.",
  },
  {
    title: "A circuit decides every time",
    body: "Each spend becomes seven yes or no answers. A public TapeOut circuit on X Layer returns allow, hold or deny, and the vault enforces it.",
  },
  {
    title: "You stay in control",
    body: "Held spends wait for your tap. Pause or tighten instantly. Anything that loosens the rules waits for a delay you chose.",
  },
];

const LEAK = [
  ["Pays a listed recipient within the caps", "Allowed"],
  ["First payment to someone new, or a large spend", "Held for you"],
  ["Pays anyone not on your list", "Denied"],
  ["Spends past the caps or the balance floor", "Denied"],
  ["Withdraws, raises a limit or adds a recipient", "Not possible for the agent"],
];

const WHY = [
  {
    title: "Public and checkable",
    body: "The policy has 7 inputs, so there are only 128 cases. The Policy page reads all 128 from the chain and compares them with the published rules.",
  },
  {
    title: "Free for anyone to read",
    body: "TapeOut circuits can be evaluated for free, so wallets, explorers and other projects can ask what the policy would do.",
  },
  {
    title: "The vault double-checks",
    body: "The vault re-checks every cap and every approval hold in Solidity. A faulty or upgraded circuit can never pay out past your limits.",
  },
];

export default function Landing() {
  return (
    <div className="page" style={{ gap: 56, paddingTop: 48 }}>
      <section className="cols" style={{ gap: 48, alignItems: "center" }}>
        <div className="stack" style={{ gap: 24 }}>
          <span className="hero-tag">Agent spending guard on X Layer</span>
          <h1 className="display">Give your AI agent a budget, not your keys.</h1>
          <p className="muted" style={{ margin: 0, fontSize: 18, lineHeight: "28px", maxWidth: 560 }}>
            Autonomous agents need to pay for things. A wallet key gives them everything. Stipend gives them a vault with
            limits, so one bad prompt or one leaked key can only cost a capped amount.
          </p>
          <div className="row" style={{ gap: 12 }}>
            <Link href="/create/" className="btn btn-primary btn-lg">
              Create a vault
            </Link>
            <Link href="/vaults/" className="btn btn-secondary btn-lg">
              Open my vaults
            </Link>
            <Link href="/policy/" className="btn btn-ghost btn-lg">
              Check the policy
            </Link>
          </div>
          <ul className="stack" style={{ gap: 10, listStyle: "none", margin: 0, padding: 0, fontSize: 14 }}>
            {[
              ["128 of 128", "circuit outcomes checked on X Layer"],
              ["You", "own the vault and can pause it instantly"],
              ["No custody", "by Stipend, ever"],
            ].map(([strong, rest]) => (
              <li key={strong} className="row" style={{ gap: 10, flexWrap: "nowrap", alignItems: "flex-start" }}>
                <span style={{ color: "var(--accent)", display: "inline-flex", paddingTop: 3 }}>
                  <VerdictIcon verdict="allow" size={14} />
                </span>
                <span className="muted">
                  <strong style={{ color: "var(--text)" }}>{strong}</strong> {rest}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <section className="card card-elev" aria-labelledby="feed-h">
          <div className="row-between">
            <h2 id="feed-h">Agent activity</h2>
            <Pill tone="neutral">Example</Pill>
          </div>
          <div className="divider-list stack" style={{ gap: 0 }}>
            {FEED.map((r, i) => (
              <div key={i} className="row" style={{ gap: 12, flexWrap: "nowrap", alignItems: "flex-start", padding: "12px 0" }}>
                <VerdictChip verdict={r.verdict} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>
                    <span className="num">{r.amount}</span> OKB to {r.to}
                  </div>
                  <div className="help">{r.why}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </section>

      <section aria-labelledby="how-h">
        <h2 id="how-h" className="land-h">
          How it works
        </h2>
        <div className="feature-grid">
          {STEPS.map((s, i) => (
            <div key={s.title} className="card" style={{ gap: 10 }}>
              <span className="step">{i + 1}</span>
              <h3 style={{ fontSize: 18 }}>{s.title}</h3>
              <span className="help" style={{ fontSize: 15, lineHeight: "22px" }}>
                {s.body}
              </span>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="try-h">
        <h2 id="try-h" className="land-h">
          Try the policy
        </h2>
        <p className="land-sub">
          This is the same 7-input policy the circuit runs on chain. Change the spend and see what the vault would do.
        </p>
        <Simulator />
      </section>

      <section aria-labelledby="leak-h">
        <h2 id="leak-h" className="land-h">
          If the agent key leaks
        </h2>
        <p className="land-sub">
          The most that can leave is about one rolling cap per window (up to roughly twice that across a window boundary), only to recipients you listed, until you pause.
        </p>
        <div className="card divider-list" style={{ padding: 0, gap: 0, overflow: "hidden" }}>
          {LEAK.map(([a, b]) => (
            <div key={a} className="leak-row">
              <span>{a}</span>
              <Pill tone={b === "Allowed" ? "allow" : b === "Held for you" ? "hold" : b === "Denied" ? "deny" : "neutral"}>{b}</Pill>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="why-h">
        <h2 id="why-h" className="land-h">
          Why a circuit and not just an if
        </h2>
        <div className="feature-grid">
          {WHY.map((w) => (
            <div key={w.title} className="card" style={{ gap: 8 }}>
              <h3 style={{ fontSize: 18 }}>{w.title}</h3>
              <span className="help" style={{ fontSize: 15, lineHeight: "22px" }}>
                {w.body}
              </span>
            </div>
          ))}
        </div>
      </section>

      <section className="card" aria-labelledby="live-h">
        <h2 id="live-h" className="land-h" style={{ margin: 0 }}>
          Live on X Layer mainnet
        </h2>
        <span className="help">Chain {config.chainId}. Read them yourself, then trust them.</span>
        {[
          ["Policy processor", config.processor],
          ["LeashFactory", config.factory],
        ].map(([name, addr]) =>
          addr ? (
            <div key={name} className="addr-row">
              <span style={{ fontWeight: 600 }}>{name}</span>
              <AddressChip address={addr} full explorer />
            </div>
          ) : null,
        )}
        <div className="addr-row">
          <span style={{ fontWeight: 600 }}>Policy circuit</span>
          <span className="mono">ID {config.circuitId?.toString()}</span>
        </div>
      </section>

      <section className="cta-band" aria-labelledby="cta-h">
        <div>
          <h2 id="cta-h" style={{ fontSize: 26, lineHeight: "32px", letterSpacing: "-0.01em" }}>
            Set the budget before the agent runs.
          </h2>
          <p className="muted" style={{ margin: "8px 0 0" }}>
            It takes one transaction. You can pause it with another.
          </p>
        </div>
        <div className="row" style={{ gap: 12 }}>
          <Link href="/create/" className="btn btn-primary btn-lg">
            Create a vault
          </Link>
          <Link href="/vaults/" className="btn btn-secondary btn-lg">
            Open my vaults
          </Link>
        </div>
      </section>

      <div style={{ maxWidth: 720 }}>
        <Notice kind="warn">
          <strong>Honest limits.</strong> TapeOut contracts are third-party, upgradeable and unaudited. Owner and agent keys are
          fixed when a vault is created, so rotating the agent means a new vault. Stipend itself has not had an external audit.
          Start with a small deposit.
        </Notice>
      </div>
    </div>
  );
}
