'use client';

import { useActionState } from 'react';
import { createApiKeyAction, type CreateApiKeyState } from '../app/actions';

const SCOPES = [
  'payments:read',
  'payments:write',
  'ledger:read',
  'webhooks:read',
  'webhooks:write',
  'api_keys:read',
  'api_keys:write',
] as const;

const DEFAULT_SCOPES = new Set(['payments:read', 'ledger:read', 'webhooks:read']);

/**
 * Create-key form. The secret is returned by the server action exactly
 * once and shown here; it is never stored in the browser or re-displayed.
 */
export function CreateKeyForm() {
  const [state, formAction, pending] = useActionState<CreateApiKeyState | null, FormData>(
    createApiKeyAction,
    null,
  );

  return (
    <>
      {state?.secret && (
        <div className="secret-box" role="status">
          <strong>New API key created — copy it now, it will not be shown again.</strong>
          <p className="mono">{state.secret}</p>
        </div>
      )}
      {state?.error && <div className="notice error-notice">{state.error}</div>}
      <form action={formAction}>
        <label className="field">
          Label
          <input type="text" name="label" placeholder="e.g. Storefront server" />
        </label>
        <div className="scope-grid">
          {SCOPES.map((scope) => (
            <label key={scope}>
              <input
                type="checkbox"
                name="scopes"
                value={scope}
                defaultChecked={DEFAULT_SCOPES.has(scope)}
              />
              <span className="mono">{scope}</span>
            </label>
          ))}
          <label>
            <input type="checkbox" name="scopes" value="*" />
            <span className="mono">* (full access)</span>
          </label>
        </div>
        <button type="submit" className="primary" disabled={pending}>
          {pending ? 'Creating…' : 'Create API key'}
        </button>
      </form>
    </>
  );
}
