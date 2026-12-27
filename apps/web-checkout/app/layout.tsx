import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'AegisPay Checkout',
  description: 'Hosted checkout (Slice 1, test mode simulator).',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <main className="shell">{children}</main>
        <footer className="footer">
          AegisPay hosted checkout · Slice 1 demo — payments are simulated, no real money moves.
        </footer>
      </body>
    </html>
  );
}
