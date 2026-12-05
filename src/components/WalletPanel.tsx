'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { address, type Address } from '@solana/kit';
import { getAddMemoInstruction } from '@solana-program/memo';
import { TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';
import {
  useConnect,
  useConnectedWallet,
  useDisconnect,
  useWallets,
  WalletReadyGate,
} from '@solana/kit-plugin-wallet/react';
import { useClient, useSendTransaction } from '@solana/react';
import type { AppClient } from './providers';

export interface Holding {
  mint: string;
  uiAmount: number;
  decimals: number;
}

interface WalletPanelProps {
  /** Called with the wallet's SPL holdings (devnet/mainnet per RPC). */
  onHoldings?: (holdings: Holding[]) => void;
  /** JSON-serialisable plan summary to record on-chain (memo). Null = button hidden. */
  planToRecord?: Record<string, unknown> | null;
}

function WalletInner({ onHoldings, planToRecord }: WalletPanelProps) {
  const client = useClient<AppClient>();
  const wallets = useWallets(client);
  const connected = useConnectedWallet(client);
  const { dispatch: connect } = useConnect(client);
  const { dispatch: disconnect } = useDisconnect(client);
  const { dispatch: send, isRunning, error, data } = useSendTransaction(client);
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [holdingsError, setHoldingsError] = useState<string | null>(null);

  const walletAddress: Address | null = connected?.account.address
    ? address(connected.account.address)
    : null;
  const canSendV1 = connected?.supportedTransactionVersions.has(1) ?? false;
  const signature = data?.context.signature;

  // Read the wallet's SPL token accounts (read-only, devnet RPC by default).
  useEffect(() => {
    if (!walletAddress) {
      setHoldings([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await client.rpc
          .getTokenAccountsByOwner(walletAddress, { programId: TOKEN_PROGRAM_ADDRESS }, { encoding: 'jsonParsed' })
          .send();
        const list: Holding[] = res.value
          .map((a) => {
            const info = (a.account.data as unknown as { parsed?: { info?: { mint?: string; tokenAmount?: { uiAmount?: number; decimals?: number } } } }).parsed?.info;
            if (!info?.mint) return null;
            return {
              mint: info.mint,
              uiAmount: info.tokenAmount?.uiAmount ?? 0,
              decimals: info.tokenAmount?.decimals ?? 0,
            };
          })
          .filter((h): h is Holding => h !== null && h.uiAmount > 0)
          .sort((a, b) => b.uiAmount - a.uiAmount)
          .slice(0, 10);
        if (!cancelled) {
          setHoldings(list);
          setHoldingsError(null);
          onHoldings?.(list);
        }
      } catch (e) {
        if (!cancelled) setHoldingsError(e instanceof Error ? e.message : 'Failed to read holdings');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, walletAddress, onHoldings]);

  const recordPlan = useCallback(() => {
    if (!planToRecord || !walletAddress) return;
    const memo = `RangeCheck plan ${JSON.stringify(planToRecord)}`;
    if (memo.length > 566) return; // memo size limit
    send([getAddMemoInstruction({ memo })]);
  }, [planToRecord, walletAddress, send]);

  const planJson = useMemo(
    () => (planToRecord ? JSON.stringify(planToRecord) : ''),
    [planToRecord],
  );

  if (!connected) {
    return (
      <div className="card">
        <h3>Solana wallet</h3>
        <p className="muted">
          Connect a wallet to prefill the planner with your holdings and to record a plan
          on-chain (devnet memo, $0). No funds are ever moved.
        </p>
        {wallets.length === 0 && <p className="muted">No Wallet Standard wallet detected in this browser.</p>}
        {wallets.map((w) => (
          <button key={w.name} className="btn" onClick={() => connect(w)}>
            Connect {w.name}
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className="card">
      <h3>Solana wallet — connected</h3>
      <p className="mono">{connected.account.address}</p>
      <p className="muted">
        Chain: devnet · {holdings.length > 0
          ? `${holdings.length} token account(s) found`
          : 'no SPL token balances on this network'}
        {holdingsError ? ` · holdings read failed: ${holdingsError}` : ''}
      </p>
      {holdings.length > 0 && (
        <ul className="holdings">
          {holdings.map((h) => (
            <li key={h.mint}>
              <span className="mono">{h.mint.slice(0, 8)}…{h.mint.slice(-4)}</span>
              <span>{h.uiAmount.toLocaleString()}</span>
            </li>
          ))}
        </ul>
      )}
      {planToRecord && (
        <div className="record">
          <button
            className="btn"
            disabled={isRunning || !canSendV1 || planJson.length > 566}
            onClick={recordPlan}
          >
            {isRunning ? 'Sending…' : 'Record this plan on-chain (devnet, $0)'}
          </button>
          {!canSendV1 && (
            <p className="warn">Your wallet does not support transaction v1 yet — update it to record a plan.</p>
          )}
          {planJson.length > 566 && <p className="warn">Plan summary is too long for a memo — shorten it first.</p>}
          {error != null && <p className="error">Send failed: {error instanceof Error ? error.message : String(error)}</p>}
          {signature && (
            <p>
              Recorded:{' '}
              <a
                href={`https://explorer.solana.com/tx/${signature}?cluster=devnet`}
                target="_blank"
                rel="noreferrer"
              >
                {signature.slice(0, 12)}… (Solana Explorer, devnet)
              </a>
            </p>
          )}
          <p className="muted">
            This signs a memo transaction on devnet only. It stores the plan summary, moves no
            funds, and costs devnet SOL from the faucet — never mainnet.
          </p>
        </div>
      )}
      <button className="btn btn-ghost" onClick={() => disconnect()}>
        Disconnect
      </button>
    </div>
  );
}

export function WalletPanel(props: WalletPanelProps) {
  const client = useClient<AppClient>();
  return (
    <WalletReadyGate client={client} fallback={<div className="card"><p className="muted">Loading wallets…</p></div>}>
      <WalletInner {...props} />
    </WalletReadyGate>
  );
}
