"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { config, isConfigured } from "@/lib/config";
import { shortAddr } from "@/lib/format";
import { useWallet } from "@/lib/wallet";
import { Notice, Skeleton } from "@/components/ui";

const SVG = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

const NAV_ICON = {
  vaults: <path d="M4 7a2 2 0 012-2h12a2 2 0 012 2v10a2 2 0 01-2 2H6a2 2 0 01-2-2zM4 10h16M15 14h2" />,
  create: <path d="M12 5v14M5 12h14" />,
  policy: <path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6zM9 12l2 2 4-4" />,
};

function NavLink({ href, icon, active, children }: { href: string; icon: keyof typeof NAV_ICON; active: boolean; children: ReactNode }) {
  return (
    <Link href={href} aria-current={active ? "page" : undefined}>
      <svg {...SVG}>{NAV_ICON[icon]}</svg>
      {children}
    </Link>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname() ?? "/";
  const { account, hasProvider, wrongChain, connect, switchChain, error } = useWallet();

  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/" className="brand" aria-label="Stipend home">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-mark.svg" alt="" width={28} height={28} />
            <span>Stipend</span>
          </Link>
          <nav className="mainnav" aria-label="Main">
            <NavLink href="/vaults/" icon="vaults" active={path.startsWith("/vault")}>
              Vaults
            </NavLink>
            <NavLink href="/create/" icon="create" active={path.startsWith("/create")}>
              Create
            </NavLink>
            <NavLink href="/policy/" icon="policy" active={path.startsWith("/policy")}>
              Policy
            </NavLink>
          </nav>
          <div className="topbar-end">
            <span className="pill pill-neutral net-chip" title={`Chain ${config.chainId}`}>
              <span className={`net-dot${wrongChain ? " is-warn" : ""}`} aria-hidden="true" />
              <span className="net-chip-text">X Layer{wrongChain ? " (wallet on another network)" : ""}</span>
            </span>
            {hasProvider === undefined ? (
              <Skeleton kind="block" w={120} h={40} />
            ) : hasProvider === false ? (
              <button className="btn btn-secondary" disabled>
                No wallet found
              </button>
            ) : wrongChain ? (
              <button className="btn btn-danger" onClick={() => void switchChain()}>
                Switch to X Layer
              </button>
            ) : account ? (
              <span className="addr" style={{ paddingRight: 10 }} title={account}>
                <span aria-hidden="true">{shortAddr(account)}</span>
                <span className="sr-only">Connected wallet {account}</span>
              </span>
            ) : (
              <button className="btn btn-primary" onClick={() => void connect()}>
                Connect wallet
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="banners">
        {error ? <Notice kind="err">{error}</Notice> : null}
        {!isConfigured ? (
          <Notice kind="err">
            This build has no contract addresses. Set NEXT_PUBLIC_LEASH_FACTORY, NEXT_PUBLIC_PROCESSOR and
            NEXT_PUBLIC_CIRCUIT_ID, then rebuild.
          </Notice>
        ) : null}
        {hasProvider === false ? (
          <Notice kind="warn">
            No wallet found in this browser. Install a wallet extension such as OKX Wallet or MetaMask.
          </Notice>
        ) : null}
        {wrongChain ? (
          <Notice
            kind="warn"
            action={
              <button className="btn btn-secondary" onClick={() => void switchChain()}>
                Switch to X Layer
              </button>
            }
          >
            Your wallet is on another network. Switch to X Layer (chain {config.chainId}) to continue.
          </Notice>
        ) : null}
      </div>

      <main id="main">{children}</main>

      <footer className="footer">
        <div className="footer-inner">
          <p>
            Honest limits: TapeOut contracts are third-party, upgradeable and unaudited. Stipend has not had an
            external audit.
          </p>
          <p className="footer-links">
            <span>Stipend never holds your keys or custody of your funds.</span>
            <Link href="/policy/">Policy</Link>
            {config.factory ? (
              <a href={`https://www.oklink.com/x-layer/address/${config.factory}`} target="_blank" rel="noopener noreferrer">
                Explorer
              </a>
            ) : null}
            <span>X Layer · chain {config.chainId}</span>
          </p>
        </div>
      </footer>
    </div>
  );
}
