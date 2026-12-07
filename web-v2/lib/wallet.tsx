"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createWalletClient, custom, type Address, type WalletClient } from "viem";
import { xLayer } from "./chain";
import { config } from "./config";

type Provider = {
  request(args: { method: string; params?: unknown }): Promise<unknown>;
  on?(event: string, cb: (...args: unknown[]) => void): void;
  removeListener?(event: string, cb: (...args: unknown[]) => void): void;
};

declare global {
  interface Window {
    ethereum?: Provider;
  }
}

type WalletState = {
  /** Undefined until the browser has been checked, so server and client render the same first paint. */
  hasProvider: boolean | undefined;
  account: Address | undefined;
  wrongChain: boolean;
  error: string | undefined;
  connect: () => Promise<void>;
  switchChain: () => Promise<void>;
  client: () => WalletClient | undefined;
};

const Ctx = createContext<WalletState | null>(null);

export function useWallet(): WalletState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWallet must be used inside WalletProvider");
  return v;
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [hasProvider, setHasProvider] = useState<boolean | undefined>(undefined);
  const [account, setAccount] = useState<Address | undefined>();
  const [chainId, setChainId] = useState<number | undefined>();
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    const eth = window.ethereum;
    // Browser-only API: it must be read after hydration so server and client render the same first paint.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHasProvider(Boolean(eth));
    if (!eth) return;

    // Restore an already-authorised session without prompting.
    eth.request({ method: "eth_accounts" }).then((r) => setAccount((r as Address[])[0]), () => undefined);
    eth.request({ method: "eth_chainId" }).then((r) => setChainId(parseInt(r as string, 16)), () => undefined);

    const onAccounts = (...args: unknown[]) => setAccount((args[0] as Address[])[0]);
    const onChain = (...args: unknown[]) => setChainId(parseInt(args[0] as string, 16));
    eth.on?.("accountsChanged", onAccounts);
    eth.on?.("chainChanged", onChain);
    return () => {
      eth.removeListener?.("accountsChanged", onAccounts);
      eth.removeListener?.("chainChanged", onChain);
    };
  }, []);

  const connect = useCallback(async () => {
    const eth = window.ethereum;
    if (!eth) {
      setError("No wallet found in this browser. Install a wallet extension such as OKX Wallet or MetaMask.");
      return;
    }
    try {
      setError(undefined);
      const accounts = (await eth.request({ method: "eth_requestAccounts" })) as Address[];
      setAccount(accounts[0]);
      setChainId(parseInt((await eth.request({ method: "eth_chainId" })) as string, 16));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect the wallet.");
    }
  }, []);

  const switchChain = useCallback(async () => {
    const eth = window.ethereum;
    if (!eth) return;
    const hex = `0x${config.chainId.toString(16)}`;
    try {
      await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
    } catch (e) {
      if ((e as { code?: number }).code === 4902) {
        await eth.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: hex,
              chainName: "X Layer",
              nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
              rpcUrls: [config.rpcUrl],
            },
          ],
        });
      } else {
        setError(e instanceof Error ? e.message : "Could not switch network.");
      }
    }
  }, []);

  const client = useCallback((): WalletClient | undefined => {
    if (!window.ethereum || !account) return undefined;
    return createWalletClient({ account, chain: xLayer, transport: custom(window.ethereum) });
  }, [account]);

  const value = useMemo<WalletState>(
    () => ({
      hasProvider,
      account,
      wrongChain: chainId !== undefined && chainId !== config.chainId,
      error,
      connect,
      switchChain,
      client,
    }),
    [hasProvider, account, chainId, error, connect, switchChain, client],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
