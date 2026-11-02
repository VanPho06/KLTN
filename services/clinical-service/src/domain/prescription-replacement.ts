// Explicit resource bound for this version; a read never silently truncates the chain.
export const MAX_PRESCRIPTIONS_PER_VISIT = 100;
export const PRESCRIPTION_REPLACEMENT_POLICY = 'prescription-replace-v1' as const;
