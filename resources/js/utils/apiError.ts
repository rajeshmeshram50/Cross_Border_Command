/** The message to show for a failed API call: Laravel's first field error, else its message, else the fallback. */
export function apiError(e: unknown, fallback: string): string {
  const d = (e as { response?: { data?: { message?: string; errors?: Record<string, string[]> } } })?.response?.data;
  const first = d?.errors ? Object.values(d.errors)[0]?.[0] : undefined;
  return first || d?.message || fallback;
}
