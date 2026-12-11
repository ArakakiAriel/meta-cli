/** Graph API timestamps look like "2026-12-10T10:00:00+0000"; make the offset ISO 8601. */
export function parseGraphTime(value: string | undefined | null): Date | null {
  if (!value) return null;
  const date = new Date(value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(date.getTime()) ? null : date;
}

export function epochToIso(seconds: number | null): string | null {
  return seconds === null ? null : new Date(seconds * 1000).toISOString();
}
