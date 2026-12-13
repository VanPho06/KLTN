import type { Actor } from '../dto/contracts.js';
import type { BillingStore, Tables, Table } from '../ports/store.port.js';
import { BillingError, check } from '../../domain/errors.js';
import { InvoiceEntity } from '../../domain/entities/invoice.entity.js';
import { Money } from '../../domain/value-objects/money.vo.js';
import {dailyCashflow} from '../../domain/daily-cashflow.policy.js';
import { obj, id, instant } from '../validation/input.js';
import { required } from './common.js';
export class ReadUseCases {
    constructor(private readonly store: BillingStore) { }
    async displayReferences(a:Actor,token:string,table:'payments'|'refunds'|'discount_requests',raw:unknown){
      const b=obj(raw,['ids']);check(Array.isArray(b.ids)&&b.ids.length>0&&b.ids.length<=100,'INVALID_LIST','Danh sách tham chiếu không hợp lệ',400);const ids=b.ids.map(id);check(new Set(ids).size===ids.length,'INVALID_LIST','ID trùng',400);
      // Existing store enforces facility scope. Read the source records, not caller-supplied patient/account IDs.
      const refs=await this.store.read(a.facilityId,async s=>{
        const accounts=new Set<string>(),patients=new Set<string>(),invoices=new Map<string,{id:string;name:string;code:string}>();
        for(const sourceId of ids){const row=await s.get(table,sourceId);if(!row)continue;
          if('receivedBy'in row&&row.receivedBy)accounts.add(row.receivedBy);
          if('requestedBy'in row&&row.requestedBy)accounts.add(row.requestedBy);
          if('approvedBy'in row&&row.approvedBy)accounts.add(row.approvedBy);
          if('completedBy'in row&&typeof row.completedBy==='string')accounts.add(row.completedBy);
          if(!invoices.has(row.invoiceId)){const inv=await s.get('invoices',row.invoiceId);if(inv){patients.add(inv.patientId);invoices.set(inv.id,{id:inv.id,name:inv.invoiceNo,code:''});}}
        }
        return {patientIds:[...patients],staffIds:[...accounts],records:[...invoices.values()]};
      });
      // At most 3 account references per record. Split bounded internal batches without leaking raw identity IDs to the browser.
      const base=process.env.IAM_BASE_URL??'',key=process.env.IAM_S6_SHARED_KEY??'';
      const results:{patients:unknown[];staff:unknown[];records:typeof refs.records}={patients:[],staff:[],records:refs.records};
      for(let i=0;i<Math.max(refs.patientIds.length,refs.staffIds.length);i+=200){
        let r:Response;try{r=await fetch(new URL('/internal/s6/display-references',base),{method:'POST',headers:{Authorization:'Bearer '+token,'X-SHMS-Service-Key':key,'Content-Type':'application/json'},body:JSON.stringify({permission:'bil.invoice.read',facilityId:a.facilityId,patientIds:refs.patientIds.slice(i,i+200),staffIds:refs.staffIds.slice(i,i+200)}),redirect:'error',signal:AbortSignal.timeout(5000)});}catch{throw new BillingError('DISPLAY_REFERENCES_UNAVAILABLE','Chưa tra được tên từ S1',503);}
        check(r.ok,'DISPLAY_REFERENCES_UNAVAILABLE','Chưa tra được tên từ S1',503);const result=await r.json();check(Array.isArray(result?.data?.patients)&&Array.isArray(result?.data?.staff),'DISPLAY_REFERENCES_UNAVAILABLE','Phản hồi tra cứu không hợp lệ',503);results.patients.push(...result.data.patients);results.staff.push(...result.data.staff);
      }
      return results;
    }
    list<K extends Table>(a: Actor, table: K, query: unknown) {
        const b = obj(query, ['page', 'limit', 'visitId', 'patientId', 'invoiceId', 'status', 'invoiceNo', 'from', 'to', 'method']);
        const page = b.page === undefined ? 1 : Number(b.page), limit = b.limit === undefined ? 50 : Number(b.limit);
        check(Number.isInteger(page) && page >= 1 && page <= 2000 && Number.isInteger(limit) && limit >= 1 && limit <= 100, 'INVALID_PAGINATION', 'Phân trang không hợp lệ', 400);
        const allowed: Partial<Record<Table, string[]>> = { diagnostic_cancellations:['visitId','patientId','invoiceId','status'], charges: ['visitId', 'patientId', 'invoiceId', 'status'], invoices: ['visitId', 'patientId', 'status', 'invoiceNo'], payments: ['invoiceId'], refunds: ['invoiceId', 'status'], discount_requests: ['invoiceId', 'status'], payment_intents: ['invoiceId', 'status'], invoice_adjustments: ['invoiceId'], price_lists: ['status'], inbox_events: ['status'], outbox_events: ['status'] };
        const filter: Record<string, string> = {};
        let dates: {from:string;to:string;dateField:'createdAt'|'confirmedAt'} | undefined;
        if (b.from !== undefined || b.to !== undefined) {
            check(['invoices','payments','refunds'].includes(table),'INVALID_FILTER','Không hỗ trợ lọc ngày',400);
            const from = instant(b.from), to = instant(b.to);
            check(from < to && Date.parse(to)-Date.parse(from)<=92*86400000,'INVALID_REPORT_RANGE','Khoảng tối đa 92 ngày',400);
            dates = {from,to,dateField:table==='payments'?'confirmedAt':'createdAt'};
        }
        if (b.method !== undefined) {
            check(table==='payments' && typeof b.method==='string' && ['CASH','CARD','BANK_TRANSFER'].includes(b.method),'INVALID_FILTER','Phương thức không hợp lệ',400);
            filter.method = b.method;
        }
        for (const k of ['visitId', 'patientId', 'invoiceId', 'status', 'invoiceNo'])
            if (b[k] !== undefined) {
                check(allowed[table]?.includes(k), 'INVALID_FILTER', 'Bộ lọc không hỗ trợ', 400);
                if (k === 'status') {
                    check(typeof b[k] === 'string' && /^[A-Z_]{1,40}$/.test(b[k]), 'INVALID_STATUS', 'Trạng thái không hợp lệ', 400);
                    filter[k] = b[k];
                }
                else if (k === 'invoiceNo') {
                    check(typeof b[k] === 'string' && /^INV-[a-f0-9]{24}$/.test(b[k]), 'INVALID_INVOICE_NO', 'Số hóa đơn không hợp lệ', 400);
                    filter[k] = b[k];
                }
                else
                    filter[k] = id(b[k]);
            }
        return this.store.read(a.facilityId, async (s) => { const rows = await s.find(table, filter as Partial<Tables[K]>, { limit: limit + 1, offset: (page - 1) * limit, ...dates }); return { items: rows.slice(0, limit), page, limit, hasMore: rows.length > limit }; });
    }
    async cashierDashboard(a:Actor,query:unknown){obj(query,[]);const now=Date.now(),date=new Date(now+25200000).toISOString().slice(0,10),from=new Date(date+'T00:00:00+07:00').toISOString(),to=new Date(Date.parse(from)+86400000).toISOString();return this.store.read(a.facilityId,async s=>{
        const issued=await s.find('invoices',{status:'ISSUED'},{limit:10001});const partial=await s.find('invoices',{status:'PARTIALLY_PAID'},{limit:10001});const refunds=await s.find('refunds',{status:'REQUESTED'},{limit:10001});const approved=await s.find('refunds',{status:'APPROVED'},{limit:10001});const payments=await s.find('payments',{receivedBy:a.accountId,status:'CONFIRMED'},{limit:10001,from,to,dateField:'confirmedAt'});
        check([issued,partial,refunds,approved,payments].every(r=>r.length<=10000),'WORK_SUMMARY_TOO_LARGE');return{facilityId:a.facilityId,accountId:a.accountId,date,observedAt:new Date(now).toISOString(),issued:issued.length,partial:partial.length,requestedRefunds:refunds.length,approvedRefunds:approved.length,personalPaymentCount:payments.length,personalCollected:Money.sum(payments.map(x=>x.amount)).value};
    });}
    async workSummary(a:Actor){return this.store.read(a.facilityId,async s=>{
        const requested=await s.find('refunds',{status:'REQUESTED'},{limit:10001});
        const approved=await s.find('refunds',{status:'APPROVED'},{limit:10001});
        const discounts=await s.find('discount_requests',{status:'PENDING'},{limit:10001});
        const cancellations=await s.find('diagnostic_cancellations',{status:'WAITING_REFUND'},{limit:10001});
        const reconcile=await s.find('diagnostic_cancellations',{status:'RECONCILIATION_REQUIRED'},{limit:10001});
        check([requested,approved,discounts,cancellations,reconcile].every(r=>r.length<=10000),'WORK_SUMMARY_TOO_LARGE');
        return {requestedRefunds:requested.length,approvedRefunds:approved.length,pendingDiscounts:discounts.length,cancellations:cancellations.length,reconcile:reconcile.length};
    });}
    async counterQueue(a:Actor){return this.store.read(a.facilityId,async s=>{
        const charges=await s.find('charges',{status:'ACTIVE'},{limit:10001});
        const issued=await s.find('invoices',{status:'ISSUED'},{limit:10001});
        const partial=await s.find('invoices',{status:'PARTIALLY_PAID'},{limit:10001});
        const drafts=await s.find('invoices',{status:'DRAFT'},{limit:10001});
        check([charges,issued,partial,drafts].every(rows=>rows.length<=10000),'COUNTER_QUEUE_TOO_LARGE','Danh sách vượt giới hạn; dùng tra cứu lượt khám');
        const grouped=new Map<string,{visitId:string;patientId:string;unbilled:number;due:number;draftCount:number;partial:boolean;locked:boolean}>();
        const row=(visitId:string,patientId:string)=>{let v=grouped.get(visitId);if(!v){v={visitId,patientId,unbilled:0,due:0,draftCount:0,partial:false,locked:false};grouped.set(visitId,v);}check(v.patientId===patientId,'COUNTER_QUEUE_SCOPE_CONFLICT');return v;};
        for(const c of charges)if(c.invoiceId===null){const v=row(c.visitId,c.patientId);v.unbilled=Money.sum([v.unbilled,c.amount]).value;}
        for(const i of [...issued,...partial,...drafts]){const v=row(i.visitId,i.patientId);if(i.status==='DRAFT')v.draftCount++;else if(i.diagnosticCancellation||i.drugCancellationRequested)v.locked=true;else v.due=Money.sum([v.due,i.balanceDue]).value;if(i.status==='PARTIALLY_PAID')v.partial=true;}
        return [...grouped.values()];
    });}
    chargeDetail(a: Actor, rawId: unknown) { const cid = id(rawId); return this.store.read(a.facilityId, async (s) => required(await s.get('charges', cid))); }
    detail(a: Actor, rawId: unknown) { const iid = id(rawId); return this.store.read(a.facilityId, async (s) => required(await s.get('invoices', iid))); }
    receipt(a: Actor, rawId: unknown) { const pid = id(rawId); return this.store.read(a.facilityId, async (s) => { const p = required(await s.get('payments', pid)); const i = required(await s.get('invoices', p.invoiceId)); return { paymentNo: p.paymentNo, receiptNo:p.receiptNo??p.paymentNo, invoiceNo: i.invoiceNo, patientId: i.patientId, visitId: i.visitId, amount: p.amount, currency: p.currency, method: p.method, confirmedAt: p.confirmedAt, receivedBy: p.receivedBy, reference: p.reference }; }); }
    async reconcile(a: Actor, rawId: unknown) { const iid = id(rawId); return this.store.read(a.facilityId, async (s) => { const invoice = required(await s.get('invoices', iid)); const payments = await s.find('payments', { invoiceId: iid }, { limit: 10001 }); const refunds = await s.find('refunds', { invoiceId: iid, status: 'COMPLETED' }, { limit: 10001 }); const discounts = await s.find('discount_requests', { invoiceId: iid, status: 'APPLIED' }, { limit: 10001 }); const adjustments = await s.find('invoice_adjustments', { invoiceId: iid, status: 'APPLIED' }, { limit: 10001 }); check([payments, refunds, discounts, adjustments].every(rows => rows.length <= 10000), 'RECONCILIATION_TOO_LARGE'); const collected = Money.sum(payments.map(x => x.amount)).value, refunded = Money.sum(refunds.map(x => x.amount)).value, discount = Money.sum(discounts.map(x => x.calculatedAmount)).value, adjustment = Money.sum(adjustments.map(x => x.amount), true).value; const mismatches: string[] = []; for (const [k, v] of [['collectedAmount', collected], ['refundedAmount', refunded], ['discountTotal', discount], ['adjustmentTotal', adjustment]] as const)
        if (invoice[k] !== v)
            mismatches.push(k); try {
        const calc = InvoiceEntity.recalculate(invoice);
        for (const k of ['grossTotal', 'netTotal', 'balanceDue', 'status'] as const)
            if (calc[k] !== invoice[k])
                mismatches.push(k);
    }
    catch {
        mismatches.push('INVOICE_INVARIANT_INVALID');
    } if (invoice.status !== 'CANCELLED')
        for (const item of invoice.items) {
            const charge = await s.get('charges', item.chargeId);
            if (!charge || charge.invoiceId !== invoice.id || charge.amount !== item.amount || charge.status !== (invoice.diagnosticCredits?.some(c=>c.chargeId===item.chargeId)?'VOIDED':'INVOICED'))
                mismatches.push('CHARGE_BINDING:' + item.chargeId);
        } return { invoiceId: iid, consistent: mismatches.length === 0, mismatches, computed: { collected, refunded, discount, adjustment } }; }); }
    async report(a: Actor, query: unknown) { const b = obj(query, ['from', 'to']); const from = instant(b.from), to = instant(b.to); check(from < to && Date.parse(to) - Date.parse(from) <= 92 * 86400000, 'INVALID_REPORT_RANGE', 'Khoảng tối đa 92 ngày', 400); return this.store.read(a.facilityId, async (s) => { const payments = await s.find('payments', {}, { limit: 10001, from, to, dateField: 'confirmedAt' }); const refunds = await s.find('refunds', { status: 'COMPLETED' }, { limit: 10001, from, to, dateField: 'completedAt' }); const invoices = await s.find('invoices', {}, { limit: 10001 }); check(payments.length <= 10000 && refunds.length <= 10000 && invoices.length <= 10000, 'REPORT_TOO_LARGE', 'Thu hẹp khoảng hoặc dùng báo cáo tổng hợp'); const collected = Money.sum(payments.map(p => p.amount)).value, refunded = Money.sum(refunds.map(r => r.amount)).value; const balanceDue = Money.sum(invoices.filter(i => i.status === 'ISSUED' || i.status === 'PARTIALLY_PAID').map(i => i.balanceDue)).value; const services = new Map<string, {
        serviceId: string;
        description: string;
        grossBilled: number;
    }>(); for (const i of invoices) {
        if (i.status === 'DRAFT' || i.status === 'CANCELLED' || !i.issuedAt || i.issuedAt < from || i.issuedAt >= to)
            continue;
        for (const item of i.items) {
            const prev = services.get(item.serviceId);
            services.set(item.serviceId, { serviceId: item.serviceId, description: item.descriptionSnapshot, grossBilled: Money.sum([prev?.grossBilled ?? 0, item.amount]).value });
        }
    } return { dailyCashflow:dailyCashflow(from,to,payments,refunds), grossBilledByService: [...services.values()], from, to, currency: 'VND', collected, refunded, netCash: Money.sum([collected, -refunded], true).value, balanceDueCurrent: balanceDue, paymentCount: payments.length, refundCount: refunds.length, refundByMethod:['CASH','CARD','BANK_TRANSFER','UNKNOWN'].map(method=>({method,amount:Money.sum(refunds.filter(r=>(r.refundMethod??'UNKNOWN')===method).map(r=>r.amount)).value})), byMethod: ['CASH', 'CARD', 'BANK_TRANSFER'].map(method => ({ method, amount: Money.sum(payments.filter(p => p.method === method).map(p => p.amount)).value })) }; }); }
}
// SHMS Billing Workspace B patch: v1
