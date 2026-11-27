import type { Actor } from '../dto/contracts.js';
import type { BillingStore, ClockIds } from '../ports/store.port.js';
import { id } from '../validation/input.js';
import { check } from '../../domain/errors.js';
import { audit, changed, required } from './common.js';
export class IntegrationUseCase {
    constructor(private readonly store: BillingStore, private readonly c: ClockIds) { }
    async retryOutbox(a: Actor, rawId: unknown) { const oid = id(rawId); return this.store.write(a.facilityId, async (s) => { const r = required(await s.get('outbox_events', oid)); check(r.status === 'DEAD' && r.leaseToken === null, 'OUTBOX_NOT_DEAD'); const next = changed({ ...r, status: 'PENDING' as const, attempts: 0, nextAttemptAt: this.c.now(), lastError: null }, this.c); await s.replace('outbox_events', next, r.version); await audit(s, a, this.c, 'OUTBOX_REQUEUED', oid); return next; }); }
}
