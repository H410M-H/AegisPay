/** PostgreSQL SQLSTATE codes we react to explicitly. */
export const PgCode = {
  serializationFailure: '40001',
  deadlockDetected: '40P01',
  uniqueViolation: '23505',
  checkViolation: '23514',
  raiseException: 'P0001',
  insufficientPrivilege: '42501',
} as const;

export function pgCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = (err as { code: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

export function isRetryableTxError(err: unknown): boolean {
  const code = pgCode(err);
  return code === PgCode.serializationFailure || code === PgCode.deadlockDetected;
}
