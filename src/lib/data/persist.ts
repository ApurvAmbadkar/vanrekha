/**
 * Persistence failure handling.
 *
 * The mock store never throws, so demo mode is untouched. When the
 * Supabase backend is unreachable its repository calls throw — every
 * persistence path in the server actions goes through `withPersistence`,
 * which converts those failures into one honest, user-facing message.
 * The app never claims data was saved unless the store actually
 * acknowledged the write.
 */
export const DB_UNAVAILABLE_MESSAGE =
  "Database unavailable — results cannot currently be persisted.";

/**
 * Run a store mutation; on ANY store-layer failure surface the honest
 * unavailable message. Mock-mode calls resolve normally.
 */
export async function withPersistence<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof Error && err.message === DB_UNAVAILABLE_MESSAGE) {
      throw err;
    }
    throw new Error(DB_UNAVAILABLE_MESSAGE);
  }
}
