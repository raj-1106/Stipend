"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { config, isConfigured } from "@/lib/config";
import { shortAddr } from "@/lib/format";
import { useWallet } from "@/lib/wallet";

function Mark() {
  return (
    <svg width="28" height="28" viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="16" fill="#0E1512" />
      <circle cx="32" cy="32" r="18" fill="none" stroke="#2B3A33" strokeWidth="6" />
      <circle
        cx="32"
        cy="32"
        r="18"
        fill="none"
        stroke="#6FD3A0"
        strokeWidth="6"
        strokeLinecap="round"
        strokeDasharray="84.8 113.1"
        transform="rotate(-90 32 32)"
      />
      <circle cx="32" cy="32" r="6.5" fill="#FFFFFF" />
    </svg>
  );
}

function NavLink({ href, active, children }: { href: string; active: boolean; children: ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      style={{
        padding: "8px 12px",
        borderRadius: 8,
        textDecoration: "none",
        fontSize: 14,
        fontWeight: active ? 600 : 500,
        color: active ? "#0E1512" : "#4A554F",
        background: active ? "#EEF0EE" : "transparent",
      }}
    >
      {children}
    </Link>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname() ?? "/";
  const { account, hasProvider, wrongChain, connect, switchChain, error } = useWallet();

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <header
        style={{
          display: "flex",
          alignItems: "center",
          gap: 16,
          flexWrap: "wrap",
          padding: "14px 40px",
          background: "#fff",
          borderBottom: "1px solid var(--line)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexGrow: 1, flexWrap: "wrap" }}>
          <Link href="/" aria-label="Stipend home" style={{ display: "flex", alignItems: "center", gap: 10, textDecoration: "none", color: "inherit" }}>
            <Mark />
            <span style={{ fontWeight: 700, fontSize: 18, letterSpacing: "-0.01em" }}>Stipend</span>
          </Link>
          <nav aria-label="Main" style={{ display: "flex", gap: 4, marginLeft: 20 }}>
            <NavLink href="/" active={path === "/"}>
              Home
            </NavLink>
            <NavLink href="/create/" active={path.startsWith("/create") || path.startsWith("/vault")}>
              Vaults
            </NavLink>
            <NavLink href="/policy/" active={path.startsWith("/policy")}>
              Policy
            </NavLink>
          </nav>
        </div>
        <span className="chip chip-neutral" style={{ fontSize: 13, fontWeight: 500, padding: "6px 12px" }}>
          X Layer · chain {config.chainId}
        </span>
        {wrongChain ? (
          <button className="btn btn-danger" onClick={() => void switchChain()}>
            Switch to X Layer
          </button>
        ) : account ? (
          <span className="mono" style={{ border: "1px solid var(--line-strong)", borderRadius: 10, padding: "12px 14px" }}>
            {shortAddr(account)}
          </span>
        ) : (
          <button className="btn" onClick={() => void connect()} disabled={hasProvider === false}>
            {hasProvider === false ? "No wallet found" : "Connect wallet"}
          </button>
        )}
      </header>

      {error ? (
        <div className="toast toast-err" role="alert" style={{ margin: "12px 40px 0" }}>
          {error}
        </div>
      ) : null}
      {!isConfigured ? (
        <div className="toast toast-err" role="alert" style={{ margin: "12px 40px 0" }}>
          This build has no contract addresses. Set NEXT_PUBLIC_LEASH_FACTORY, NEXT_PUBLIC_PROCESSOR and
          NEXT_PUBLIC_CIRCUIT_ID, then rebuild.
        </div>
      ) : null}

      <main style={{ flexGrow: 1 }}>{children}</main>
    </div>
  );
}
