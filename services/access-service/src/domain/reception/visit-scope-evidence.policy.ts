import type { Binding, Clinical, Diagnostics, Finance, Charge } from './visit-completion-evidence.protocol.js';
/** Only clinical/exam/diagnostic obligations. A snapshot never authorizes a CLOSED mutation. */
export function reconcileVisit(b:Binding,c:Clinical,d:Diagnostics,f:Finance){
 const S3=new Set(c.blockers),S4=new Set(d.blockers),S6=new Set(f.blockers);
 const key=(x:string,y:string)=>x+':'+y;
 const orders=new Map(c.orders.map(x=>[x.orderId,x]));
 const expected=new Map(c.orders.flatMap(o=>o.items.map(i=>[key(o.orderId,i.itemId),{...i,orderId:o.orderId}] as const)));
 const tasks=new Map(d.tasks.map(t=>[key(t.orderId,t.itemId),t]));
 const invoices=new Map(f.invoices.map(i=>[i.id,i]));
 const diagCharges=new Map<string,Charge[]>();
 for(const ch of f.charges){
  if(ch.sourceType==='DIAGNOSTIC'){const k=key(ch.sourceId,ch.sourceLineId??'');diagCharges.set(k,[...(diagCharges.get(k)??[]),ch]);}
  else if(ch.sourceType==='DRUG')S6.add('FINANCIAL_SCOPE_MISMATCH');
  else if(ch.sourceType!=='EXAM')S6.add('UNSUPPORTED_CHARGE_SOURCE');
 }
 const paid=(ch:Charge|undefined)=>!!ch&&ch.status==='INVOICED'&&ch.invoiceId!==null&&invoices.get(ch.invoiceId)?.status==='PAID'&&invoices.get(ch.invoiceId)?.balanceDue===0;
 const exam=f.charges.filter(x=>x.sourceType==='EXAM');if(exam.length!==1||exam[0]?.sourceId!==b.visitId||exam[0]?.sourceLineId!==null||exam[0]?.serviceId!==b.serviceId||!paid(exam[0]))S6.add('EXAM_SETTLEMENT_UNVERIFIED');
 if(!f.financialReady)S6.add('FINANCIAL_NOT_READY');
 if(d.orders.length!==c.orders.length||d.orders.some(o=>orders.get(o.orderId)?.contentHash!==o.contentHash))S4.add('ORDER_SOURCE_MISMATCH');
 for(const [k,i] of expected){
  const t=tasks.get(k),ch=diagCharges.get(k)??[],cancel=f.cancellations.find(x=>x.sourceId===i.orderId&&x.sourceLineId===i.itemId);
  if(i.resolution==='PENDING')S3.add('DIAGNOSTIC_RESULT_PENDING');
  if(!t||t.serviceId!==i.serviceId){S4.add('DIAGNOSTIC_TASK_MISSING_OR_WRONG');continue;}
  if(i.resolution==='RELEASED'){
   if(t.status!=='RELEASED'||!i.resultVersionId||!i.resultHash||t.resultVersionId!==i.resultVersionId||t.resultHash!==i.resultHash||t.cancellationId!==null)S4.add('DIAGNOSTIC_RESULT_VERSION_MISMATCH');
   if(t.requiresPayment?t.paymentStatus!=='VERIFIED':!['VERIFIED','NOT_REQUIRED'].includes(t.paymentStatus))S4.add('DIAGNOSTIC_PAYMENT_UNVERIFIED');
   if(ch.length!==1||ch[0]?.serviceId!==i.serviceId||!paid(ch[0])||cancel)S6.add('DIAGNOSTIC_SETTLEMENT_UNVERIFIED');
  }else if(i.resolution==='CANCELLED'){
   if(t.status!=='CANCELLED'||!i.cancellationId||i.cancellationId!==t.cancellationId||t.resultVersionId!==null)S4.add('DIAGNOSTIC_CANCELLATION_MISMATCH');
   if(i.settlementStatus!=='COMPLETED')S3.add('CANCELLATION_SETTLEMENT_NOT_SYNCED');
   if(cancel?.status!=='COMPLETED'||cancel.serviceId!==i.serviceId||ch.length>1||ch.some(x=>x.serviceId!==i.serviceId||x.status!=='VOIDED'))S6.add('DIAGNOSTIC_CANCELLATION_UNSETTLED');
  }
 }
 if(d.tasks.some(t=>!expected.has(key(t.orderId,t.itemId))))S4.add('UNEXPECTED_DIAGNOSTIC_TASK');
 if([...diagCharges.keys()].some(k=>!expected.has(k))||f.cancellations.some(x=>!expected.has(key(x.sourceId,x.sourceLineId))))S6.add('UNEXPECTED_DIAGNOSTIC_SOURCE');
 for(const r of c.prescriptions){
  if(r.status==='DRAFT'&&r.itemCount>0)S3.add('PRESCRIPTION_DRAFT_PENDING');
  if(r.status==='SIGNED'&&(r.demoOnly||!r.contentHash||r.itemCount===0))S3.add('PRESCRIPTION_NOT_PRODUCTION_ELIGIBLE');
 }
 return {S3:[...S3].sort(),S4:[...S4].sort(),S6:[...S6].sort()};
}
