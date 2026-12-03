import type { BillingStore,BillingSession,ClockIds,DiagnosticCancellationSettlement } from '../ports/store.port.js';
import type { Invoice } from '../../domain/entities/invoice.entity.js';
import type { Refund } from '../../domain/entities/refund.entity.js';
import { InvoiceEntity } from '../../domain/entities/invoice.entity.js';
import { RefundEntity } from '../../domain/entities/refund.entity.js';
import type { Adjustment } from '../../domain/entities/discount.entity.js';
import { BillingError,check } from '../../domain/errors.js';
import { planCancellation, remainingRefund } from '../../domain/diagnostic-cancellation.policy.js';
import { parseProof, proofMatches, type CancellationProof } from '../../domain/diagnostic-cancellation.contract.js';
import { audit, base, changed, required, settlement } from './common.js';
const response=(row:DiagnosticCancellationSettlement)=>({cancellationId:row.id,status:row.status,invoiceId:row.invoiceId,requestedAmount:row.requestedAmount,refundedAmount:row.refundedAmount,lastError:row.lastError});
const actor=(p:CancellationProof)=>({facilityId:p.facilityId,accountId:p.actorId,staffId:p.doctorId,permission:'bil.integration.manage' as const});
async function evidence(s:BillingSession,i:Invoice){
 const payments=await s.find('payments',{invoiceId:i.id},{limit:10001});
 const refunds=await s.find('refunds',{invoiceId:i.id},{limit:10001});
 const discounts=await s.find('discount_requests',{invoiceId:i.id},{limit:10001});
 const adjustments=await s.find('invoice_adjustments',{invoiceId:i.id},{limit:10001});
 check([payments,refunds,discounts,adjustments].every(x=>x.length<=10000),'CANCELLATION_SCAN_LIMIT');
 check(payments.every(p=>p.status==='CONFIRMED'&&p.amount>0)&&payments.reduce((n,p)=>n+p.amount,0)===i.collectedAmount&&refunds.filter(r=>r.status==='COMPLETED').reduce((n,r)=>n+r.amount,0)===i.refundedAmount&&refunds.every(r=>payments.some(p=>p.id===r.paymentId))&&discounts.filter(d=>d.status==='APPLIED').reduce((n,d)=>n+d.calculatedAmount,0)===i.discountTotal&&adjustments.filter(d=>d.status==='APPLIED').reduce((n,d)=>n+d.amount,0)===i.adjustmentTotal,'CANCELLATION_EVIDENCE_INVALID');
 return {payments,refunds,discounts,adjustments};
}
// Called in the same transaction as the final refund or a zero-refund cancellation.
async function finalizeCredit(s:BillingSession,c:ClockIds,i:Invoice,row:DiagnosticCancellationSettlement,refundedAmount:number){
 const p=i.diagnosticCancellation;check(p&&p.cancellationId===row.id&&p.chargeId===row.chargeId&&row.invoiceId===i.id&&p.requestedAmount===row.requestedAmount&&p.amount===row.amount,'CANCELLATION_BINDING_INVALID');
 const credits=[...(i.diagnosticCredits??[]),{cancellationId:row.id,chargeId:p.chargeId,amount:p.amount,refundedAmount:row.requestedAmount}];
 check(new Set(credits.map(x=>x.chargeId)).size===credits.length,'CANCELLATION_DUPLICATE');
 const allCancelled=credits.length===i.items.length;
 const next=InvoiceEntity.recalculate({...i,diagnosticCredits:credits,diagnosticCancellation:null,adjustmentTotal:i.adjustmentTotal-p.amount,refundedAmount,status:allCancelled?'CANCELLED':i.status});
 check(!allCancelled||next.netTotal===0&&next.collectedAmount===next.refundedAmount,'CANCELLATION_BALANCE_INVALID');
 if(p.amount>0){const adj:Adjustment={...base(i.facilityId,c),adjustmentNo:'ADJ-'+c.id(),invoiceId:i.id,adjustmentType:'CREDIT',amount:-p.amount,reason:row.reason,sourceType:'DIAGNOSTIC_CANCELLATION',sourceId:null,diagnosticCancellationId:row.id,createdBy:row.actorId,approvedBy:row.actorId,status:'APPLIED',occurredAt:c.now(),idempotencyKey:'cls-cancel:'+row.id};await s.insert('invoice_adjustments',adj);}
 const charge=required(await s.get('charges',p.chargeId));check(charge.invoiceId===i.id&&charge.sourceType==='DIAGNOSTIC'&&charge.sourceId===row.sourceId&&charge.sourceLineId===row.sourceLineId&&charge.status==='INVOICED','CANCELLATION_CHARGE_INVALID');
 await s.replace('charges',changed({...charge,status:'VOIDED' as const},c),charge.version);
 await s.replace('diagnostic_cancellations',changed({...row,status:'COMPLETED' as const,refundedAmount:row.requestedAmount,lastError:null},c),row.version);
 // Cancellation credits may settle retained services. Require an actual prior positive payment for active CLS.
 if(!p.wasPaid&&i.status!=='PAID'&&next.status==='PAID'){
   const payments=await s.find('payments',{invoiceId:i.id},{limit:10001});check(payments.length<=10000,'CANCELLATION_SCAN_LIMIT');
   const payment=payments.find(p=>p.status==='CONFIRMED'&&p.amount>0);
   await settlement(s,c,i,next,payment?.id??null);
 }
 await audit(s,{facilityId:i.facilityId,accountId:row.actorId,staffId:row.actorId,permission:'bil.integration.manage'},c,'DIAGNOSTIC_CANCELLATION_SETTLED',row.id);
 return next;
}
async function freeze(s:BillingSession,c:ClockIds,i:Invoice,row:DiagnosticCancellationSettlement,error:string){
 const next=changed({...i,diagnosticCancellation:{cancellationId:row.id,chargeId:row.chargeId!,amount:0,requestedAmount:0,refundedAmount:0,wasPaid:i.status==='PAID',status:'RECONCILIATION_REQUIRED' as const}},c);
 await s.replace('invoices',next,i.version);
 const updated=changed({...row,status:'RECONCILIATION_REQUIRED' as const,lastError:error},c);await s.replace('diagnostic_cancellations',updated,row.version);return response(updated);
}
export class DiagnosticCancellationUseCase {
 constructor(private readonly store:BillingStore,private readonly c:ClockIds){}
 async execute(raw:unknown,key:unknown){
   const envelope=raw as {proof?:unknown;mac?:unknown};let p:CancellationProof;
   try{if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==2)throw Error('body');p=parseProof(envelope.proof);}catch{check(false,'INVALID_CANCELLATION_PROOF','Bằng chứng hủy không hợp lệ',400);throw Error('unreachable');}
   check(proofMatches(p,key,envelope.mac),'INVALID_CANCELLATION_PROOF','Không xác thực được bằng chứng hủy S4',403);
   return this.store.write(p.facilityId,async s=>{
     let row=await s.get('diagnostic_cancellations',p.cancellationId);
     if(row){check(row.proofHash===this.c.hash(p)&&row.sourceId===p.orderId&&row.sourceLineId===p.orderItemId,'CANCELLATION_CONFLICT');if(row.status!=='RECONCILIATION_REQUIRED')return response(row);}
     const ch=(await s.find('charges',{sourceType:'DIAGNOSTIC',sourceId:p.orderId,sourceLineId:p.orderItemId},{limit:1}))[0];
     if(ch)check(ch.patientId===p.patientId&&ch.visitId===p.visitId&&ch.serviceId===p.serviceId,'CANCELLATION_CHARGE_INVALID');
     if(!row){row={...base(p.facilityId,this.c),id:p.cancellationId,sourceId:p.orderId,sourceLineId:p.orderItemId,patientId:p.patientId,visitId:p.visitId,serviceId:p.serviceId,chargeId:ch?.id??null,invoiceId:ch?.invoiceId??null,actorId:p.actorId,reason:p.reason,proofHash:this.c.hash(p),status:'RECONCILIATION_REQUIRED',amount:0,requestedAmount:0,refundedAmount:0,lastError:null};await s.insert('diagnostic_cancellations',row);await audit(s,actor(p),this.c,'DIAGNOSTIC_CANCELLATION_RECEIVED',row.id);}
     if(!ch||ch.status==='ACTIVE'&&ch.invoiceId===null){
       if(ch)await s.replace('charges',changed({...ch,status:'VOIDED' as const},this.c),ch.version);
       const done=changed({...row,chargeId:ch?.id??null,invoiceId:null,amount:ch?.amount??0,status:'COMPLETED' as const,lastError:null},this.c);await s.replace('diagnostic_cancellations',done,row.version);await audit(s,actor(p),this.c,'DIAGNOSTIC_CANCELLATION_SETTLED',row.id);return response(done);
     }
     check(ch.status==='INVOICED'&&ch.invoiceId&&row.invoiceId===ch.invoiceId&&row.chargeId===ch.id,'CANCELLATION_CHARGE_INVALID');
     const i=required(await s.get('invoices',ch.invoiceId));check(i.patientId===p.patientId&&i.visitId===p.visitId&&i.items.some(x=>x.chargeId===ch.id&&x.sourceType==='DIAGNOSTIC'&&x.sourceId===p.orderId&&x.sourceLineId===p.orderItemId&&x.amount===ch.amount),'CANCELLATION_INVOICE_INVALID');
     if(i.diagnosticCancellation&&i.diagnosticCancellation.cancellationId!==row.id){
       // Do not mutate an invoice with a different active cancellation. Retry this receipt after that obligation is settled.
       const next=changed({...row,lastError:'ANOTHER_CANCELLATION_PENDING'},this.c);await s.replace('diagnostic_cancellations',next,row.version);return response(next);
     }
     let ev;try{ev=await evidence(s,i);}catch(e){if(e instanceof BillingError)return freeze(s,this.c,i,row,e.code);throw e;}
     const intents=await s.find('payment_intents',{invoiceId:i.id},{limit:10001});check(intents.length<=10000,'CANCELLATION_SCAN_LIMIT');
     if(intents.some(x=>['CREATED','PENDING'].includes(x.status)))return freeze(s,this.c,i,row,'PAYMENT_INTENT_OPEN');
     if(ev.refunds.some(r=>['REQUESTED','APPROVED','PROCESSING'].includes(r.status))||ev.discounts.some(d=>d.status==='PENDING'))return freeze(s,this.c,i,row,'PENDING_FINANCIAL_DECISION');
     if(i.status==='DRAFT'){
       if(i.collectedAmount||i.refundedAmount||i.discountTotal||i.adjustmentTotal)return freeze(s,this.c,i,row,'DRAFT_RECONCILIATION_REQUIRED');
       await s.replace('invoices',changed({...i,status:'CANCELLED' as const,diagnosticCancellation:null},this.c),i.version);
       for(const item of i.items){const line=required(await s.get('charges',item.chargeId));check(line.invoiceId===i.id&&line.status==='INVOICED','CANCELLATION_CHARGE_INVALID');await s.replace('charges',changed({...line,invoiceId:line.id===ch.id?i.id:null,status:line.id===ch.id?'VOIDED' as const:'ACTIVE' as const},this.c),line.version);}
       const done=changed({...row,amount:ch.amount,status:'COMPLETED' as const,lastError:null},this.c);await s.replace('diagnostic_cancellations',done,row.version);await audit(s,actor(p),this.c,'DIAGNOSTIC_DRAFT_CANCELLED',i.id);return response(done);
     }
     check(['ISSUED','PARTIALLY_PAID','PAID'].includes(i.status),'CANCELLATION_INVOICE_INVALID');
     const priorCredits=i.diagnosticCredits??[];
     if(ev.adjustments.some(a=>a.sourceType!=='DIAGNOSTIC_CANCELLATION'||!priorCredits.some(c=>c.cancellationId===a.diagnosticCancellationId&&-a.amount===c.amount))||ev.refunds.some(r=>r.status==='COMPLETED'&&!priorCredits.some(c=>c.cancellationId===r.diagnosticCancellationId))||priorCredits.some(c=>ev.refunds.filter(r=>r.status==='COMPLETED'&&r.diagnosticCancellationId===c.cancellationId).reduce((n,r)=>n+r.amount,0)!==c.refundedAmount||(c.amount>0&&ev.adjustments.filter(a=>a.diagnosticCancellationId===c.cancellationId&&a.status==='APPLIED'&&a.amount===-c.amount).length!==1)))return freeze(s,this.c,i,row,'LEGACY_FINANCIAL_HISTORY');
     let plan;try{plan=planCancellation({...i,diagnosticCancellation:null},ch.id);}catch(e){return freeze(s,this.c,i,row,e instanceof Error?e.message:'CANCELLATION_RECONCILIATION_REQUIRED');}
     const pending={cancellationId:row.id,chargeId:ch.id,amount:plan.amount,requestedAmount:plan.requiredRefund,refundedAmount:0,wasPaid:i.status==='PAID',status:'WAITING_REFUND' as const};
     const nextRow=changed({...row,amount:plan.amount,requestedAmount:plan.requiredRefund,status:'WAITING_REFUND' as const,lastError:null},this.c);
     await s.replace('diagnostic_cancellations',nextRow,row.version);
     const prepared={...i,diagnosticCancellation:pending};
     if(!plan.requiredRefund){const next=await finalizeCredit(s,this.c,prepared,nextRow,i.refundedAmount);await s.replace('invoices',changed(next,this.c),i.version);return response({...nextRow,status:'COMPLETED'});}
     await s.replace('invoices',changed(prepared,this.c),i.version);return response(nextRow);
   });
 }
}
export async function assertNoDiagnosticCancellation(s:BillingSession,invoiceId:string){
 const rows=await s.find('diagnostic_cancellations',{invoiceId},{limit:501});
 check(rows.length<=500&&!rows.some(r=>r.status!=='COMPLETED'),'DIAGNOSTIC_CANCELLATION_LOCKED','Còn dịch vụ CLS đang xử lý hủy');
}
export async function validateCancellationRefund(s:BillingSession,i:Invoice,cancellationId:string|undefined,amount:number,excludeId?:string){
 if(!i.diagnosticCancellation){check(cancellationId===undefined,'CANCELLATION_REFUND_NOT_AVAILABLE');await assertNoDiagnosticCancellation(s,i.id);InvoiceEntity.assertRefundable(i);return;}
 const p=i.diagnosticCancellation;
 check(cancellationId===p.cancellationId&&p.status==='WAITING_REFUND','CANCELLATION_REFUND_NOT_AVAILABLE','Chỉ hoàn đúng nghĩa vụ hủy CLS');
 const row=required(await s.get('diagnostic_cancellations',p.cancellationId));
 check(row.invoiceId===i.id&&row.chargeId===p.chargeId&&row.status==='WAITING_REFUND'&&row.requestedAmount===p.requestedAmount&&row.refundedAmount===p.refundedAmount&&row.amount===p.amount,'CANCELLATION_BINDING_INVALID');
 const rows=await s.find('refunds',{invoiceId:i.id},{limit:10001});check(rows.length<=10000,'REFUND_SCAN_LIMIT');
 const mine=rows.filter(r=>r.diagnosticCancellationId===p.cancellationId);
 check(mine.filter(r=>r.status==='COMPLETED').reduce((n,r)=>n+r.amount,0)===p.refundedAmount,'CANCELLATION_REFUND_EVIDENCE_INVALID');
 const held=mine.filter(r=>r.id!==excludeId&&RefundEntity.holds(r)).reduce((n,r)=>n+r.amount,0);
 let available=0;try{available=remainingRefund(p,held);}catch{check(false,'CANCELLATION_REFUND_LIMIT');}
 check(amount>0&&amount<=available,'CANCELLATION_REFUND_LIMIT','Số tiền hoàn vượt nghĩa vụ của dịch vụ đã hủy');
}
export async function applyCancellationRefund(s:BillingSession,c:ClockIds,i:Invoice,r:Refund){
 if(!r.diagnosticCancellationId)return InvoiceEntity.refund(i,r.amount);
 await validateCancellationRefund(s,i,r.diagnosticCancellationId,r.amount,r.id);
 const p=i.diagnosticCancellation!,row=required(await s.get('diagnostic_cancellations',p.cancellationId));
 const done=p.refundedAmount+r.amount,total=i.refundedAmount+r.amount;
 if(done===p.requestedAmount)return finalizeCredit(s,c,i,row,total);
 await s.replace('diagnostic_cancellations',changed({...row,refundedAmount:done},c),row.version);
 return InvoiceEntity.recalculate({...i,refundedAmount:total,diagnosticCancellation:{...p,refundedAmount:done}});
}
