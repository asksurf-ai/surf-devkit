import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { ThemeScript } from '@/components/shell/theme-script';
import { fontVariables } from '@/fonts';
import '@/styles/tokens.css';
import '@/styles/ui.css';
import './globals.css';

export const metadata: Metadata = {
  title: 'Surf Social · sentiment, trending projects, KOLs',
  description: 'Bitcoin Fear & Greed, trending project heat and KOL rankings powered by @surf-ai/sdk.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // ThemeScript sets data-theme before React loads, hence suppressHydrationWarning.
    <html lang="en" className={fontVariables} suppressHydrationWarning>
      <head>
        <ThemeScript />
      </head>
      <body>{children}</body>
    </html>
  );
}
