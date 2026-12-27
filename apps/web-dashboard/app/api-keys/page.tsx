import { revokeApiKeyAction } from '../actions';
import { CreateKeyForm } from '../../components/create-key-form';
import { DashboardNotConfiguredError, listApiKeys } from '../../lib/api';
import { requireDemoSession } from '../../lib/session';
import { NotConfiguredNotice, formatDateTime } from '../../components/ui';

export const dynamic = 'force-dynamic';

/**
 * API keys (step 6): list, create (secret shown once), revoke. Revocation
 * takes effect on the key's very next API request.
 */
export default async function ApiKeysPage() {
  await requireDemoSession();

  let keys;
  try {
    keys = await listApiKeys();
  } catch (err) {
    if (err instanceof DashboardNotConfiguredError) return <NotConfiguredNotice />;
    throw err;
  }

  return (
    <>
      <h1>API keys</h1>
      <p className="muted">
        Test-mode keys for this merchant. Secrets are shown once at creation and stored only as a
        peppered hash by the API.
      </p>

      <section className="card">
        <h2>Create a key</h2>
        <CreateKeyForm />
      </section>

      <section className="card">
        <h2>Existing keys</h2>
        {keys.length === 0 ? (
          <p className="muted">No API keys yet.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Key</th>
                <th>Label</th>
                <th>Scopes</th>
                <th>Created</th>
                <th>Last used</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {keys.map((key) => (
                <tr key={key.id}>
                  <td className="mono">{key.prefix}…</td>
                  <td>{key.label ?? '—'}</td>
                  <td className="mono">{key.scopes.join(', ')}</td>
                  <td>{formatDateTime(key.created_at)}</td>
                  <td>{formatDateTime(key.last_used_at)}</td>
                  <td>
                    {key.revoked_at ? (
                      <span className="badge failed">revoked</span>
                    ) : (
                      <span className="badge succeeded">active</span>
                    )}
                  </td>
                  <td>
                    {!key.revoked_at && (
                      <form action={revokeApiKeyAction.bind(null, key.id)}>
                        <button type="submit" className="danger">
                          Revoke
                        </button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
