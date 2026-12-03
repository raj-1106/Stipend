import { createPublicClient, defineChain, http } from "viem";
import { config, MULTICALL3 } from "./config";

export const xLayer = defineChain({
  id: config.chainId,
  name: "X Layer",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: { default: { http: [config.rpcUrl] } },
  contracts: { multicall3: { address: MULTICALL3 } },
});

export const publicClient = createPublicClient({ chain: xLayer, transport: http(config.rpcUrl) });
