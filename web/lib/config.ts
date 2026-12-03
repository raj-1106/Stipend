import type { Address } from "viem";

// NEXT_PUBLIC_* values are inlined at build time, so each one must be read as a literal property.
function toAddress(v: string | undefined): Address | undefined {
  return v && /^0x[0-9a-fA-F]{40}$/.test(v) ? (v as Address) : undefined;
}

export const config = {
  chainId: Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 196),
  rpcUrl: process.env.NEXT_PUBLIC_RPC_URL ?? "https://rpc.xlayer.tech",
  factory: toAddress(process.env.NEXT_PUBLIC_LEASH_FACTORY),
  processor: toAddress(process.env.NEXT_PUBLIC_PROCESSOR),
  circuitId: process.env.NEXT_PUBLIC_CIRCUIT_ID ? BigInt(process.env.NEXT_PUBLIC_CIRCUIT_ID) : undefined,
};

/** True when the build knows where the contracts are. */
export const isConfigured = Boolean(config.factory && config.processor && config.circuitId !== undefined);

/** Standard Multicall3, verified on X Layer mainnet. */
export const MULTICALL3: Address = "0xcA11bde05977b3631167028862bE2a173976CA11";

export const WINDOW_SECONDS = 86_400n;
