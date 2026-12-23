export const MIGRATION_ID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const MIGRATION_STEPS = [
  'Verify your account',
  'Check your email',
  'Transfer account',
  'Finalize transfer',
];

// sessionStorage keys
// The migration ID whose confirmation email was already sent, so a reload or a
// repeat navigation to /migrate does not send another one.
export const MIGRATION_EMAIL_SENT_KEY = 'migrationEmailSent';
// Set before the BCSC sign-in that finishes the transfer; read on sign-in to show the success toast.
export const MIGRATION_FINALIZING_KEY = 'migrationFinalizing';
// The migration ID of a confirmed transfer whose owner signed in with Email and password. The confirm page
// reads it to show Step 4 (finish with BCSC) without the emailed link, and after a reload.
export const MIGRATION_CONFIRMED_KEY = 'migrationConfirmed';

export function isMigrationId(value: unknown): value is string {
  return typeof value === 'string' && MIGRATION_ID_REGEX.test(value);
}

// The postAuthentication trigger sets these attributes on the BC Parks user that owns a pending migration.
export function pendingMigrationId(user: Record<string, unknown> | null | undefined): string | null {
  const migrateId = user?.['custom:migrationId'];
  return user?.['custom:migrationPending'] === 'true' && isMigrationId(migrateId) ? migrateId : null;
}

// After "Start transfer" the API marks the BC Parks user 'confirmed' until the hold expires.
// The user must finish the transfer with a BCSC sign-in.
export function confirmedMigrationId(user: Record<string, unknown> | null | undefined): string | null {
  const migrateId = user?.['custom:migrationId'];
  return user?.['custom:migrationPending'] === 'confirmed' && isMigrationId(migrateId) ? migrateId : null;
}

export function readApiError(error: unknown, fallback: string): string {
  const response = (error as { error?: Record<string, unknown> })?.error;
  for (const key of ['msg', 'message', 'error', 'Message']) {
    const message = response?.[key];
    if (typeof message === 'string') return message;
  }
  return fallback;
}
