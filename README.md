# Stipend on X Layer: agent spending guard with a TapeOut policy circuit

Status: live on X Layer mainnet and used (demo vault 0x99E9C61a588D73537886eD961E06e03061Ac5d6D has 11 recorded decisions: 5 allowed, 4 held, 2 denied). Tests also run against a fork of X Layer. Contracts (processor 0x751De312a6B3731e4FAECDa8a2d631c91a6673FD, circuit ID 1, factory 0x43a98e3FcCec981a11aa62c0C6CE4e8DE9837472). The on-chain names are LeashFactory, LeashVault and a processor called "Leash Policy", the project's working name, and cannot change. The product is called Stipend.

## Product

An AI agent gets an on-chain vault with a spending budget instead of a private key to your funds. The agent key can only call `spend()`. A TapeOut circuit decides whether each spend is allowed, held for owner approval, or denied. The owner console is a static web app: https://stipend-one.vercel.app

Target users: teams running autonomous agents (trading, payments, x402 purchases) on X Layer.
Revenue: a flat per-vault creation fee, paid in OKB. A per-spend fee is deliberately not built.
Why keep using it: policy chips are reusable, and every spend leaves an auditable allow/hold/deny verdict.

## Why the circuit is load-bearing (not decoration)

The policy circuit takes 7 input bits, so the full truth table has 128 rows. The console shows every row and anyone can replay it with `eval`. Solidity computes the bits from live state. The circuit maps bits to a verdict.

Inputs (LSB first): perTxOk, periodOk, recipientAllowed, floorOk, isLargeSpend, ownerPreApproved, recipientIsNew.
Outputs (2 bits): allow, escalate.
Rule: base = perTxOk AND periodOk AND recipientAllowed AND floorOk. Large spends and new recipients need pre-approval. allow = base AND (NOT isLargeSpend OR ownerPreApproved) AND (NOT recipientIsNew OR ownerPreApproved). escalate = base AND NOT allow.

The owner can swap the policy circuit id, under a timelock. Third parties can call `eval` for free to audit a vault's rules without touching the vault.

Defense in depth: Solidity enforces absolute hard caps regardless of the circuit. If the circuit call fails, reverts, or returns malformed data, the spend is denied (fail closed). TapeOut is third-party, upgradeable and unaudited, so a circuit bug can never raise the cap above the Solidity limit.

## CROPS gate

| | Answer |
|---|---|
| Censorship resistance | Nobody can block the owner from pausing or withdrawing after the timelock. The agent path depends on the TapeOut processor staying callable. |
| Open source and free | MIT license. Console is a static site. |
| Privacy | All spends, caps and recipients are public on-chain. Accepted for the MVP. |
| Security | Owner controls funds and policy swaps. No upgrade proxy and no admin key on the vault. Emergency pause is owner-only and instant. Loosening or withdrawing is timelocked. |

Default: non-upgradeable vault. Main compromise: depends on an upgradeable, unaudited third-party processor, mitigated by pinning the processor address, circuit id and circuit shape, plus fail-closed hard caps and a Solidity re-check of the owner-approval holds. Escape path: owner withdraws after the timelock, or pauses instantly.

## Onchain / offchain boundary

Onchain: vault funds, caps, spend ledger buckets, allowlist, owner, pending timelocked actions, policy circuit pin, the circuit itself.
Offchain: console UI, agent runtime, truth-table rendering, spend history views (read from contract state and the on-chain activity buffer, not from event logs), notifications.

## Contracts (limit is 3, target is 2)

1. `LeashVault` (one per agent, non-upgradeable): holds OKB, enforces hard caps, evaluates the circuit, owns the timelock.
2. `LeashFactory`: deploys vaults (one full contract per vault, not clones) and registers them so the console can list them.

Stretch, UNVERIFIED: owner is the holder of a TapeOut circuit NFT (bearer ownership via `ownerOf` on the circuits contract), and the vault address is an ERC-6551 container. If the container cannot host custom logic, the owner stays a plain address.

## State transitions

| Transition | Caller | Why they pay gas | If nobody calls |
|---|---|---|---|
| `spend(to, amount, memo)` | agent key | agent wants to pay | no spend, funds stay in vault |
| `pause()` | owner | stops an incident | vault stays active |
| `tighten(perTx, period)` | owner | reduces risk | caps unchanged |
| `request(kind)` loosen, withdraw, swap circuit, add recipient | owner | wants the change | nothing changes |
| `execute()` after timelock | owner | wants the change | request stays pending, funds safe |
| `cancel()` | owner | changed their mind | pending request is cleared |
| `approve(spendId)` for an escalated spend | owner | unblocks the agent | spend stays held, funds safe |
| plain OKB transfer (`receive`) | anyone | funds the agent | n/a |

