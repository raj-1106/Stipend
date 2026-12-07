# Stipend on X Layer: submission draft

Fill every `[BRACKET]` after the mainnet run. Do not submit with a bracket left in. Everything not in brackets is true of the code in this repo today.

## One line

Give an AI agent a spending budget instead of a private key to your funds. A TapeOut circuit on X Layer decides whether each spend is allowed, held for you, or denied, and anyone can check the rules.

## Links

- Live app: https://stipend-one.vercel.app
- Source: https://github.com/raj-1106/Stipend (MIT)
- Policy circuit (X Layer mainnet, chain 196): processor `0x751De312a6B3731e4FAECDa8a2d631c91a6673FD`, circuit ID `1`
- Factory (contract name `LeashFactory`): `0x43a98e3FcCec981a11aa62c0C6CE4e8DE9837472`
- Demo video (3 minutes or less): [VIDEO URL]

Naming note: the product is called Stipend. The contracts were deployed under the project's working name, so on chain they appear as `LeashFactory`, `LeashVault` and a processor named "Leash Policy" (symbol LSHP). Those names are permanent.

## The problem

Autonomous agents need to pay for things. The usual setup gives the agent a wallet key, so one prompt injection or leaked key can empty the wallet. Teams respond by not letting agents spend at all, or by hand-approving everything.

## What it does

The owner creates a vault, deposits funds, and sets four numbers: a per-spend cap, a rolling 24 hour cap, an "ask me above" limit, and a balance floor. The agent key can only call `spend`. For every spend the vault works out seven yes or no answers and asks a TapeOut circuit for a verdict:

| Verdict | When |
|---|---|
| Allowed | every hard limit passes and nothing needs approval |
| Held for the owner | limits pass, but the spend is large, or it is the first payment to that recipient |
| Denied | the recipient is not listed, or a cap or the floor would be broken |

The owner can pause instantly and lower limits instantly. Raising limits, withdrawing, switching the policy circuit, adding a recipient and unpausing all wait for a delay the owner chose at creation. If the agent key is stolen, the most that can leave is about one rolling cap per window (up to roughly twice that across a window boundary), only to listed recipients, until the owner pauses.

## Target users and how to reach them

Teams running agents that spend onchain: trading and market-making bots, agents that buy data or compute, and x402 style pay-per-call agents. Reach them through the X Layer and TapeOut communities and agent-builder channels, and by shipping the vault as a drop-in for any agent that can sign one transaction type. [ADD ONE CONCRETE CHANNEL YOU WILL ACTUALLY USE]

## Revenue model

A flat creation fee, set when the factory is deployed (0.001 OKB in the default deploy script), is paid to the deployer each time a vault is created. The rest of the value sent becomes the vault's first deposit, and the fee never touches vault funds afterwards.

Why users would pay: the fee is small next to the loss it prevents, and the policy is a reusable circuit, so each vault is cheap to set up. Why they would keep using it: held spends and the activity feed make the vault the place an owner supervises the agent every day.

Honest limit: a one-time fee does not scale with usage. A per-spend or subscription fee is the obvious next step and is deliberately not built, because a cut inside the spend path would add risk to the safety-critical code. Real usage today: two vaults on mainnet, both created by the team. No outside users yet.

## How it uses TapeOut

- **Circuit as the policy.** A 15-gate NAND circuit maps seven input bits to allow and hold. The vault calls `eval` on the processor in every spend, as a gas-capped static call that fails closed.
- **Fully checkable.** The circuit has 7 inputs, so there are only 128 cases. The policy page shows every outcome and has a button that reads all 128 from the chain and compares them with the published rules. All 128 matched in our tests against the live contracts.
- **Own processor and circuit.** We created our own processor through the TapeOut factory and taped the circuit out on it. Processor and circuit ID are above.
- **Hosting.** The console is a static site hosted at the access link above. A DeWEB publisher script is written but the site is not published to DeWEB.

Why the circuit matters and not just a Solidity `if`: the rules are public, evaluable for free by anyone (wallets, explorers, other projects), and swappable by the owner only through the delay. The processor is a TapeOut beacon proxy. We read its beacon on chain: `owner()` returns the zero address, so we believe the processor logic cannot currently be changed (inferred, not proven). TapeOut's factory is a separate upgradeable proxy. The vault also re-checks every hard limit itself, so a faulty or changed circuit can never allow more than the owner's caps. We say this plainly because TapeOut's contracts are third-party and unaudited.

## What is new in this build

This idea first existed as Leash, a NEAR Protocol project: a keyless agent account with a sliding-window spend limit and an NFT-held owner. Everything below was written for this hackathon, in Solidity, with no code carried over:

- The vault and factory contracts for X Layer, including the 24-bucket rolling window and the timelocked owner actions, rewritten from the design.
- The TapeOut policy circuit, its reference model, and its tests.
- The "held for approval" verdict and the owner approval flow, which the NEAR version did not have.
- On-chain activity buffer, recipient list and held-spend memo, so the console works without event logs (public X Layer RPCs refuse `eth_getLogs`).
- The three-screen console, the agent demo script, the DeWEB publisher, and the browser test.

## Testing

- 62 Solidity tests: unit, fuzz, handler-driven invariants and fork tests against the live TapeOut contracts. Two hand-made mutations of the contract (dropping the rolling-window record, dropping the Solidity re-check) are caught by the suite.
- 40 browser checks against the built site with a mock wallet on a local fork, covering the full owner and agent journey, phone width, and that the site makes no request except to the RPC.
- Slither was run: 3 medium or high findings, all reviewed and benign. No external audit.

## Known limits (say these in the video or the README, do not hide them)

- TapeOut contracts are unaudited and upgradeable. Re-check the factory before use.
- Owner and agent keys are fixed at creation. Rotating the agent means a new vault.
- The vault checks the circuit's shape, not its exact netlist hash.
- [DEWEB GATEWAY: tested or not]

## Demo video script (under 3 minutes)

| Time | Show | Say |
|---|---|---|
| 0:00 to 0:20 | Title, then an agent wallet draining in a sentence | "Agents need money. A key gives them all of it." |
| 0:20 to 0:50 | Create-vault page: set caps, add a recipient, sign | "You set a budget once. The agent can only call spend." |
| 0:50 to 1:40 | Run the agent script; dashboard shows Held, Denied, Denied, Held | "Each spend becomes seven yes or no answers and a circuit decides." Approve one held spend. |
| 1:40 to 2:10 | Policy page: flip switches, then verify all 128 on-chain | "Every outcome is public and checkable. This is TapeOut doing the work." |
| 2:10 to 2:35 | Pause, then request a limit increase and show the delay | "Loosening waits. If the key leaks, the loss is capped." |
| 2:35 to 3:00 | Business model and the honest limits | "A flat fee per vault. Third-party, unaudited TapeOut, so the vault re-checks the caps and the approval holds itself." |
