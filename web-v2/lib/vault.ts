import { hexToString, type Address } from "viem";
import { leashFactoryAbi, leashVaultAbi } from "./abi";
import { publicClient } from "./chain";
import { verdictOf, type Verdict } from "./policy";

export const KIND = { Loosen: 0, Withdraw: 1, SetPolicy: 2, AddRecipient: 3, Unpause: 4 } as const;

export type HeldSpend = { id: bigint; to: Address; amount: bigint; created: number; memo: string; bits: number };
export type ActivityRow = { to: Address; time: number; verdict: Verdict; bits: number; amount: bigint };
export type RecipientRow = { address: Address; allowed: boolean; seen: boolean };
export type PendingChange = { kind: number; readyAt: number; a: bigint; b: bigint; c: bigint; addr: Address };

export type VaultState = {
  address: Address;
  owner: Address;
  agent: Address;
  period: number;
  timelock: number;
  floor: bigint;
  perTxCap: bigint;
  periodCap: bigint;
  largeThreshold: bigint;
  paused: boolean;
  circuits: Address;
  circuitId: bigint;
  balance: bigint;
  windowSpent: bigint;
  pending: PendingChange | undefined;
  held: HeldSpend[];
  activity: ActivityRow[];
  recipients: RecipientRow[];
  /** Chain time at fetch, so countdowns match what the contract will see. */
  chainTime: number;
  fetchedAtMs: number;
};

const MAX_HELD_SCAN = 500n;

export async function loadVault(address: Address): Promise<VaultState> {
  const v = { address, abi: leashVaultAbi } as const;

  const [
    [owner, agent, period, timelock, floor, perTxCap, periodCap, largeThreshold, paused, circuits, circuitId, windowSpent, nextHeldId, pending, recipients, activity],
    balance,
    block,
  ] = await Promise.all([
    publicClient.multicall({
      allowFailure: false,
      contracts: [
        { ...v, functionName: "owner" },
        { ...v, functionName: "agent" },
        { ...v, functionName: "period" },
        { ...v, functionName: "timelock" },
        { ...v, functionName: "floor" },
        { ...v, functionName: "perTxCap" },
        { ...v, functionName: "periodCap" },
        { ...v, functionName: "largeThreshold" },
        { ...v, functionName: "paused" },
        { ...v, functionName: "circuits" },
        { ...v, functionName: "circuitId" },
        { ...v, functionName: "windowSpent" },
        { ...v, functionName: "nextHeldId" },
        { ...v, functionName: "pending" },
        { ...v, functionName: "recipients" },
        { ...v, functionName: "recentActivity", args: [32n] },
      ],
    }),
    publicClient.getBalance({ address }),
    publicClient.getBlock(),
  ]);

  const firstHeld = nextHeldId > MAX_HELD_SCAN ? nextHeldId - MAX_HELD_SCAN : 0n;
  const heldIds: bigint[] = [];
  for (let i = firstHeld; i < nextHeldId; i++) heldIds.push(i);

  const heldRaw = heldIds.length
    ? await publicClient.multicall({
        allowFailure: false,
        contracts: heldIds.map((id) => ({ ...v, functionName: "held", args: [id] }) as const),
      })
    : [];
  const open = heldIds
    .map((id, i) => ({ id, row: heldRaw[i] }))
    .filter((x) => x.row[0] !== "0x0000000000000000000000000000000000000000");

  const [previews, flags] = await Promise.all([
    open.length
      ? publicClient.multicall({
          allowFailure: false,
          contracts: open.map((x) => ({ ...v, functionName: "preview", args: [x.row[0], x.row[1], false] }) as const),
        })
      : Promise.resolve([]),
    recipients.length
      ? publicClient.multicall({
          allowFailure: false,
          contracts: recipients.flatMap((r) => [
            { ...v, functionName: "allowed", args: [r] } as const,
            { ...v, functionName: "seen", args: [r] } as const,
          ]),
        })
      : Promise.resolve([]),
  ]);

  const held: HeldSpend[] = open.map((x, i) => ({
    id: x.id,
    to: x.row[0],
    amount: x.row[1],
    created: Number(x.row[2]),
    memo: safeMemo(x.row[3]),
    bits: Number((previews[i] as readonly [number, number])[1]),
  }));

  return {
    address,
    owner,
    agent,
    period: Number(period),
    timelock: Number(timelock),
    floor,
    perTxCap,
    periodCap,
    largeThreshold,
    paused,
    circuits,
    circuitId,
    balance,
    windowSpent,
    pending: pending[0]
      ? { kind: Number(pending[1]), readyAt: Number(pending[2]), a: pending[3], b: pending[4], c: pending[5], addr: pending[6] }
      : undefined,
    held,
    activity: activity.map((a) => ({
      to: a.to,
      time: Number(a.time),
      verdict: verdictOf(a.verdict === 1 ? 1 : a.verdict === 2 ? 2 : 0),
      bits: Number(a.bits),
      amount: a.amount,
    })),
    recipients: recipients.map((r, i) => ({
      address: r,
      allowed: flags[2 * i] as boolean,
      seen: flags[2 * i + 1] as boolean,
    })),
    chainTime: Number(block.timestamp),
    fetchedAtMs: Date.now(),
  };
}

export async function loadOwnerVaults(factory: Address, owner: Address): Promise<Address[]> {
  const list = await publicClient.readContract({
    address: factory,
    abi: leashFactoryAbi,
    functionName: "vaultsOf",
    args: [owner],
  });
  return [...list];
}

function safeMemo(hex: `0x${string}`): string {
  try {
    return hexToString(hex);
  } catch {
    return hex;
  }
}
