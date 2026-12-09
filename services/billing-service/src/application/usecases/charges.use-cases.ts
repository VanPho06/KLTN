import type { Actor, SourceBatch } from '../dto/contracts.js';
import type { BillingStore, BillingSession, ClockIds, Inbox } from '../ports/store.port.js';
import type { AccessDirectoryPort } from '../ports/directory.port.js';
import { ChargeEntity, type Charge } from '../../domain/entities/charge.entity.js';
import { BillingError, check } from '../../domain/errors.js';
import { id, instant, text, obj } from '../validation/input.js';
import { base, changed, audit, required } from './common.js';
import { resolvePrice } from './pricing.use-cases.js';
import { readVisitFinancialSummary } from './visit-financial-summary.read.js';
export class ChargeUseCases {
    constructor(private readonly store: BillingStore, private readonly directory: AccessDirectoryPort, private readonly c: ClockIds) { }
    private async materialize(s: BillingSession, b: SourceBatch) {
        const charges: Charge[] = [];
        const pending: Charge[] = [];
        for (const i of b.items) {
            if(b.sourceType==='DIAGNOSTIC'&&i.sourceLineId!==null){
                const cancelled=(await s.find('diagnostic_cancellations',{sourceId:b.sourceId,sourceLineId:i.sourceLineId},{limit:1}))[0];
                if(cancelled){check(cancelled.patientId===b.patientId&&cancelled.visitId===b.visitId&&cancelled.serviceId===i.serviceId,'SOURCE_CONFLICT','Bằng chứng hủy không khớp nguồn CLS');continue;}
            }
            const existing = (await s.find('charges', { sourceType: b.sourceType, sourceId: b.sourceId, sourceLineId: i.sourceLineId }, { limit: 1 }))[0];
            if (existing) {
                check(existing.patientId === b.patientId && existing.visitId === b.visitId && existing.serviceId === i.serviceId && existing.quantity === i.quantity && existing.descriptionSnapshot === i.description, 'SOURCE_CONFLICT', 'Nguồn đã tồn tại với dữ liệu khác');
                charges.push(existing);
                continue;
            }
            const price = await resolvePrice(s, i.serviceId, b.occurredAt);
            const row: Charge = { ...base(b.facilityId, this.c), chargeCode: 'CH-' + this.c.id(), patientId: b.patientId, visitId: b.visitId, sourceType: b.sourceType, sourceId: b.sourceId, sourceLineId: i.sourceLineId, sourceEventId: b.eventId, serviceId: i.serviceId, descriptionSnapshot: i.description, quantity: i.quantity, unitPrice: price.price, amount: ChargeEntity.amount(i.quantity, price.price), currency: 'VND', invoiceId: null, status: 'ACTIVE', createdBy: b.createdBy, priceListId: price.priceListId, pricedAt: b.occurredAt };
            pending.push(row);
            charges.push(row);
        }
        // Không ghi bất kỳ dòng nào nếu thiếu giá của một dòng khác.
        for (const row of pending)
            await s.insert('charges', row);
        return charges;
    }
    async fromVisit(a: Actor, token: string, rawId: unknown) {
        const visitId = id(rawId), v = await this.directory.visit(token, visitId);
        check(v.id === visitId && v.facilityId === a.facilityId && ['CHECKED_IN', 'WAITING', 'IN_EXAMINATION', 'WAITING_RESULTS', 'CLINICALLY_COMPLETED', 'CLOSED'].includes(v.status), 'INVALID_VISIT');
        check(v.mode === 'IN_PERSON', 'VISIT_MODE_UNSUPPORTED');
        const b: SourceBatch = { eventId: 'exam:' + visitId, facilityId: a.facilityId, patientId: id(v.patientId), visitId, sourceType: 'EXAM', sourceId: visitId, createdBy: a.accountId, occurredAt: instant(v.checkedInAt), items: [{ sourceLineId: null, serviceId: id(v.serviceId), description: text(v.description), quantity: 1 }] };
        return this.store.write(a.facilityId, async (s) => { const rows = await this.materialize(s, b); await audit(s, a, this.c, 'EXAM_CHARGE_RESOLVED', visitId); return rows; });
    }
    async visitFinancialSummary(a:Actor,token:string,rawId:unknown,query:unknown){
        const visitId=id(rawId);obj(query,[]);
        const visit=await this.directory.visit(token,visitId);
        check(visit.id===visitId&&visit.facilityId===a.facilityId,'NOT_FOUND','Không tìm thấy lượt khám trong cơ sở',404);id(visit.patientId);
        return readVisitFinancialSummary(this.store,a,visit);
    }
    async diagnosticStatus(a: Actor, token: string, rawId: unknown, query: unknown) {
        const visitId = id(rawId), b = obj(query, ['page', 'limit']);
        const page = b.page === undefined ? 1 : Number(b.page), limit = b.limit === undefined ? 25 : Number(b.limit);
        check(Number.isSafeInteger(page) && page >= 1 && page <= 2000 && Number.isSafeInteger(limit) && limit >= 1 && limit <= 100, 'INVALID_PAGINATION', 'Phân trang không hợp lệ', 400);
        const visit = await this.directory.visit(token, visitId);
        check(visit.id === visitId && visit.facilityId === a.facilityId, 'NOT_FOUND', 'Không tìm thấy lượt khám trong cơ sở', 404);
        return this.store.read(a.facilityId, async s => {
            const rows = await s.find('inbox_events', {}, { diagnosticVisitId: visitId, offset: (page-1)*limit, limit: limit+1 });
            for (const row of rows) check(row.facilityId === a.facilityId && row.batch.facilityId === a.facilityId && row.batch.visitId === visitId && row.batch.patientId === visit.patientId && row.batch.sourceType === 'DIAGNOSTIC', 'SOURCE_CONFLICT', 'Nguồn CLS không khớp lượt khám');
            return { items: rows.slice(0,limit).map(row => ({ id: row.id, orderId: row.batch.sourceId, status: row.status, attempts: row.attempts, lastError: row.lastError, issuedAt: row.batch.occurredAt, receivedAt: row.receivedAt, processedAt: row.processedAt, services: row.batch.items.map(i=>({serviceId:i.serviceId, description:i.description})) })), page, limit, hasMore: rows.length > limit };
        });
    }
    // Rabbit adapter already verifies HMAC and exact source contract. Receipt is durable before ACK.
    async receive(b: SourceBatch) { const hash = this.c.hash(b); return this.store.write(b.facilityId, async (s) => { const prior = (await s.find('inbox_events', { eventId: b.eventId }, { limit: 1 }))[0]; if (prior) {
        check(prior.payloadHash === hash, 'EVENT_PAYLOAD_CONFLICT');
        return prior;
    } const row: Inbox = { ...base(b.facilityId, this.c), eventId: b.eventId, consumerName: 'billing.charge.v1', payloadHash: hash, batch: b, status: 'PENDING', attempts: 0, lastError: null, processedAt: null, receivedAt: this.c.now() }; await s.insert('inbox_events', row); return row; }); }
    async process(facilityId: string, inboxId: string) {
        return this.store.write(facilityId, async (s) => {
            const i = required(await s.get('inbox_events', inboxId));
            if (i.status === 'PROCESSED')
                return i;
            let err: string | null = null;
            try {
                await this.materialize(s, i.batch);
            }
            catch (e) {
                if (e instanceof BillingError && ['PRICE_NOT_FOUND', 'PRICE_AMBIGUOUS', 'PRICE_SCAN_LIMIT', 'SOURCE_CONFLICT'].includes(e.code))
                    err = e.code;
                else
                    throw e;
            }
            const next = changed({ ...i, status: err ? 'FAILED' as const : 'PROCESSED' as const, attempts: i.attempts + 1, lastError: err, processedAt: err ? null : this.c.now() }, this.c);
            await s.replace('inbox_events', next, i.version);
            return next;
        });
    }
    async retry(a: Actor, rawId: unknown) { return this.process(a.facilityId, id(rawId)); }
}
// SHMS Cashier Workspace patch: v1
