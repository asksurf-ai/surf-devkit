import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Surf Portfolio · On-Chain Wealth Ledger',
  description: 'Wallet holdings, asset allocation, and net-worth history powered by @surf-ai/sdk.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
