/**
 * Extracts a readable message from both standard `Error` instances and
 * PostgREST/Supabase plain-object errors (`{ message, code, details, hint }`),
 * which fail `error instanceof Error` checks.
 */
export function extractPddErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  if (error && typeof error === 'object' && 'message' in error) {
    const msg = (error as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim()) {
      return msg.trim();
    }
  }
  return fallback;
}
