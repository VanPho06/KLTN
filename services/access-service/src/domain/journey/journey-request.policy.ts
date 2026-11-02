/** Deterministic core rule: primary specialty is always part of a multi-specialty request. */
export function mergeJourneySpecialties(primary: string, additional: readonly string[]): string[] {
  return [...new Set([primary, ...additional])].sort();
}

export function isValidJourneySpecialtyCount(count: number): boolean {
  return count >= 2 && count <= 6;
}
