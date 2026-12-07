"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { Address } from "viem";
import { EmptyState, Notice, Skeleton } from "@/components/ui";
import { publicClient } from "@/lib/chain";
import { config, isConfigured } from "@/lib/config";
import { explainError } from "@/lib/errors";
import { asAddress, fmtOkb, shortAddr } from "@/lib/format";
import { loadOwnerVaults } from "@/lib/vault";
import { useWallet } from "@/lib/wallet";

type Row = { address: Address; balance?: bigint };

function OpenByAddress() {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [touched, setTouched] = useState(false);
  const addr = asAddress(value.trim());
  const invalid = touched && value.trim() !== "" && !addr;
  return (
    <form
      className="card"
      aria-labelledby="open-h"
      onSubmit={(e) => {
        e.preventDefault();
        setTouched(true);
        if (addr) router.push(`/vault/?a=${addr}`);
      }}
    >
      <h2 id="open-h">Open a vault by address</h2>
      <div className="field">
        <label className="label" htmlFor="open-addr">
          Vault address
        </label>
        <input
          id="open-addr"
          className={`input mono${invalid ? " is-invalid" : ""}`}
          placeholder="0x… vault address"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => setTouched(true)}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={invalid}
          aria-describedby={invalid ? "open-err" : undefined}
        />
        {invalid ? (
          <span id="open-err" className="error">
            Enter a valid address.
          </span>
        ) : null}
      </div>
      <button type="submit" className="btn btn-primary" disabled={!addr}>
        Open vault
      </button>
    </form>
  );
}

export default function VaultsPage() {
  const { account, hasProvider, connect } = useWallet();
  // Results are keyed by account+attempt so a new account or Retry shows loading without a sync setState.
  const [res, setRes] = useState<{ key: string; rows?: Row[]; error?: string }>();
  const [attempt, setAttempt] = useState(0);
  const key = `${account ?? ""}:${attempt}`;

  useEffect(() => {
    if (!account || !config.factory) return;
    let live = true;
    loadOwnerVaults(config.factory, account).then(
      async (list) => {
        if (!live) return;
        setRes({ key, rows: list.map((address) => ({ address })) });
        const balances = await Promise.all(
          list.map((address) => publicClient.getBalance({ address }).then((b) => b, () => undefined)),
        );
        if (live) setRes({ key, rows: list.map((address, i) => ({ address, balance: balances[i] })) });
      },
      (e) => {
        if (live) setRes({ key, error: explainError(e) });
      },
    );
    return () => {
      live = false;
    };
  }, [account, key]);

  const current = res?.key === key ? res : undefined;
  const rows = current?.rows;
  const error = current?.error;
  const loading = !current;

  let body;
  if (!isConfigured) {
    body = <Notice kind="err">This app is not configured with a factory address, so vaults cannot be listed.</Notice>;
  } else if (!account) {
    body = (
      <EmptyState
        title="Connect your wallet"
        action={
          hasProvider === false ? (
            <button type="button" className="btn btn-secondary" disabled>
              No wallet found
            </button>
          ) : (
            <button type="button" className="btn btn-primary" disabled={hasProvider === undefined} onClick={() => void connect()}>
              Connect wallet
            </button>
          )
        }
      >
        Connect to see vaults you own, or open one by address.
      </EmptyState>
    );
  } else if (error) {
    body = (
      <Notice
        kind="err"
        title="Could not load your vaults"
        action={
          <button type="button" className="btn btn-secondary" onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </button>
        }
      >
        {error}
      </Notice>
    );
  } else if (loading || rows === undefined) {
    body = (
      <div className="stack" style={{ gap: 12 }} aria-busy="true">
        <span className="sr-only">Loading…</span>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} kind="block" h={56} />
        ))}
      </div>
    );
  } else if (rows.length === 0) {
    body = (
      <EmptyState
        title="No vaults yet"
        action={
          <Link href="/create/" className="btn btn-primary">
            Create a vault
          </Link>
        }
      >
        Create a vault to give an agent a budget.
      </EmptyState>
    );
  } else {
    body = (
      <ul className="divider-list" style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {rows.map((r) => (
          <li key={r.address}>
            <Link
              href={`/vault/?a=${r.address}`}
              className="row-between"
              style={{ minHeight: 56, padding: "8px 4px", color: "var(--text)", textDecoration: "none" }}
              aria-label={`Open vault ${r.address}`}
            >
              <span className="mono" title={r.address}>
                {shortAddr(r.address)}
              </span>
              <span className="row" style={{ gap: 8 }}>
                <span className="num">{r.balance !== undefined ? `${fmtOkb(r.balance)} OKB` : "…"}</span>
                <span aria-hidden="true" className="muted">
                  ›
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="page">
      <div className="row-between">
        <div className="stack" style={{ gap: 8 }}>
          <h1>Vaults</h1>
          <p className="muted" style={{ margin: 0 }}>
            Vaults you own on X Layer.
          </p>
        </div>
        <Link href="/create/" className="btn btn-primary">
          Create a vault
        </Link>
      </div>
      <div className="cols">
        <section className="card col-main" aria-labelledby="mine-h">
          <h2 id="mine-h">Your vaults</h2>
          {body}
        </section>
        <aside className="col-side">
          <OpenByAddress />
        </aside>
      </div>
    </div>
  );
}
