export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge ${status}`}>{status.replaceAll('_', ' ')}</span>;
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}

/** Shown when AEGISPAY_API_KEY is missing, instead of a stack trace. */
export function NotConfiguredNotice() {
  return (
    <div className="notice">
      <strong>Dashboard is not configured yet.</strong> Seed the demo merchant (
      <code>pnpm db:seed</code>), then start this app with the printed test key:{' '}
      <code>AEGISPAY_API_KEY=sk_test_… pnpm --filter @aegis/web-dashboard dev</code>. The key stays
      on the server and is never sent to the browser.
    </div>
  );
}
