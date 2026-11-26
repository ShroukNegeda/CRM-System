export const DEFAULT_SUPER_ADMIN_PASSWORD = 'ChangeMe123!';

/** Production must never start or seed using an omitted/default admin password. */
export function assertSuperAdminPassword(nodeEnv: string, password: string | undefined): asserts password is string {
  if (nodeEnv === 'production' && (!password || password === DEFAULT_SUPER_ADMIN_PASSWORD)) {
    throw new Error('Production requires a non-default SUPER_ADMIN_PASSWORD');
  }
}
