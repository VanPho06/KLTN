import type { Actor,VisitRef } from '../dto/contracts.js';
import type { BillingStore,Table,Tables } from '../ports/store.port.js';
import { check } from '../../domain/errors.js';
import { Money } from '../../domain/value-objects/money.vo.js';
import { summarizeVisitFinancial,type LedgerEvidence } from '../../domain/visit-financial-summary.policy.js';
import { selectVisitFinancialScope } from '../../domain/visit-financial-scope.policy.js';

/** Reads a single authoritative S6 snapshot. S2 visit identity is obtained by the caller's authenticated directory. */
export async function readVisitFinancialSummary(store:BillingStore,a:Pick<Actor,'facilityId'>,v:VisitRef,includeSourceEvidence=false,financialScope:'ALL'|'VISIT'='ALL'){
  check(v.facilityId===a.facilityId,'NOT_FOUND','Không tìm thấy lượt khám trong cơ sở',404);
  return store.read(a.facilityId,async s=>{
    let budget=8000;
    const read=async<K extends Table>(table:K,where:Partial<Tables[K]>,cap:number)=>{
      const rows=await s.find(table,where,{limit:cap+1});
      budget-=rows.length;check(rows.length<=cap&&budget>=0,'VISIT_FINANCIAL_LIMIT','Dữ liệu vượt giới hạn đối soát; không trả số liệu thiếu');
      check(rows.every(x=>x.facilityId===a.facilityId)&&new Set(rows.map(x=>x.id)).size===rows.length,'VISIT_FINANCIAL_SCOPE','Dữ liệu tài chính không nhất quán');return rows;
    };
    const allCharges=await read('charges',{visitId:v.id},1000);
    const allInvoices=await read('invoices',{visitId:v.id},100);
    const cancellations=await read('diagnostic_cancellations',{visitId:v.id},1000);
    check([...allCharges,...allInvoices,...cancellations].every(x=>x.visitId===v.id&&x.patientId===v.patientId),'VISIT_FINANCIAL_SCOPE','Nguồn tài chính không khớp bệnh nhân');
    const {charges,invoices}=financialScope==='VISIT'?selectVisitFinancialScope(allCharges,allInvoices):{charges:allCharges,invoices:allInvoices};
    const events=await s.find('inbox_events',{}, {diagnosticVisitId:v.id,limit:1001});
    check(events.length<=1000,'VISIT_FINANCIAL_LIMIT','Quá giới hạn sự kiện CLS');
    check(events.every(x=>x.facilityId===a.facilityId&&x.batch.facilityId===a.facilityId&&x.batch.visitId===v.id&&x.batch.patientId===v.patientId&&x.batch.sourceType==='DIAGNOSTIC'),'VISIT_FINANCIAL_SCOPE','Nguồn CLS không khớp bệnh nhân');
    const sourceConflict=events.some(e=>e.status==='PROCESSED'&&e.batch.items.some(item=>{
      const c=charges.find(x=>x.sourceType==='DIAGNOSTIC'&&x.sourceId===e.batch.sourceId&&x.sourceLineId===item.sourceLineId&&x.serviceId===item.serviceId&&x.quantity===item.quantity);
      const x=cancellations.find(x=>x.sourceId===e.batch.sourceId&&x.sourceLineId===item.sourceLineId&&x.serviceId===item.serviceId&&x.status==='COMPLETED');
      return !c&&!x;
    }));
    const ledger:LedgerEvidence[]=[];
    for(const i of invoices){
      const payments=await read('payments',{invoiceId:i.id},1000);
      const refunds=await read('refunds',{invoiceId:i.id},1000);
      const discounts=await read('discount_requests',{invoiceId:i.id},1000);
      const adjustments=await read('invoice_adjustments',{invoiceId:i.id},1000);
      const intents=await read('payment_intents',{invoiceId:i.id},1000);
      const consistent=[...payments,...refunds,...discounts,...adjustments,...intents].every(x=>x.invoiceId===i.id)
        &&payments.every(x=>x.status==='CONFIRMED'&&x.currency==='VND'&&Number.isSafeInteger(x.amount)&&x.amount>0)
        &&refunds.every(x=>x.currency==='VND'&&Number.isSafeInteger(x.amount)&&x.amount>0&&payments.some(p=>p.id===x.paymentId))
        &&payments.every(p=>Money.sum(refunds.filter(x=>x.paymentId===p.id&&x.status==='COMPLETED').map(x=>x.amount)).value<=p.amount);
      ledger.push({invoiceId:i.id,consistent,collected:Money.sum(payments.map(x=>x.amount)).value,
        refunded:Money.sum(refunds.filter(x=>x.status==='COMPLETED').map(x=>x.amount)).value,
        discount:Money.sum(discounts.filter(x=>x.status==='APPLIED').map(x=>x.calculatedAmount)).value,
        adjustment:Money.sum(adjustments.filter(x=>x.status==='APPLIED').map(x=>x.amount),true).value,
        pendingRefunds:refunds.filter(x=>['REQUESTED','APPROVED','PROCESSING'].includes(x.status)).length,
        pendingDiscounts:discounts.filter(x=>['PENDING','APPROVED'].includes(x.status)).length,
        openIntents:intents.filter(x=>['CREATED','PENDING'].includes(x.status)).length});
    }
    const result=summarizeVisitFinancial({facilityId:a.facilityId,visitId:v.id,expectedPatientId:v.patientId,charges,invoices,ledger,cancellations,pendingDiagnosticEvents:events.filter(x=>x.status!=='PROCESSED').length,sourceConflict});
    return {...result,financialScope,checkedAt:new Date().toISOString(),visitStatus:v.status,scope:'S6_SNAPSHOT_ONLY' as const,
      ...(includeSourceEvidence?{sourceEvidence:{charges:charges.map(c=>({id:c.id,sourceType:c.sourceType,sourceId:c.sourceId,sourceLineId:c.sourceLineId,serviceId:c.serviceId,status:c.status,invoiceId:c.invoiceId,amount:c.amount})),invoices:invoices.map(i=>({id:i.id,status:i.status,balanceDue:i.balanceDue,netTotal:i.netTotal,collectedAmount:i.collectedAmount,refundedAmount:i.refundedAmount})),cancellations:cancellations.map(x=>({sourceId:x.sourceId,sourceLineId:x.sourceLineId,serviceId:x.serviceId,status:x.status}))}}:{})};
  });
}
