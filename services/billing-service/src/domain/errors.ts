export class BillingError extends Error {
    constructor(readonly code: string, message: string = code, readonly status = 409) { super(message); this.name = 'BillingError'; }
}
export function check(condition: unknown, code: string, message = code, status = 409): asserts condition {
    if (!condition)
        throw new BillingError(code, message, status);
}
