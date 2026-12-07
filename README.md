<div align="center">

<img src="web/public/logo-wordmark.svg" alt="Stipend" width="360" />

**Give your AI agent a budget, not your keys.**

A spending-guard vault on X Layer. The agent can only ask the vault to pay. A TapeOut circuit
turns each request into Allowed, Held for you, or Denied, and anyone can check all 128 outcomes on chain.

[![CI](https://github.com/raj-1106/Stipend/actions/workflows/test.yml/badge.svg)](https://github.com/raj-1106/Stipend/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-6fd3a0.svg)](LICENSE)
[![Chain](https://img.shields.io/badge/X%20Layer-mainnet%20196-1d2a21.svg)](deployments/196.json)
[![Status](https://img.shields.io/badge/status-unaudited%20MVP-1d2a21.svg)](#limitations)

**[Live app](https://stipend-one.vercel.app)** · **[Policy circuit](https://stipend-one.vercel.app/policy/)** · **[Submission notes](SUBMISSION.md)**

</div>

---

## What Stipend is

An agent that pays for things usually gets a wallet key. If the agent is tricked, buggy, or the key
leaks, everything in that wallet is gone.

Stipend gives the agent a vault instead. The owner deposits OKB and sets a budget: a cap per spend,
a cap per rolling 24 hours, an "ask me above" limit, a balance floor and a list of recipients. The
agent holds a key that can call one function, `spend()`. The worst case is bounded by the budget,
not by the wallet.

Every spend gets one of three verdicts:

| Verdict | Meaning |
|---|---|
| **Allowed** | Inside every limit. The vault pays. |
| **Held** | Valid, but large or to a new recipient. Waits for the owner to approve or reject. Expires after 1 day. |
| **Denied** | Breaks a hard limit. Nothing is paid, and the decision is recorded. |

## How it works

**The policy is a public circuit.** Each spend becomes seven yes/no answers: under the per-spend
cap, inside the 24h cap, recipient listed, floor intact, above the ask-me limit, pre-approved by the
owner, first payment to this recipient. A 15-gate TapeOut circuit on our own processor maps those
bits to allow or escalate. Seven inputs means only 128 cases, and the policy page reads all 128 from
the chain and compares them with the published rules.

**The vault does not trust the circuit alone.** It re-checks the hard limits and the approval holds
in Solidity. If the circuit call reverts, returns malformed data or runs out of gas, the spend is
denied (fail closed). A faulty circuit can make an outcome stricter but never lets a spend past the
owner's caps.

**The owner controls are lopsided on purpose.**

| Instant | Timelocked (1h, 24h or 7d, chosen at creation) |
|---|---|
| Pause, tighten limits, remove a recipient, approve or reject a held spend | Raise limits, withdraw, change the circuit, add a recipient, unpause |

## Live on X Layer mainnet

Everything below can be checked on [OKLink](https://www.oklink.com/x-layer) or with `cast`. Chain
id 196, RPC `https://rpc.xlayer.tech`.

| Piece | Address or evidence |
|---|---|
| Policy processor (TapeOut) | `0x751De312a6B3731e4FAECDa8a2d631c91a6673FD`, circuit ID `1`, created through the TapeOut factory |
| Vault factory (`LeashFactory`) | `0x43a98e3FcCec981a11aa62c0C6CE4e8DE9837472`, creation fee 0.001 OKB |
| Demo vault | `0x99E9C61a588D73537886eD961E06e03061Ac5d6D`: 11 recorded decisions (5 allowed, 4 held, 2 denied), owner approvals included |
| Circuit check | All 128 outputs read from mainnet match the published rules (5 allow, 3 hold, 120 deny) |
| Deployment record | [deployments/196.json](deployments/196.json) |

The contract names on chain (`LeashFactory`, `LeashVault`, a processor named "Leash Policy") are the
project's working name and cannot change. The product is called Stipend.

## Try it

1. Open the [live app](https://stipend-one.vercel.app) and connect a wallet on X Layer.
2. **Create a vault** at `/create/`. Start small. Sensible test values: per spend `0.002`, per 24h
   `0.005`, ask me above `0.001`, floor `0.001`, deposit `0.003` OKB. The floor is permanent, so keep
   it below your deposit.
3. Give the agent key only the vault address. The agent address must differ from the owner.
4. Run the agent demo to see Held, Denied and Allowed (below), then approve the held spend from the
   vault page.

Agent demo (plays the agent against a real vault; the key is typed at a hidden prompt, never read
from a file or argument, and each step is a real transaction):

```bash
cd web
node scripts/agent-demo.mjs --vault <vault address> --rpc https://rpc.xlayer.tech
# or one step at a time: --step 1 … --step 5
```

## Repository

| Path | What is in it |
|---|---|
| [src/](src/) | `LeashFactory`, `LeashVault`, circuit interfaces. Solidity 0.8.27, OpenZeppelin 5.7 |
| [test/](test/) | Unit, fuzz, invariant and mainnet-fork tests, plus mock circuits that misbehave nine ways |
| [script/](script/) | Foundry deploy script |
| [web/](web/), [web-v2/](web-v2/) | Next.js 16 static export. Reads the chain with viem over plain `eth_call` and multicall, so it needs no server and no event logs |
| [deployments/](deployments/) | Deployed addresses per chain |

Build and test:

```bash
forge build
forge test                      # includes fork tests that read https://rpc.xlayer.tech
cd web-v2 && npm ci && npm run build
```

The frontend reads its config from `NEXT_PUBLIC_RPC_URL`, `NEXT_PUBLIC_CHAIN_ID`,
`NEXT_PUBLIC_LEASH_FACTORY`, `NEXT_PUBLIC_PROCESSOR` and `NEXT_PUBLIC_CIRCUIT_ID`. They are baked in
at build time, so a mainnet site needs a mainnet build.

## Design notes

- **Deposits** go in with a plain transfer to the vault. Vaults are full contract deployments, with no
  proxy and no admin key.
- **Rolling window.** The 24h cap uses 24 buckets, so the effective window is slightly shorter than
  the period, and up to about twice the cap can leave across a full period boundary.
- **Held spends** keep their memo and expire after one day. First payment to a new recipient is held
  even if the recipient is listed.
- **Everything the console needs is stored in the vault** (last 32 decisions, recipients, held
  spends, the pending change), because public X Layer RPCs refuse `eth_getLogs`.
- **Fees.** A flat 0.001 OKB per vault at creation. There is deliberately no per-spend fee, so
  nothing in the safety-critical spend path takes a cut.

## Limitations

- **Unaudited.** No external audit of Stipend. Start with a small amount.
- **Third-party circuit layer.** TapeOut's contracts are third-party and unaudited. We read the
  processor's beacon on chain and its `owner()` returns the zero address, so we believe the processor
  logic cannot currently be changed (inferred, not proven). The vault pins the processor address,
  circuit ID and circuit shape, and re-checks the hard limits itself.
- **Native OKB only.** No ERC-20 or stablecoin vaults yet. Agents that pay in stablecoins cannot use
  it today.
- **The circuit can only tighten.** Solidity recomputes the whole policy, so the circuit can turn an
  Allowed into a Held or Denied but never the other way. Its value is a public, free-to-check policy,
  not extra enforcement.
- **Fixed keys.** Owner and agent are set at creation and cannot be rotated. The floor, caps,
  timelock and period are immutable.
- **No outside users yet.** The mainnet vaults so far were created by the team.
- **The agent in the demo is a script,** not an AI model.

## Security

- No private key lives in the repo, in `.env.example`, in scripts or in a chat. Use an encrypted
  Foundry keystore (`cast wallet import <name> --interactive`) and `--account <name>`.
- A key that has ever been pasted into a chat is burned. Rotate it.
- Report a vulnerability by opening a private security advisory on this repository.

## Roadmap

Stablecoin (ERC-20) vaults, agent-framework integrations, key rotation, owner multisig support, and
a per-vault view of all open holds. These are plans, not features.

## License

[MIT](LICENSE).