No function relies on a keeper. Every fund-moving path has a safe outcome when nobody calls.

## Chain

X Layer mainnet (chain id 196). Reason: this is the hackathon chain and the only chain with the TapeOut X Layer deployment. Measure fees live with `cast gas-price` before quoting any cost.

## Test plan

- Unit: every transition, access control, zero and max values, pause, timelock expiry.
- Fuzz (`bound`, not `assume`): per-tx cap, period cap, bucket rollover, floor, fee math.
- Invariant (handler-driven, `fail_on_revert = true`): vault balance equals deposits minus spends minus withdrawals; rolling-window spend never exceeds the period cap; agent can never move more than the hard cap.
- Fork (pinned block): circuit `eval` call with gas cap, fail-closed on bad return data, processor and circuit pin check.
- Static analysis: `slither .`, resolve every high and medium finding.
- Peer review: a separate reviewer pass before launch, then ethskills `audit`.

## Built contracts

- [LeashVault.sol](src/LeashVault.sol): per-agent vault. Agent calls `spend`. Owner can `pause`, `tighten`, `removeRecipient`, `approve` or `reject` held spends instantly. Loosening caps, withdrawing, swapping the policy circuit, adding a recipient and unpausing go through one pending request and a timelock (minimum 1 minute, maximum 30 days, chosen at creation).
- [LeashFactory.sol](src/LeashFactory.sol): deploys vaults, makes the caller the owner, lists vaults by owner so the console needs no event logs, and charges a flat creation fee (fixed at deployment, default 0.001 OKB, paid to the deployer). The fee comes out of the value sent with `createVault`; the rest is the vault's first deposit, and the factory never holds funds.
- [PolicyNetlist.sol](src/PolicyNetlist.sol): the 15-gate policy circuit and its Solidity reference model.

Behaviour that differs from the early plan, on purpose:

