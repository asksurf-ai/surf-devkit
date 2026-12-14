import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Surf Social · Narratives, KOLs & Sentiment',
  description: 'Trending project heat, smart-money KOL rankings, and market sentiment powered by @surf-ai/sdk.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
