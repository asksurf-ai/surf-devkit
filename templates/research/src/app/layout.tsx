import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Surf Research · Project Intelligence Dossier',
  description: 'Project fundamentals and sourced Surf AI research briefs powered by @surf-ai/sdk.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