- The first payment to any recipient is always held for owner approval (the circuit's "new recipient" rule). Later small payments to that recipient are allowed.
- Policy outcomes never revert. A denial is logged as `SpendDenied` and returned, so the console has an auditable feed. A circuit that reverts, runs out of gas, or returns malformed data reverts the spend (fail closed).
- Owner and agent are fixed at creation. Rotating the agent key means creating a new vault.
- Revenue is a flat creation fee only. There is no fee on agent spend, because a per-spend cut would sit inside the safety-critical path. The basis-point model in the product section is not built.
- The vault does not pin the circuit's netlist hash. It checks only the circuit's shape (7 inputs, 2 outputs, no latch) when the policy is set.

## Frontend

Next.js 16 static export in [web/](web/): create vault (`/create/`), your vaults (`/vaults/`), vault dashboard (`/vault/?a=0x…`), policy circuit (`/policy/`). A redesigned copy of the same app is in [web-v2/](web-v2/). Everything is client side. It reads the chain with viem over plain `eth_call` and multicall, and signs with the browser's wallet. It needs no server, no event logs and no runtime request to any host other than the RPC, so it can be stored on DeWEB. Fonts are bundled at build time.

The vault itself keeps the data the console needs: the last 32 decisions, the recipient list, held spends with their memo, and the pending timelocked change. Public X Layer RPCs refuse `eth_getLogs`, which is why nothing depends on logs.

Run it against a local fork (nothing here touches mainnet):

```bash
anvil --fork-url https://rpc.xlayer.tech --fork-block-number 76054360 --port 8545
# give the deployer BEM, then deploy (see Deploy.s.sol); use an account with no EIP-7702 code
forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast --unlocked --sender <anvil account 2>
bash scripts/gen-abi.sh                       # after any contract change
cd web && cp .env.example .env.local          # then fill in the deployed addresses
npm run build && npx serve out
```

Config comes from `NEXT_PUBLIC_RPC_URL`, `NEXT_PUBLIC_CHAIN_ID`, `NEXT_PUBLIC_LEASH_FACTORY`, `NEXT_PUBLIC_PROCESSOR` and `NEXT_PUBLIC_CIRCUIT_ID`. They are baked in at build time, so a mainnet site needs a mainnet build.

Browser test: [web/e2e/e2e.mjs](web/e2e/e2e.mjs), 40 checks, run against the exported site in Edge or Chrome with a mock wallet that forwards to the fork (setup is in the file header). It creates a vault through the UI and checks the creation fee, has an agent spend, approves and rejects held spends, tightens limits, pauses, waits out the timelock to unpause and withdraw, verifies all 128 circuit outcomes on-chain, and checks phone width and that no request leaves localhost.

Agent demo: [web/scripts/agent-demo.mjs](web/scripts/agent-demo.mjs) plays the agent for the video (a held first payment, a denied unlisted address, a denied over-cap spend, a held large spend). It refuses any key that is not the vault's agent, and the key is typed hidden, never read from a file or argument.

Findings worth knowing:

- Anvil's first two accounts carry EIP-7702 delegation code on X Layer, so ERC-1155 minting to them reverts. A real deployer wallet must be a fresh key with no delegation.
- X Layer's public RPCs (OKX, dRPC free tier) do not serve `eth_getLogs` over useful ranges. Multicall3 at the standard address works.

## DeWEB hosting

[web/scripts/publish-deweb.mjs](web/scripts/publish-deweb.mjs) stores the static export in a circuit container on TapeOut's `SiteRegistry`. It verifies the registry's pinned implementation before writing, prints the full plan and cost, asks you to type `yes`, resumes safely (files already on chain with the same hash are skipped), and re-reads every file's SHA-256 from the chain at the end. The signer must hold the circuit NFT. On a real chain the private key is typed into a hidden prompt and never saved or accepted as an argument.

```bash
cd web
node scripts/publish-deweb.mjs --processor <processor> --circuit-id <id> --dry-run   # plan only
node scripts/publish-deweb.mjs --processor <processor> --circuit-id <id>             # asks for your key, then "yes"
```

Verified on a fork of X Layer with the real `SiteRegistry`, opener and TapeOut factory:

| Check | Result |
|---|---|
| Publish | 55 files, 1.33 MB, 92 transactions, every file re-read and matched to its on-chain SHA-256 |
| Read-back | an independent checker (viem only) read all files off the chain and found them byte-identical to the build |
| Routes | `/`, `/vault/`, `/policy/`, with and without a trailing slash or a `?a=` query, all resolve per the spec; an unknown file gives 404 |
| "100% on-chain" scan | no off-chain reference in any HTML or CSS, and no dangling reference to a file that is not on chain |
| Limits | largest file 229 KB against an 8.4 MB cap; no reserved paths; far below the viewer's 2,000 file and 32 MB preload caps |
| Cost at X Layer's real gas price (0.02 gwei) | about 0.0064 OKB of gas for 318 million gas, plus the 0.08 OKB container open fee |

Facts read from mainnet: `SiteRegistry` `0xd6efb7ad…9ADB6` and `DomainBinding` `0x68809fd2…666f9` both have code, and their implementation slots match the list TapeKit pins. `DomainBinding.monthlyFee()` reads 0 on X Layer, so binding a `.tape` name may currently be free. That is unconfirmed until a real bind succeeds.

Not tested, and needs a real run:

- The TapeKit service-worker gateway rendering the site. I could not run TapeKit's own kernel or gateway (running downloaded third-party code was blocked), so the check above applies their written rules with independent code. The expected gateway host for the policy processor is `<circuit id>-2-<processor index>.tapekit.org`. For the local fork that would be `1-2-424`.
- A wallet connecting inside the gateway origin. DeWEB gives each site its own origin, and the spec says a wallet may be injected under a real origin.
- The gateway blocks requests to hosts it does not list. `rpc.xlayer.tech` and `xlayerrpc.okx.com` are on its list, but dRPC and thirdweb are not, so a mainnet build must use one of those two as `NEXT_PUBLIC_RPC_URL`.
- TapeKit's plain preview viewer shows only the home page for apps that route with the History API, so the vault and policy pages need the gateway or the browser extension. Say so in the demo and submission.
- Name binding (`DomainBinding.bind`) is not in the publisher. Do it from the HashPort console, or with a direct contract call once you have confirmed the fee.

## Test status

`forge test` passes 62 tests (the invariant suite holds 7 invariants). Slither was run on the contracts: 3 medium or high findings, all reviewed and benign (an intended payout to the recipient, a time-bucket index flagged as weak randomness, and an ignored return value). Low and informational findings were not reviewed.

| Suite | Tests | What it covers |
|---|---|---|
| LeashVaultTest | 43 | every transition, access control, timelock, held-spend expiry, reentrancy, fail-closed on 6 kinds of circuit misbehaviour |
| LeashVaultFuzzTest | 5 | per-tx cap over the whole uint256 range, sliding window against an independent payout ledger, tighten never raises |
| LeashVaultInvariantTest | 7 invariants | value conservation, window cap against observed payouts, floor, no payment to non-allowlisted recipients |
| LeashVaultForkTest | 5 | full flow with the real taped-out circuit on a pinned X Layer fork |
| PolicyCircuitForkTest, EvalForkTest | 7 | circuit tape-out and all 128 truth-table rows on the live contracts |

Mutation checks done by hand: removing the window recording is caught by unit, fuzz and invariant tests. Removing the Solidity re-check of hard conditions is caught by unit tests. An earlier version of the invariant suite missed the first mutant, so a directed "burst" action and an independent payout ledger were added.

Verified on mainnet with `eth_call`: X Layer executes PUSH0, MCOPY and TSTORE, so the Cancun compiler target is safe.

## Verified on a pinned X Layer fork (block 76,054,360)

`forge test --match-contract PolicyCircuitForkTest` passes 5 of 5 against the live contracts:

- The 15-gate policy circuit tapes out on a fresh processor and matches the Solidity model on all 128 input rows.
- `eval` costs about 70,000 gas per call for this circuit.
- All 15 NAND transistors are burned and the netlist is stored unchanged.
- An unknown circuit id reverts, which the vault treats as deny.

## The community integration spec is out of date

The Cerebr `TAPEOUT.md` spec disagrees with the live contracts. Trust the chain, not the spec:

| Item | Community spec | Live at pinned block |
|---|---|---|
| `createCPU` fee | 0.0066 OKB, payable | 0.1 BEM (1e7, 8 decimals) pulled by allowance, function is non-payable |
| `mintPrice` bound | none | at most `MAX_MINT_PRICE` = 1e12 ("price too high" otherwise) |
| `mint` | payable in OKB | non-payable, per-call protocol fee pulled in BEM |
| `tapeout` fee | 0.0013 OKB exact | 0.0013 OKB exact (matches) |
| Built-in processor #0 | mintable | all 100,000 transistors already minted, so we need our own processor |

Factory proxy `0x1f09DAeFA827f02CBb40967cc91b259763760761`, implementation `0x336e9F0F4c3fEe7C8c803377e4DEA00293f4ae2a` at the pinned block, BEM `0x60e62Efa9405d6873C5deaBD4E6CC91c25363952`. The factory is an unsealed UUPS proxy, so its behaviour can change again. Re-run the fork test on the latest block before mainnet.

## Addresses to re-verify before any funds move

Check each with `cast code` and an identity call against the chain's explorer:

- Factory and BEM above (identity confirmed on the fork via `deployFee`, `bem`, `isCPU`, `decimals`)
- Our own processor and circuit id (created at deploy time)
- Circuit opener `0x536add8f30f03b69f6fbf29d425a816a0dc50106` (community-reported, `FEE()` read as 0.08 OKB, still UNVERIFIED for ERC-6551 behaviour)

## What the deployer wallet needs

About 0.2 BEM (0.1 to create the processor, 0.01 per mint call) and a small amount of OKB (0.0013 tape-out fee plus gas). How to obtain BEM on X Layer is not yet confirmed.

## Key handling

- No key in the repo, in `.env.example`, in scripts, or in a chat. Use an encrypted Foundry keystore: `cast wallet import leash-deployer --interactive`, then `--account leash-deployer`.
- Any key that has been pasted into a chat is burned. Rotate it.
- Every transaction that moves funds prints the amount, checksummed destination and gas cost, then waits for a human to confirm.
- Production ownership goes to a multisig, not the deployer account. Safe availability on X Layer is UNVERIFIED.

## Runbook

- Network: X Layer mainnet, chain id 196. Deployed addresses: [deployments/196.json](deployments/196.json).
- Deploy: `forge script script/Deploy.s.sol --rpc-url https://rpc.xlayer.tech --broadcast --account leash-deployer` (encrypted keystore, see Key handling).
- Source verification on the explorer has not been done.
- Post-deploy exercise: create a vault, deposit a small amount, spend within the caps, attempt an over-cap spend and a new recipient, confirm the deny and escalate verdicts.
