import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'PolyView — TradingView-style charts on Polygon.io',
  description:
    'A TradingView-style charting terminal for US stocks, crypto and forex. Built with Next.js, React and TradingView Lightweight Charts, with market data from Polygon.io.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#131722',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="h-full">{children}</body>
    </html>
  );
}
