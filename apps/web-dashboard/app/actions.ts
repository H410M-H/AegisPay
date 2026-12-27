'use server';

import { parseMajorToMinor } from '@aegis/money';
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  ApiError,
  createApiKey,
  createPayment,
  getPayment,
  revokeApiKey,
  simulatePayment,
} from '../lib/api';
import { requireDemoSession } from '../lib/session';

/**
 * Dashboard server actions. Every action re-checks the demo session and
 * goes through the API (lib/api.ts) -- the browser never sees the
 * merchant API key.
 */

export async function createPaymentAction(formData: FormData): Promise<void> {
  await requireDemoSession();
  const amountInput = String(formData.get('amount') ?? '');
  const orderReference = String(formData.get('order_reference') ?? '').trim();
  // Slice 1 is PKR-only (plan assumptions).
  const amountMinor = parseMajorToMinor(amountInput, 'PKR');
  if (amountMinor === null) {
    redirect('/?error=' + encodeURIComponent('Enter a valid PKR amount, e.g. 5450.00.'));
  }
  let paymentId: string;
  try {
    const payment = await createPayment({
      amountMinor,
      currency: 'PKR',
      ...(orderReference ? { orderReference } : {}),
      idempotencyKey: `dashboard-${randomUUID()}`,
    });
    paymentId = payment.id;
  } catch (err) {
    const message = err instanceof ApiError ? err.message : 'Could not create the payment.';
    redirect('/?error=' + encodeURIComponent(message));
  }
  revalidatePath('/');
  redirect(`/payments/${paymentId}`);
}

export async function simulatePaymentAction(paymentId: string): Promise<void> {
  await requireDemoSession();
  try {
    const intent = await getPayment(paymentId);
    await simulatePayment(intent);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Simulation failed. Is the simulator running?';
    redirect(`/payments/${paymentId}?error=` + encodeURIComponent(message));
  }
  revalidatePath('/');
  revalidatePath(`/payments/${paymentId}`);
  redirect(`/payments/${paymentId}?simulated=1`);
}

export interface CreateApiKeyState {
  secret?: string;
  prefix?: string;
  error?: string;
}

export async function createApiKeyAction(
  _previous: CreateApiKeyState | null,
  formData: FormData,
): Promise<CreateApiKeyState> {
  await requireDemoSession();
  const label = String(formData.get('label') ?? '').trim();
  const scopes = formData.getAll('scopes').map(String).filter(Boolean);
  if (scopes.length === 0) return { error: 'Choose at least one scope.' };
  try {
    const created = await createApiKey({
      ...(label ? { label } : {}),
      scopes,
    });
    revalidatePath('/api-keys');
    // The secret exists only in this response; the form shows it once.
    return { secret: created.secret, prefix: created.prefix };
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : 'Could not create the API key.' };
  }
}

export async function revokeApiKeyAction(keyId: string): Promise<void> {
  await requireDemoSession();
  await revokeApiKey(keyId);
  revalidatePath('/api-keys');
}
