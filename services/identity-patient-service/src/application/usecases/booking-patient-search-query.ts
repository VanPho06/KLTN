// Search input policy; never interpret user input as a Mongo operator or regex.
export function normalizePatientName(value: string): string {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase().trim().replace(/\s+/g, ' ');
}
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
export function parseBookingPatientSearch(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length !== 1 || !('q' in raw) || typeof raw.q !== 'string') return null;
  const q = raw.q.trim();
  if (q.length < 2 || q.length > 100 || /[\p{Cc}]/u.test(q)) return null;
  const normalized = normalizePatientName(q);
  if (normalized.length < 2 || !/[\p{L}\p{N}]/u.test(normalized)) return null;
  const compact = q.replace(/[\s().-]/g, '');
  const phones = new Set<string>();
  if (/^\+?\d{9,15}$/.test(compact)) {
    phones.add(compact);
    if (/^0\d{9}$/.test(compact)) { phones.add('+84'+compact.slice(1)); phones.add('84'+compact.slice(1)); }
    if (/^\+?84\d{9}$/.test(compact)) { const tail=compact.replace(/^\+?84/,''); phones.add('0'+tail); phones.add('+84'+tail); phones.add('84'+tail); }
  }
  return { q, normalized, namePattern: escapeRegex(normalized), code: q.toUpperCase(),
    codePattern: escapeRegex(q), id: /^[a-f0-9]{24}$/i.test(q) ? q.toLowerCase() : null,
    idPattern: /^[a-f0-9]{2,24}$/i.test(q) ? q.toLowerCase() : null,
    phonePattern: /^\+?\d{2,15}$/.test(compact) ? escapeRegex(compact) : null,
    phoneFragment: /^\+?\d{2,15}$/.test(compact) ? compact : null, phones: [...phones] };

}
export type BookingPatientSearchQuery = NonNullable<ReturnType<typeof parseBookingPatientSearch>>;

// Expose only digits already supplied in the search, plus the conventional last four.
export function bookingPhoneHint(phone: string, query: BookingPatientSearchQuery): string | null {
  const digits = phone.replace(/[^0-9+]/g, '');
  if (digits.replace(/\D/g, '').length < 4) return null;
  const fragment = query.phoneFragment;
  const start = fragment ? digits.indexOf(fragment) : -1;
  if (start < 0) return '•••• ' + digits.slice(-4) + (fragment && query.phones.includes(digits) ? ' (khớp ' + fragment + ')' : '');
  return Array.from(digits, (c, i) => i >= digits.length - 4 || (i >= start && i < start + fragment!.length) ? c : '•').join('');
}
