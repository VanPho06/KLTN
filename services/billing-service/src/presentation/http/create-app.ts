import { timingSafeEqual } from 'node:crypto';
import {createPatientHistoryModule} from '../../main/create-patient-history-module.js';
import {registerPatientPortalPriceRoute} from './patient-portal-price.routes.js';
import {registerVisitCompletionEvidence} from './visit-completion-evidence.http.js';
import {registerVisitCancellationRoute} from '../../infrastructure/visit-cancellation.js';
import {MongoBillingStore} from '../../infrastructure/database/mongodb/repositories/mongo-billing.repository.js';
import {readBillingCompletionEvidence} from './visit-completion-evidence.read.js';
import express, { type Request, type ErrorRequestHandler } from 'express';
import {registerS5DrugInvoice} from './s5-drug-invoice.routes.js';
import {registerDiagnosticCancellation} from './diagnostic-cancellation.routes.js';
import type {BillingStore,ClockIds} from '../../application/ports/store.port.js';
import type { Actor, Permission } from '../../application/dto/contracts.js';
import type { AuthorizationPort } from '../../application/ports/directory.port.js';
import type { PricingUseCases } from '../../application/usecases/pricing.use-cases.js';
import type { ChargeUseCases } from '../../application/usecases/charges.use-cases.js';
import type { InvoiceUseCases } from '../../application/usecases/invoice.use-cases.js';
import type { PaymentUseCases } from '../../application/usecases/payment.use-cases.js';
import type { DiscountUseCases } from '../../application/usecases/discount.use-cases.js';
import type { RefundUseCases } from '../../application/usecases/refund.use-cases.js';
import type { ReadUseCases } from '../../application/usecases/read.use-cases.js';
import type { IntegrationUseCase } from '../../application/usecases/integration.use-case.js';
import { BillingError, check } from '../../domain/errors.js';
export interface Dependencies {
    auth: AuthorizationPort;
    pricing: PricingUseCases;
    charges: ChargeUseCases;
    invoices: InvoiceUseCases;
    payments: PaymentUseCases;
    discounts: DiscountUseCases;
    refunds: RefundUseCases;
    read: ReadUseCases;
    integration: IntegrationUseCase;
    diagnosticPriceKey?: string;
    diagnosticCancellation?: {store:BillingStore;clock:ClockIds};
    drugBilling?: {store:BillingStore;clock:ClockIds;key:string};
}
export function createApp(c: Dependencies) {
    const app = express();
    app.disable('x-powered-by');
    app.use('/billing/patient',createPatientHistoryModule(c.diagnosticCancellation?.store));
    registerPatientPortalPriceRoute(app,c.pricing,process.env.PATIENT_PORTAL_PRICE_KEY?.trim()??'');
    const cancellationStore=c.diagnosticCancellation?.store;
    if(cancellationStore instanceof MongoBillingStore)registerVisitCancellationRoute(app,'VISIT_COMPLETION_S6_KEY',(action,b)=>cancellationStore.visitCancellation(action,b));
    app.get('/health/live', (_q, r) => r.json({ status: 'ok', service: 'billing-service' }));
  registerVisitCompletionEvidence(app,'VISIT_COMPLETION_S6_KEY','S6_EVIDENCE_V2',b=>readBillingCompletionEvidence(c.diagnosticCancellation?.store,b),c.diagnosticCancellation?.store instanceof MongoBillingStore?c.diagnosticCancellation.store.changeVisitClosureGate.bind(c.diagnosticCancellation.store):undefined);
    app.use('/billing', express.json({ limit: '256kb', strict: true, inflate: false }));
    function route(method: 'get' | 'post', path: string, permission: Permission, fn: (a: Actor, token: string, q: Request) => Promise<unknown>) { app[method]('/billing' + path, async (q, r) => { r.set('Cache-Control', 'no-store'); const token = /^Bearer (\S+)$/i.exec(q.get('authorization') ?? '')?.[1]; check(token, 'AUTHENTICATION_REQUIRED', 'Chưa đăng nhập', 401); if (method === 'post')
        check(q.is('application/json'), 'UNSUPPORTED_MEDIA_TYPE', 'Cần application/json', 415); const actor = await c.auth.authorize(token, permission); r.json({ data: await fn(actor, token, q) }); }); }
    route('get', '/price-lists', 'bil.price.read', (a, t, q) => c.read.list(a, 'price_lists', q.query));
    route('post', '/price-lists', 'bil.price.manage', (a, t, q) => c.pricing.create(a, t, q.body));
    route('post', '/price-lists/:id/update', 'bil.price.manage', (a, t, q) => c.pricing.updateDraft(a, t, q.params.id, q.body));
    route('post', '/price-lists/:id/activate', 'bil.price.manage', (a, t, q) => c.pricing.activate(a, t, q.params.id, q.body));
    route('post', '/price-lists/:id/replace', 'bil.price.manage', (a, t, q) => c.pricing.replacePriceList(a,t,q.params.id,q.body));
    route('post', '/price-lists/:id/close', 'bil.price.manage', (a, t, q) => c.pricing.close(a, q.params.id, q.body));
    route('get', '/work-summary','bil.invoice.read',a=>c.read.workSummary(a));
    route('get','/dashboard/cashier','bil.invoice.read',(a,t,q)=>c.read.cashierDashboard(a,q.query));
    route('get', '/counter-queue', 'bil.charge.read', async(a,t)=>{const other=await c.auth.authorize(t,'bil.invoice.read');check(other.accountId===a.accountId&&other.facilityId===a.facilityId,'FORBIDDEN','Sai phạm vi',403);return c.read.counterQueue(a);});
    route('get', '/charges', 'bil.charge.read', (a, t, q) => c.read.list(a, 'charges', q.query));
    route('get','/visits/:id/financial-summary','bil.charge.read',async(a,t,q)=>{const other=await c.auth.authorize(t,'bil.invoice.read');check(other.accountId===a.accountId&&other.facilityId===a.facilityId&&other.staffId===a.staffId,'FORBIDDEN','Sai phạm vi',403);return c.charges.visitFinancialSummary(a,t,q.params.id,q.query);});
    route('get', '/visits/:id/diagnostic-charge-status', 'bil.charge.read', (a, t, q) => c.charges.diagnosticStatus(a, t, q.params.id, q.query));
    route('get', '/charges/:id', 'bil.charge.read', (a, t, q) => c.read.chargeDetail(a, q.params.id));
    route('post', '/visits/:id/exam-charge', 'bil.charge.create', (a, t, q) => c.charges.fromVisit(a, t, q.params.id));
    route('get', '/diagnostic-cancellations', 'bil.invoice.read', (a,t,q)=>c.read.list(a,'diagnostic_cancellations',q.query));
    route('get', '/invoices', 'bil.invoice.read', (a, t, q) => c.read.list(a, 'invoices', q.query));
    route('get', '/invoices/:id', 'bil.invoice.read', (a, t, q) => c.read.detail(a, q.params.id));
    route('post', '/invoices', 'bil.invoice.manage', (a, t, q) => c.invoices.create(a, q.body));
    route('post', '/invoices/:id/issue', 'bil.invoice.manage', (a, t, q) => c.invoices.issue(a, q.params.id, q.body));
    route('post', '/invoices/:id/cancel', 'bil.invoice.manage', (a, t, q) => c.invoices.cancel(a, q.params.id, q.body));
    route('get', '/payment-intents', 'bil.invoice.read', (a, t, q) => c.read.list(a, 'payment_intents', q.query));
    route('post','/counter-checkout','bil.invoice.manage',async(a,t,q)=>{const cashier=await c.auth.authorize(t,'bil.payment.collect');check(cashier.accountId===a.accountId&&cashier.facilityId===a.facilityId,'FORBIDDEN','Sai phạm vi',403);const x=await c.invoices.prepareCounterCheckout(a,q.body);const payment=await c.payments.collectCounter(cashier,x.invoice.id,{expectedVersion:x.expectedVersion,amount:x.amount,method:x.method,idempotencyKey:x.idempotencyKey,received:true});return {invoiceId:x.invoice.id,payment};});
    route('post', '/invoices/:id/collect-counter', 'bil.payment.collect', (a,t,q)=>c.payments.collectCounter(a,q.params.id,q.body));
    route('post', '/invoices/:id/payment-intents', 'bil.payment.collect', (a, t, q) => c.payments.createIntent(a, q.params.id, q.body));
    route('post', '/payment-intents/:id/confirm', 'bil.payment.collect', (a, t, q) => c.payments.confirm(a, q.params.id, q.body));
    route('post', '/payment-intents/:id/cancel', 'bil.payment.collect', (a, t, q) => c.payments.cancel(a, q.params.id, q.body));
    route('get', '/payments', 'bil.invoice.read', (a, t, q) => c.read.list(a, 'payments', q.query));
    route('get', '/payments/:id/receipt', 'bil.invoice.read', (a, t, q) => c.read.receipt(a, q.params.id));
    for(const [path,table] of [['payments','payments'],['refunds','refunds'],['discounts','discount_requests']] as const)route('post','/display-references/'+path,'bil.invoice.read',(a,t,q)=>c.read.displayReferences(a,t,table,q.body));
    route('get', '/discounts', 'bil.invoice.read', (a, t, q) => c.read.list(a, 'discount_requests', q.query));
    route('post', '/invoices/:id/discounts', 'bil.discount.request', (a, t, q) => c.discounts.request(a, q.params.id, q.body));
    route('post', '/discounts/:id/decision', 'bil.discount.approve', (a, t, q) => c.discounts.decide(a, q.params.id, q.body));
    route('get', '/adjustments', 'bil.invoice.read', (a, t, q) => c.read.list(a, 'invoice_adjustments', q.query));
    route('post', '/invoices/:id/adjustments', 'bil.adjustment.apply', (a, t, q) => c.discounts.adjust(a, q.params.id, q.body));
    route('get', '/refunds', 'bil.invoice.read', (a, t, q) => c.read.list(a, 'refunds', q.query));
    route('post', '/payments/:id/refunds', 'bil.refund.request', (a, t, q) => c.refunds.request(a, q.params.id, q.body));
    route('post', '/refunds/:id/decision', 'bil.refund.approve', (a, t, q) => c.refunds.decide(a, q.params.id, q.body));
    route('post', '/refunds/:id/complete', 'bil.refund.complete', (a, t, q) => c.refunds.complete(a, q.params.id, q.body));
    route('post', '/refunds/:id/fail', 'bil.refund.approve', (a, t, q) => c.refunds.fail(a, q.params.id, q.body));
    route('get', '/reports/cashflow', 'bil.report.read', (a, t, q) => c.read.report(a, q.query));
    route('get', '/integration/invoices/:id/reconcile', 'bil.integration.manage', (a, t, q) => c.read.reconcile(a, q.params.id));
    route('get', '/integration/inbox', 'bil.integration.manage', (a, t, q) => c.read.list(a, 'inbox_events', q.query));
    route('post', '/integration/inbox/:id/retry', 'bil.integration.manage', (a, t, q) => c.charges.retry(a, q.params.id));
    route('get', '/integration/outbox', 'bil.integration.manage', (a, t, q) => c.read.list(a, 'outbox_events', q.query));
    route('post', '/integration/outbox/:id/retry', 'bil.integration.manage', (a, t, q) => c.integration.retryOutbox(a, q.params.id));
    if (c.diagnosticPriceKey) {
        const expected = Buffer.from(c.diagnosticPriceKey,'hex');
        app.post('/internal/s3/diagnostic-prices/check', express.json({limit:'16kb',strict:true,inflate:false}), async (q,r) => {
            r.set('Cache-Control','no-store');
            const supplied = q.get('x-shms-diagnostic-price-key') ?? '';
            check(/^[a-f0-9]{64}$/i.test(supplied) && timingSafeEqual(Buffer.from(supplied,'hex'),expected),'FORBIDDEN','Không được phép',403);
            check(q.is('application/json'),'UNSUPPORTED_MEDIA_TYPE','Cần application/json',415);
            const body = q.body as unknown;
            check(body && typeof body==='object' && !Array.isArray(body) && Object.keys(body).every(k=>['facilityId','serviceIds'].includes(k)),'INVALID_INPUT','Body không hợp lệ',400);
            const b=body as Record<string,unknown>;
            r.json({data:await c.pricing.checkDiagnosticPrices(b.facilityId,{serviceIds:b.serviceIds})});
        });
    }
    if(c.diagnosticCancellation)registerDiagnosticCancellation(app,c.diagnosticCancellation.store,c.diagnosticCancellation.clock);
    if(c.drugBilling)registerS5DrugInvoice(app,c.drugBilling.store,c.drugBilling.clock,c.drugBilling.key);
    app.use((_q, r) => r.status(404).json({ error: { code: 'ROUTE_NOT_FOUND' } }));
    const errors: ErrorRequestHandler = (e: unknown, _q, r, _next) => { if (e instanceof BillingError) {
        r.status(e.status).json({ error: { code: e.code, message: e.message } });
        return;
    } if (typeof e === 'object' && e !== null && 'type' in e && (e.type === 'entity.parse.failed' || e.type === 'entity.too.large')) {
        r.status(e.type === 'entity.too.large' ? 413 : 400).json({ error: { code: 'INVALID_BODY' } });
        return;
    } console.error('S6_REQUEST_FAILED', { name: e instanceof Error ? e.name : 'Unknown' }); r.status(503).json({ error: { code: 'BILLING_UNAVAILABLE', message: 'Chưa thể hoàn thành yêu cầu' } }); };
    app.use(errors);
    return app;
}
// SHMS Cashier Workspace patch: v1
// SHMS Billing Workspace B patch: v1
