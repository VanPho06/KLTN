import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import type { Actor, SourceBatch } from '../application/dto/contracts.js';
import type { BillingStore, BillingSession, Table, Tables, ClockIds, ListOptions, Outbox } from '../application/ports/store.port.js';
import type { AccessDirectoryPort } from '../application/ports/directory.port.js';
import { Money } from '../domain/value-objects/money.vo.js';
import { PricingUseCases } from '../application/usecases/pricing.use-cases.js';
import { ChargeUseCases } from '../application/usecases/charges.use-cases.js';
import { InvoiceUseCases } from '../application/usecases/invoice.use-cases.js';
import { PaymentUseCases } from '../application/usecases/payment.use-cases.js';
import { RefundUseCases } from '../application/usecases/refund.use-cases.js';
import { DiscountUseCases } from '../application/usecases/discount.use-cases.js';
import { ReadUseCases } from '../application/usecases/read.use-cases.js';
import { PublishOutboxUseCase } from '../application/usecases/outbox.use-case.js';
import { check } from '../domain/errors.js';
class Memory implements BillingStore {
    private state = new Map<string, Map<string, unknown>>();
    private tail: Promise<void> = Promise.resolve();
    private session(f: string, working: Map<string, Map<string, unknown>>): BillingSession {
        function table<K extends Table>(name: K): Map<string, Tables[K]> { let m = working.get(name); if (!m) {
            m = new Map();
            working.set(name, m);
        } return m as Map<string, Tables[K]>; }
        return {
            get: async <K extends Table>(t: K, id: string) => { const r = table(t).get(id); return r && r.facilityId === f ? structuredClone(r) : null; },
            find: async <K extends Table>(t: K, w: Partial<Tables[K]>, o: ListOptions) => { const rows = [...table(t).values()].filter(r => {
                if (o.diagnosticVisitId === undefined) return true;
                if (t !== 'inbox_events') return false;
                const inbox = r as Tables['inbox_events'];
                return inbox.batch.visitId === o.diagnosticVisitId && inbox.batch.sourceType === 'DIAGNOSTIC';
            }).filter(r => r.facilityId === f && Object.entries(w).every(([k, v]) => (r as unknown as Record<string, unknown>)[k] === v)).filter(r => { if (!o.dateField)
                return true; const date = (r as unknown as Record<string, unknown>)[o.dateField]; return typeof date === 'string' && (!o.from || date >= o.from) && (!o.to || date < o.to); }); return structuredClone(rows.slice(o.offset ?? 0, (o.offset ?? 0) + o.limit)); },
            insert: async <K extends Table>(t: K, r: Tables[K]) => { check(r.facilityId === f && !table(t).has(r.id), 'WRITE_CONFLICT'); table(t).set(r.id, structuredClone(r)); },
            replace: async <K extends Table>(t: K, r: Tables[K], v: number) => { const old = table(t).get(r.id); check(old && old.facilityId === f && r.facilityId === f && old.version === v && r.version === v + 1, 'VERSION_CONFLICT'); table(t).set(r.id, structuredClone(r)); }
        };
    }
    async read<T>(f: string, fn: (s: BillingSession) => Promise<T>): Promise<T> { await this.tail; return fn(this.session(f, structuredClone(this.state))); }
    write<T>(f: string, fn: (s: BillingSession) => Promise<T>): Promise<T> { const result = this.tail.then(async () => { const work = structuredClone(this.state); const r = await fn(this.session(f, work)); this.state = work; return r; }); this.tail = result.then(() => { }, () => { }); return result; }
}
const ID = (n: number) => n.toString(16).padStart(24, '0');
const facility = ID(1), service = ID(2), patient = ID(3), visit = ID(4), order = ID(5), date = '2026-11-27T02:00:00.000Z';
const a: Actor = { facilityId: facility, accountId: ID(6), staffId: ID(7), permission: 'bil.payment.collect' };
const manager: Actor = { ...a, accountId: ID(8), staffId: ID(9), permission: 'bil.discount.approve' };
function fixture() {
    const store = new Memory();
    let n = 1000, at = date;
    const c: ClockIds = { now: () => at, id: () => ID(++n), uuid: () => `event-${++n}`, hash: v => createHash('sha256').update(JSON.stringify(v)).digest('hex') };
    const d: AccessDirectoryPort = { service: async (_t, id) => ({ id, facilityId: facility, name: 'Khám', status: 'ACTIVE', serviceType: 'EXAM' }), visit: async (_t, id) => ({ id, facilityId: facility, patientId: patient, serviceId: service, status: 'WAITING', mode: 'IN_PERSON', checkedInAt: date, description: 'Phí khám' }) };
    const pricing = new PricingUseCases(store, d, c), charges = new ChargeUseCases(store, d, c), invoices = new InvoiceUseCases(store, c), payments = new PaymentUseCases(store, c), discounts = new DiscountUseCases(store, c), refunds = new RefundUseCases(store, c), read = new ReadUseCases(store);
    const priceBody = { priceListCode: 'P-1', name: 'Bảng giá', effectiveFrom: '2026-11-01T00:00:00.000Z', effectiveTo: null, items: [{ serviceId: service, price: 100000 }] };
    const batch: SourceBatch = { eventId: 'diag-event-1', facilityId: facility, patientId: patient, visitId: visit, sourceType: 'DIAGNOSTIC', sourceId: order, createdBy: a.accountId, occurredAt: date, items: [{ sourceLineId: 'item-1', serviceId: service, description: 'CBC', quantity: 1 }] };
    async function setupPrice() { const p = await pricing.create(a, 'token', priceBody); return pricing.activate(a, 'token', p.id, { expectedVersion: 0 }); }
    async function issue(diagnostic = false) { await setupPrice(); let ids: string[]; if (diagnostic) {
        const b = await charges.receive(batch);
        await charges.process(facility, b.id);
        ids = (await store.read(facility, s => s.find('charges', {}, { limit: 10 }))).map(x => x.id);
    }
    else
        ids = (await charges.fromVisit(a, 'token', visit)).map(x => x.id); const invoice = await invoices.create(a, { chargeIds: ids }); return invoices.issue(a, invoice.id, { expectedVersion: invoice.version }); }
    async function pay(invoiceId: string, amount: number, k: string) { const i = await read.detail(a, invoiceId); const p = await payments.createIntent(a, invoiceId, { expectedVersion: i.version, amount, method: 'CASH', idempotencyKey: k }); return payments.confirm(a, p.id, { expectedVersion: p.version, received: true }); }
    return { store, c, pricing, charges, invoices, payments, discounts, refunds, read, priceBody, batch, setupPrice, issue, pay, advance: (s: string) => { at = s; } };
}
test('V2-01: manual noncash collection, no reference, stable receipt, replay',async()=>{
 const f=fixture(),i=await f.issue();const b={expectedVersion:i.version,amount:100000,method:'BANK_TRANSFER',idempotencyKey:'v2-collect-001',received:true};
 const p=await f.payments.collectCounter(a,i.id,b);const retry=await f.payments.collectCounter(a,i.id,b);
 assert.equal(p.id,retry.id);assert.equal(p.reference,null);assert.equal(p.manualCounter,true);assert.match(p.receiptNo??'',/^RCT-[a-f0-9]{24}$/);
 assert.equal((await f.read.detail(a,i.id)).collectedAmount,100000);
 assert.equal((await f.store.read(facility,s=>s.find('payments',{invoiceId:i.id},{limit:10}))).length,1);
});
test('V2-02: receipt not confirmed and legacy noncash reference still required',async()=>{
 const f=fixture(),i=await f.issue();const b={expectedVersion:i.version,amount:100000,method:'CARD',idempotencyKey:'v2-collect-002'};
 await assert.rejects(()=>f.payments.collectCounter(a,i.id,{...b,received:false}),{code:'RECEIPT_CONFIRMATION_REQUIRED'});
 await assert.rejects(()=>f.payments.createIntent(a,i.id,b),{code:'REFERENCE_REQUIRED'});
 assert.equal((await f.read.detail(a,i.id)).collectedAmount,0);
});
test('V2-03: cash refund without reference, self approval blocked, replay stable',async()=>{
 const f=fixture(),i=await f.issue(),p=await f.pay(i.id,100000,'v2-payment-003');
 const r=await f.refunds.request(a,p.id,{amount:20000,reason:'Hoan tien thu nghiem',idempotencyKey:'v2-refund-003'});
 await assert.rejects(()=>f.refunds.decide(a,r.id,{expectedVersion:r.version,approve:true}),{code:'SELF_APPROVAL_FORBIDDEN'});
 const approved=await f.refunds.decide(manager,r.id,{expectedVersion:r.version,approve:true});
 const b={expectedVersion:approved.version,returned:true,method:'CASH'};
 const done=await f.refunds.complete(a,r.id,b);const again=await f.refunds.complete(a,r.id,b);
 assert.equal(done.status,'COMPLETED');assert.equal(done.refundMethod,'CASH');assert.equal(done.completionReference,null);assert.equal(done.completedBy,a.accountId);assert.match(done.refundTransactionNo??'',/^RFT-[a-f0-9]{24}$/);assert.equal(done.refundTransactionNo,again.refundTransactionNo);
 await assert.rejects(()=>f.refunds.complete(a,r.id,{...b,method:'CARD'}),{code:'IDEMPOTENCY_CONFLICT'});
 assert.equal((await f.read.detail(a,i.id)).refundedAmount,20000);
});
test('V2-04: refund method report and legacy UNKNOWN',async()=>{
 const f=fixture(),i=await f.issue(),p=await f.pay(i.id,100000,'v2-payment-004');
 const r=await f.refunds.request(a,p.id,{amount:10000,reason:'Hoan tien thu nghiem',idempotencyKey:'v2-refund-004'});
 const approved=await f.refunds.decide(manager,r.id,{expectedVersion:r.version,approve:true});
 await f.refunds.complete(a,r.id,{expectedVersion:approved.version,returned:true,method:'BANK_TRANSFER',note:'Hoan tai quay'});
 const report=await f.read.report(a,{from:'2026-11-27T00:00:00.000Z',to:'2026-11-28T00:00:00.000Z'});
 assert.equal(report.refundByMethod.find(x=>x.method==='BANK_TRANSFER')?.amount,10000);
});
test('V2-05: cashier queue excludes settled invoices',async()=>{
 const f=fixture(),i=await f.issue();const q=await f.read.counterQueue(a);assert.equal(q.find(x=>x.visitId===visit)?.due,100000);
 await f.pay(i.id,100000,'v2-payment-005');assert.equal((await f.read.counterQueue(a)).length,0);
});
test('V2-06: create price code without manual code',async()=>{
 const f=fixture();const {priceListCode:_,...body}=f.priceBody;const p=await f.pricing.create(a,'t',body);assert.match(p.priceListCode,/^PL-[a-f0-9]{24}$/);
});
test('V2-07: checkout creates one invoice and one payment on replay',async()=>{
 const f=fixture();await f.setupPrice();const charges=await f.charges.fromVisit(a,'t',visit);const body={chargeIds:charges.map(x=>x.id),amount:100000,method:'CASH',idempotencyKey:'v2-checkout-007',received:true};
 const x=await f.invoices.prepareCounterCheckout(a,body);const p=await f.payments.collectCounter(a,x.invoice.id,{expectedVersion:x.invoice.version,amount:x.amount,method:x.method,idempotencyKey:x.idempotencyKey,received:true});
 const y=await f.invoices.prepareCounterCheckout(a,body);const retry=await f.payments.collectCounter(a,y.invoice.id,{expectedVersion:y.invoice.version,amount:y.amount,method:y.method,idempotencyKey:y.idempotencyKey,received:true});
 assert.equal(x.invoice.id,y.invoice.id);assert.equal(p.id,retry.id);await assert.rejects(()=>f.invoices.prepareCounterCheckout(a,{...body,amount:50000}),{code:'IDEMPOTENCY_CONFLICT'});
});
test('BILL-B01: replacement schedules nonoverlapping complete pricing window', async () => {
    const f=fixture(); const old=await f.setupPrice();
    const cut='2026-12-03T00:00:00.000Z';
    const draft=await f.pricing.create(a,'t',{...f.priceBody,priceListCode:'P-REPLACE',effectiveFrom:cut,items:[{serviceId:service,price:120000}]});
    const result=await f.pricing.replacePriceList(a,'t',draft.id,{expectedVersion:draft.version,oldPriceListId:old.id,expectedOldVersion:old.version});
    assert.equal(result.status,'ACTIVE');
    assert.equal((await f.store.read(facility,s=>s.get('price_lists',old.id)))?.effectiveTo,cut);
    assert.equal((await f.pricing.checkDiagnosticPrices(facility,{serviceIds:[service]})).items[0]?.price,100000);
    f.advance(cut);
    assert.equal((await f.pricing.checkDiagnosticPrices(facility,{serviceIds:[service]})).items[0]?.price,120000);
});
test('BILL-B02: missing, foreign scope and zero-price preflight', async()=>{
    const f=fixture();await f.setupPrice();
    assert.equal((await f.pricing.checkDiagnosticPrices(facility,{serviceIds:[service,ID(99)]})).items[1]?.status,'PRICE_NOT_FOUND');
    assert.equal((await f.pricing.checkDiagnosticPrices(ID(123),{serviceIds:[service]})).items[0]?.status,'PRICE_NOT_FOUND');
    const p=await f.pricing.create(a,'t',{...f.priceBody,priceListCode:'ZERO',items:[{serviceId:ID(99),price:0}]});await f.pricing.activate(a,'t',p.id,{expectedVersion:0});
    assert.equal((await f.pricing.checkDiagnosticPrices(facility,{serviceIds:[ID(99)]})).items[0]?.status,'ZERO_PRICE');
});
test('BILL-B03: price replacement rejects changed service set and preserves both rows',async()=>{
    const f=fixture(),old=await f.setupPrice();
    const p=await f.pricing.create(a,'t',{...f.priceBody,priceListCode:'INVALID',effectiveFrom:'2026-12-03T00:00:00.000Z',items:[{serviceId:ID(98),price:1000}]});
    await assert.rejects(()=>f.pricing.replacePriceList(a,'t',p.id,{expectedVersion:p.version,oldPriceListId:old.id,expectedOldVersion:old.version}),{code:'PRICE_REPLACEMENT_SERVICE_MISMATCH'});
    assert.equal((await f.store.read(facility,s=>s.get('price_lists',old.id)))?.effectiveTo,null);
    assert.equal((await f.store.read(facility,s=>s.get('price_lists',p.id)))?.status,'DRAFT');
});
test('BILL-B04: date and payment method filters, reject unknown filter',async()=>{
    const f=fixture(),i=await f.issue();await f.pay(i.id,100000,'bill-b04-001');
    const r=await f.read.list(a,'payments',{from:'2026-11-27T00:00:00.000Z',to:'2026-11-28T00:00:00.000Z',method:'CASH'});assert.equal(r.items.length,1);
    assert.equal((await f.read.list(a,'payments',{from:'2026-11-28T00:00:00.000Z',to:'2026-11-29T00:00:00.000Z'})).items.length,0);
    assert.throws(()=>f.read.list(a,'charges',{method:'CASH'}),{code:'INVALID_FILTER'});
});
test('Money rejects fractional/negative/overflow; percentage uses integer rounding', () => { assert.throws(() => Money.of(1.1)); assert.throws(() => Money.of(-1)); assert.throws(() => Money.of(1e12).times(2)); assert.equal(Money.of(101).percent(5000).value, 51); });
test('price lists reject overlapping service windows', async () => { const f = fixture(); await f.setupPrice(); const p = await f.pricing.create(a, 't', { ...f.priceBody, priceListCode: 'P-2' }); await assert.rejects(() => f.pricing.activate(a, 't', p.id, { expectedVersion: 0 }), { code: 'PRICE_WINDOW_OVERLAP' }); });
test('price draft update with optimistic version', async () => { const f = fixture(); const p = await f.pricing.create(a, 't', f.priceBody); const body = { expectedVersion: 0, name: 'Giá sửa', effectiveFrom: f.priceBody.effectiveFrom, effectiveTo: null, items: f.priceBody.items }; const n = await f.pricing.updateDraft(a, 't', p.id, body); assert.equal(n.version, 1); await assert.rejects(() => f.pricing.updateDraft(a, 't', p.id, body), { code: 'PRICE_STATE_CONFLICT' }); });
test('source replay only creates one exam charge with server price', async () => { const f = fixture(); await f.setupPrice(); const [x, y] = await Promise.all([f.charges.fromVisit(a, 't', visit), f.charges.fromVisit(a, 't', visit)]); assert.equal(x[0]?.id, y[0]?.id); assert.equal(x[0]?.amount, 100000); });
test('missing diagnostic price remains durable FAILED, retry after price succeeds, event replay idempotent', async () => { const f = fixture(); const b = await f.charges.receive(f.batch); assert.equal((await f.charges.process(facility, b.id)).lastError, 'PRICE_NOT_FOUND'); assert.equal((await f.store.read(facility, s => s.find('charges', {}, { limit: 10 }))).length, 0); await f.setupPrice(); assert.equal((await f.charges.retry(a, b.id)).status, 'PROCESSED'); assert.equal((await f.charges.receive(f.batch)).id, b.id); await f.charges.process(facility, b.id); assert.equal((await f.store.read(facility, s => s.find('charges', {}, { limit: 10 }))).length, 1); });
test('cashier status shows only selected visit and facility; failed price can be retried without duplicate charge', async () => {
    const f = fixture(); const own = await f.charges.receive(f.batch);
    await f.charges.receive({...f.batch, eventId:'other-visit', visitId:ID(90)});
    await f.charges.receive({...f.batch, eventId:'other-facility', facilityId:ID(91)});
    await f.charges.process(facility, own.id);
    const status = await f.charges.diagnosticStatus(a,'token',visit,{});
    assert.equal(status.items.length,1); assert.equal(status.items[0]?.lastError,'PRICE_NOT_FOUND');
    assert.equal(status.items[0]?.services[0]?.serviceId,service);
    assert.equal('batch' in status.items[0]!, false);
    await assert.rejects(()=>f.charges.diagnosticStatus({...a,facilityId:ID(91)},'token',visit,{}),{code:'NOT_FOUND'});
    await assert.rejects(()=>f.charges.diagnosticStatus(a,'token',visit,{facilityId:ID(91)}),{code:'INVALID_INPUT'});
    await f.setupPrice(); await f.charges.retry(a,own.id); await f.charges.retry(a,own.id);
    assert.equal((await f.charges.diagnosticStatus(a,'token',visit,{})).items[0]?.status,'PROCESSED');
    assert.equal((await f.store.read(facility,s=>s.find('charges',{}, {limit:10}))).length,1);
});
test('cashier atomic create and issue preserves charge binding and does not collect money', async () => {
    const f=fixture(); await f.setupPrice(); const b=await f.charges.receive(f.batch); await f.charges.process(facility,b.id);
    const chargeIds=(await f.store.read(facility,s=>s.find('charges',{}, {limit:10}))).map(x=>x.id);
    await assert.rejects(()=>f.invoices.create(a,{chargeIds,issueNow:'true'}),{code:'INVALID_INPUT'});
    const i=await f.invoices.create(a,{chargeIds,issueNow:true});
    assert.equal(i.status,'ISSUED'); assert.equal(i.version,1); assert.equal(i.collectedAmount,0); assert.equal(i.balanceDue,100000);
    assert.equal((await f.store.read(facility,s=>s.find('outbox_events',{target:'S4'},{limit:10}))).length,0);
    await assert.rejects(()=>f.invoices.create(a,{chargeIds,issueNow:true}),{code:'CHARGE_NOT_BILLABLE'});
    await f.pay(i.id,100000,'cashier-pay-1');
    assert.equal((await f.read.detail(a,i.id)).status,'PAID');
    assert.equal((await f.store.read(facility,s=>s.find('outbox_events',{target:'S4'},{limit:10}))).length,1);
});
test('same source event ID with changed normalized payload rejected', async () => { const f = fixture(); await f.charges.receive(f.batch); await assert.rejects(() => f.charges.receive({ ...f.batch, patientId: ID(123) }), { code: 'EVENT_PAYLOAD_CONFLICT' }); });
test('charge cannot be allocated to two invoices; draft cancellation unbinds charge', async () => { const f = fixture(); await f.setupPrice(); const rows = await f.charges.fromVisit(a, 't', visit); const ids = rows.map(x => x.id); const i = await f.invoices.create(a, { chargeIds: ids }); await assert.rejects(() => f.invoices.create(a, { chargeIds: ids }), { code: 'CHARGE_NOT_BILLABLE' }); await f.invoices.cancel(a, i.id, { expectedVersion: 0 }); assert.equal((await f.invoices.create(a, { chargeIds: ids })).grossTotal, 100000); });
test('facility isolation', async () => { const f = fixture(), i = await f.issue(); await assert.rejects(() => f.read.detail({ ...a, facilityId: ID(123) }, i.id), { code: 'NOT_FOUND' }); });
test('payment intent reservation prevents overbooking concurrent intents', async () => { const f = fixture(), i = await f.issue(); const rs = await Promise.allSettled(['intent-key-1', 'intent-key-2'].map(k => f.payments.createIntent(a, i.id, { expectedVersion: i.version, amount: 70000, method: 'CASH', idempotencyKey: k }))); assert.equal(rs.filter(x => x.status === 'fulfilled').length, 1); assert.equal(rs.filter(x => x.status === 'rejected').length, 1); });
test('payment confirm is idempotent; payload change with same key conflicts', async () => { const f = fixture(), i = await f.issue(); const b = { expectedVersion: i.version, amount: 30000, method: 'CASH', idempotencyKey: 'intent-key-1' }; const p = await f.payments.createIntent(a, i.id, b); assert.equal((await f.payments.createIntent(a, i.id, b)).id, p.id); await assert.rejects(() => f.payments.createIntent(a, i.id, { ...b, amount: 31000 }), { code: 'IDEMPOTENCY_CONFLICT' }); const [x, y] = await Promise.all([f.payments.confirm(a, p.id, { expectedVersion: 0, received: true }), f.payments.confirm(a, p.id, { expectedVersion: 0, received: true })]); assert.equal(x.id, y.id); assert.equal((await f.read.detail(a, i.id)).collectedAmount, 30000); });
test('expired intent cannot be confirmed', async () => { const f = fixture(), i = await f.issue(); const p = await f.payments.createIntent(a, i.id, { expectedVersion: i.version, amount: 30000, method: 'CASH', idempotencyKey: 'intent-key-1' }); f.advance('2026-11-27T02:16:00.000Z'); await assert.rejects(() => f.payments.confirm(a, p.id, { expectedVersion: 0, received: true }), { code: 'INTENT_EXPIRED' }); });
test('S4 receipt emitted only after diagnostic invoice fully paid and no duplicate receipt', async () => { const f = fixture(), i = await f.issue(true); await f.pay(i.id, 40000, 'payment-first'); assert.equal((await f.read.detail(a, i.id)).status, 'PARTIALLY_PAID'); assert.equal((await f.store.read(facility, s => s.find('outbox_events', { target: 'S4' }, { limit: 10 }))).length, 0); const p = await f.pay(i.id, 60000, 'payment-second'); const out = await f.store.read(facility, s => s.find('outbox_events', { target: 'S4' }, { limit: 10 })); assert.equal(out.length, 1); assert.deepEqual(out[0]?.payload, { facilityId: facility, orderId: order, orderItemId: 'item-1', paymentId: p.id, confirmedAt: date }); assert.equal((await f.read.detail(a, i.id)).balanceDue, 0); await assert.rejects(() => f.refunds.request(a, p.id, { amount: 10000, reason: 'Hoàn tiền kiểm thử', idempotencyKey: 'refund-test1' }), { code: 'DIAGNOSTIC_SETTLEMENT_LOCKED' }); });
test('discount approval separated and applies once', async () => { const f = fixture(), i = await f.issue(); const d = await f.discounts.request(a, i.id, { discountType: 'PERCENT', value: 10, reason: 'Giảm theo chính sách', idempotencyKey: 'discount-test' }); await assert.rejects(() => f.discounts.decide(a, d.id, { expectedVersion: 0, approve: true }), { code: 'SELF_APPROVAL_FORBIDDEN' }); await f.discounts.decide(manager, d.id, { expectedVersion: 0, approve: true }); assert.equal((await f.read.detail(a, i.id)).balanceDue, 90000); await assert.rejects(() => f.discounts.decide(manager, d.id, { expectedVersion: 0, approve: true }), { code: 'VERSION_CONFLICT' }); });
test('discount cannot make net lower than collected; no partial mutation', async () => { const f = fixture(), i = await f.issue(); await f.pay(i.id, 80000, 'payment-first'); const d = await f.discounts.request(a, i.id, { discountType: 'FIXED', value: 30000, reason: 'Giảm theo chính sách', idempotencyKey: 'discount-test' }); await assert.rejects(() => f.discounts.decide(manager, d.id, { expectedVersion: 0, approve: true }), { code: 'TOTAL_BELOW_NET_COLLECTED' }); assert.equal((await f.read.detail(a, i.id)).discountTotal, 0); });
test('no adjustment while intent is open', async () => { const f = fixture(), i = await f.issue(); await f.payments.createIntent(a, i.id, { expectedVersion: i.version, amount: 20000, method: 'CASH', idempotencyKey: 'payment-first' }); await assert.rejects(() => f.discounts.adjust(manager, i.id, { expectedVersion: i.version, adjustmentType: 'CREDIT', amount: 10000, reason: 'Điều chỉnh giá trị', idempotencyKey: 'adjust-test' }), { code: 'PAYMENT_INTENT_OPEN' }); });
test('refund reservations prevent over-refund, manager approval and completion reopen balance, replay safe', async () => { const f = fixture(), i = await f.issue(), p = await f.pay(i.id, 100000, 'payment-first'); const r = await f.refunds.request(a, p.id, { amount: 60000, reason: 'Yêu cầu hoàn tiền', idempotencyKey: 'refund-first' }); await assert.rejects(() => f.refunds.request(a, p.id, { amount: 50000, reason: 'Yêu cầu hoàn tiền', idempotencyKey: 'refund-second' }), { code: 'REFUND_EXCEEDS_PAYMENT' }); await assert.rejects(() => f.refunds.decide(a, r.id, { expectedVersion: 0, approve: true }), { code: 'SELF_APPROVAL_FORBIDDEN' }); const approved = await f.refunds.decide(manager, r.id, { expectedVersion: 0, approve: true }); const body = { expectedVersion: approved.version, returned: true, reference: 'cash-refund-1' }; const done = await f.refunds.complete(a, r.id, body); assert.equal((await f.refunds.complete(a, r.id, body)).id, done.id); const inv = await f.read.detail(a, i.id); assert.equal(inv.refundedAmount, 60000); assert.equal(inv.balanceDue, 60000); assert.equal(inv.status, 'PARTIALLY_PAID'); });
test('payment blocked while refund pending; fail confirmation releases reservation', async () => { const f = fixture(), i = await f.issue(), p = await f.pay(i.id, 50000, 'payment-first'); const r = await f.refunds.request(a, p.id, { amount: 10000, reason: 'Yêu cầu hoàn tiền', idempotencyKey: 'refund-first' }); const fresh = await f.read.detail(a, i.id); await assert.rejects(() => f.payments.createIntent(a, i.id, { expectedVersion: fresh.version, amount: 50000, method: 'CASH', idempotencyKey: 'payment-second' }), { code: 'REFUND_PENDING' }); const approved = await f.refunds.decide(manager, r.id, { expectedVersion: 0, approve: true }); await f.refunds.fail(manager, r.id, { expectedVersion: approved.version, notReturned: true, reason: 'Không thực hiện hoàn' }); await f.pay(i.id, 50000, 'payment-second'); assert.equal((await f.read.detail(a, i.id)).status, 'PAID'); });
test('refund cash report uses completed refunds and confirmed payments, no double counting', async () => { const f = fixture(), i = await f.issue(), p = await f.pay(i.id, 100000, 'payment-first'); const r = await f.refunds.request(a, p.id, { amount: 10000, reason: 'Yêu cầu hoàn tiền', idempotencyKey: 'refund-first' }); await f.refunds.decide(manager, r.id, { expectedVersion: 0, approve: true }); await f.refunds.complete(a, r.id, { expectedVersion: 1, returned: true, reference: 'receipt-refund-1' }); const report = await f.read.report(a, { from: '2026-11-27T00:00:00.000Z', to: '2026-11-28T00:00:00.000Z' }); assert.equal(report.collected, 100000); assert.equal(report.refunded, 10000); assert.equal(report.netCash, 90000); assert.equal(report.balanceDueCurrent, 10000); assert.equal(report.grossBilledByService[0]?.grossBilled, 100000); });
test('outbox use case records failure and retry instead of marking published', async () => { const f = fixture(); const i = await f.issue(); await f.pay(i.id, 100000, 'payment-first'); const rows = await f.store.read(facility, s => s.find('outbox_events', { target: 'RABBIT' }, { limit: 10 })); let finished: boolean | null = null; const row = rows[0] as Outbox; const uc = new PublishOutboxUseCase({ claim: async () => row, finish: async (_r, ok) => { finished = ok; } }, { deliver: async () => { throw Error('offline'); } }, f.c); assert.equal(await uc.tick(), true); assert.equal(finished, false); });
// SHMS Cashier Workspace patch: v1
// SHMS Billing Workspace B patch: v1
