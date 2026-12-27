import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { hasDemoSession } from '../lib/session';
import './globals.css';

export const metadata: Metadata = {
  title: 'AegisPay Dashboard (test mode)',
  description: 'Merchant dashboard, Slice 1 demo.',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const signedIn = await hasDemoSession();
  return (
    <html lang="en">
      <body>
        <div className="test-banner">Test mode — simulated payments, no real money</div>
        <header className="topbar">
          <Link href="/" className="brand">
            AegisPay
          </Link>
          {signedIn && (
            <nav className="nav">
              <Link href="/">Payments</Link>
              <Link href="/api-keys">API keys</Link>
              <form method="post" action="/api/logout">
                <button type="submit" className="link-button">
                  Sign out
                </button>
              </form>
            </nav>
          )}
        </header>
        <main className="shell">{children}</main>
        <footer className="footer">
          Slice 1 demo dashboard. Login is a demo stub for the seeded demo merchant — real
          authentication (Keycloak) is Phase 1. All data is read through the API.
        </footer>
      </body>
    </html>
  );
}
