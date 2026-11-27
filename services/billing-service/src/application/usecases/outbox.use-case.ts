import type { ClockIds, OutboxQueue, OutboxDeliveryPort } from '../ports/store.port.js';
export class PublishOutboxUseCase {
    constructor(private readonly q: OutboxQueue, private readonly publisher: OutboxDeliveryPort, private readonly c: ClockIds) { }
    async tick() { const now = this.c.now(), r = await this.q.claim(now, new Date(Date.parse(now) + 60000).toISOString(), this.c.uuid()); if (!r)
        return false; let ok = false; try {
        await this.publisher.deliver(r);
        ok = true;
    }
    catch {
        ok = false;
    } const end = this.c.now(); await this.q.finish(r, ok, end, new Date(Date.parse(end) + Math.min(300000, 1000 * 2 ** Math.min(r.attempts, 8))).toISOString()); return true; }
}
