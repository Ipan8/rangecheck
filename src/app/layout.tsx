import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { Providers } from "@/components/providers";

// NOTE: next/font/google is intentionally NOT used — the VM's egress proxy
// cannot reach fonts.gstatic.com at build time, and the app must build offline.
export const metadata: Metadata = {
  title: "RangeCheck — LP Position Planner for Solana",
  description:
    "Backtest a Solana liquidity position before you provide it: fee income vs impermanent loss over real CoinGecko OHLCV, with the risk in front.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
