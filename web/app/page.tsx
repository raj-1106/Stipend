import Link from "next/link";
import { Simulator } from "@/components/Simulator";
import { VerdictChip } from "@/components/ui";
import { config } from "@/lib/config";

const EXPLORER = "https://www.oklink.com/x-layer/address/";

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

export default function Landing() {
  return (
    <>
      <section className="hero">
        <div className="hero-inner">
          <div className="hero-copy">
            <span className="hero-tag">Agent spending guard on X Layer</span>
            <h1>Give your AI agent a budget, not your keys.</h1>
            <p>
              Autonomous agents need to pay for things. A wallet key gives them everything. Stipend gives them a vault with
              limits, so one bad prompt or one leaked key can only cost a capped amount.
            </p>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              <Link href="/create/" className="btn-hero">
                Create a vault
              </Link>
              <Link href="/policy/" className="btn-hero-ghost">
                Check the policy
              </Link>
            </div>
            <ul className="hero-facts">
              <li>
                <strong>128 of 128</strong> circuit outcomes checked on X Layer
              </li>
              <li>
                <strong>You</strong> own the vault and can pause it instantly
              </li>
              <li>
                <strong>No custody</strong> by Stipend, ever
              </li>
            </ul>
          </div>

          <div className="hero-card" aria-label="Example activity feed">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong style={{ fontSize: 15 }}>Agent activity</strong>
              <span className="chip chip-neutral">Example</span>
            </div>
            {FEED.map((r, i) => (
              <div key={i} className="feed-row">
                <VerdictChip verdict={r.verdict} />
                <div style={{ flexGrow: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>{r.amount} OKB to {r.to}</div>
                  <div className="help">{r.why}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <div className="page" style={{ gap: 56, paddingTop: 56 }}>
        <section>
          <h2 className="land-h">How it works</h2>
          <div className="feature-grid">
            {STEPS.map((s, i) => (
              <div key={s.title} className="card" style={{ gap: 10 }}>
                <span className="step">{i + 1}</span>
                <h3 style={{ margin: 0, fontSize: 18 }}>{s.title}</h3>
                <span className="help" style={{ fontSize: 15 }}>
                  {s.body}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section>
          <h2 className="land-h">Try the policy</h2>
          <p className="land-sub">
            This is the same 7-input policy the circuit runs on chain. Change the spend and see what the vault would do.
          </p>
          <Simulator />
        </section>

        <section>
          <h2 className="land-h">If the agent key leaks</h2>
          <p className="land-sub">
            The most that can leave is about one rolling cap per window (up to roughly twice that across a window boundary), only to recipients you listed, until you pause.
          </p>
          <div className="card" style={{ padding: 0, overflow: "hidden" }}>
            {LEAK.map(([a, b], i) => (
              <div key={a} className="leak-row" style={{ borderTop: i ? "1px solid var(--soft)" : "none" }}>
                <span>{a}</span>
                <span className={`chip ${b === "Allowed" ? "chip-allow" : b === "Held for you" ? "chip-hold" : "chip-deny"}`}>{b}</span>
              </div>
            ))}
          </div>
        </section>

        <section>
          <h2 className="land-h">Why a circuit and not just an if</h2>
          <div className="feature-grid">
            <div className="card" style={{ gap: 8 }}>
              <h3 style={{ margin: 0, fontSize: 18 }}>Public and checkable</h3>
              <span className="help" style={{ fontSize: 15 }}>
                The policy has 7 inputs, so there are only 128 cases. The Policy page reads all 128 from the chain and compares
                them with the published rules.
              </span>
            </div>
            <div className="card" style={{ gap: 8 }}>
              <h3 style={{ margin: 0, fontSize: 18 }}>Free for anyone to read</h3>
              <span className="help" style={{ fontSize: 15 }}>
                TapeOut circuits can be evaluated for free, so wallets, explorers and other projects can ask what the policy would
                do.
              </span>
            </div>
            <div className="card" style={{ gap: 8 }}>
              <h3 style={{ margin: 0, fontSize: 18 }}>The vault double-checks</h3>
              <span className="help" style={{ fontSize: 15 }}>
                The vault re-checks every cap and every approval hold in Solidity. A faulty or upgraded circuit can never pay out
                past your limits.
              </span>
            </div>
          </div>
        </section>

        <section className="card" style={{ gap: 14 }}>
          <h2 className="land-h" style={{ margin: 0 }}>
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
                <a className="mono" href={`${EXPLORER}${addr}`} target="_blank" rel="noopener noreferrer">
                  {addr}
                </a>
              </div>
            ) : null,
          )}
          <div className="addr-row">
            <span style={{ fontWeight: 600 }}>Policy circuit</span>
            <span className="mono">ID {config.circuitId?.toString()}</span>
          </div>
        </section>

        <section className="cta-band">
          <div>
            <h2 style={{ margin: 0, fontSize: 26, letterSpacing: "-0.01em" }}>Set the budget before the agent runs.</h2>
            <p style={{ margin: "8px 0 0", opacity: 0.85 }}>It takes one transaction. You can pause it with another.</p>
          </div>
          <Link href="/create/" className="btn-hero">
            Create a vault
          </Link>
        </section>

        <section className="help" style={{ maxWidth: 720 }}>
          <strong>Honest limits.</strong> TapeOut contracts are third-party, upgradeable and unaudited. Owner and agent keys are
          fixed when a vault is created, so rotating the agent means a new vault. Stipend itself has not had an external audit.
          Start with a small deposit.
        </section>
      </div>
    </>
  );
}
