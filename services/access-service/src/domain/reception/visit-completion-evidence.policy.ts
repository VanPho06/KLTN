import type { Binding,Clinical,Diagnostics,Pharmacy,Finance,Charge } from './visit-completion-evidence.protocol.js';
/** A read-only reconciliation. Even zero blockers is NOT permission to mutate CLOSED. */
export function reconcile(b:Binding,c:Clinical,d:Diagnostics,p:Pharmacy,f:Finance){
 const S3=new Set(c.blockers),S4=new Set(d.blockers),S5=new Set(p.blockers),S6=new Set(f.blockers);
 const key=(x:string,y:string)=>x+':'+y;
 const orders=new Map(c.orders.map(x=>[x.orderId,x]));
 const expected=new Map(c.orders.flatMap(o=>o.items.map(i=>[key(o.orderId,i.itemId),{...i,orderId:o.orderId}] as const)));
 const tasks=new Map(d.tasks.map(t=>[key(t.orderId,t.itemId),t]));
 const invoices=new Map(f.invoices.map(i=>[i.id,i]));
 const rx=new Map(c.prescriptions.map(r=>[r.id,r]));
 const reservations=new Map(p.reservations.map(r=>[r.id,r]));
 const diagCharges=new Map<string,Charge[]>();
 const drugCharges=new Map<string,Charge[]>();
 for(const ch of f.charges){if(ch.sourceType==='DIAGNOSTIC'){const k=key(ch.sourceId,ch.sourceLineId??'');diagCharges.set(k,[...(diagCharges.get(k)??[]),ch]);}else if(ch.sourceType==='DRUG'){drugCharges.set(ch.sourceId,[...(drugCharges.get(ch.sourceId)??[]),ch]);}else if(ch.sourceType!=='EXAM')S6.add('UNSUPPORTED_CHARGE_SOURCE');}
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
 for(const r of p.reservations){
  const source=rx.get(r.prescriptionId);
  if(!source||source.contentHash!==r.contentHash||source.status==='DRAFT'||source.demoOnly)S5.add('RESERVATION_SOURCE_MISMATCH');
  if(r.status==='RELEASED'){
   if(r.partial||!(r.billingState===null||r.billingState==='CANCELLED'))S5.add('RESERVATION_RELEASE_NOT_FINAL');
   const ch=drugCharges.get(r.id)??[];
   if(r.invoiceId===null?(ch.length!==0||r.billingState!==null):(r.billingState!=='CANCELLED'||invoices.get(r.invoiceId)?.status!=='CANCELLED'||ch.length===0||ch.some(x=>x.status!=='VOIDED'||x.invoiceId!==r.invoiceId)))S6.add('DRUG_CANCELLATION_UNSETTLED');
  }else if(r.status==='DISPENSED'){
   if(source?.status!=='SIGNED'||source.version!==r.prescriptionVersion||r.billingState!=='PAID'||r.s3Sync!=='DONE'||source.fenceStatus!=='DISPENSED'||source.fenceReservationId!==r.id||source.fenceHash!==r.contentHash)S5.add('DISPENSE_PROOF_UNVERIFIED');
   const ch=drugCharges.get(r.id)??[],inv=r.invoiceId?invoices.get(r.invoiceId):undefined;
   if(!inv||inv.status!=='PAID'||inv.balanceDue!==0||inv.refundedAmount!==0||r.quote.length===0||ch.length!==r.quote.length||r.quote.some(q=>ch.filter(x=>x.serviceId===q.drugId&&x.sourceLineId===q.drugId&&x.amount===q.amount&&x.invoiceId===r.invoiceId&&paid(x)).length!==1)||inv.netTotal!==r.quote.reduce((n,q)=>n+q.amount,0)||inv.collectedAmount!==inv.netTotal)S6.add('DRUG_SETTLEMENT_UNVERIFIED');
  }else S5.add('RESERVATION_OPEN');
 }
 for(const r of c.prescriptions){
  if(r.status==='DRAFT'){if(r.itemCount>0)S3.add('PRESCRIPTION_DRAFT_PENDING');if(r.fenceStatus!=='NONE')S5.add('PRESCRIPTION_FENCE_UNEXPECTED');continue;}
  if(r.status==='SIGNED'){
   const matched=p.reservations.filter(x=>x.prescriptionId===r.id&&x.status==='DISPENSED');
   if(r.demoOnly||!r.contentHash||r.itemCount===0)S3.add('PRESCRIPTION_NOT_PRODUCTION_ELIGIBLE');
   if(matched.length!==1)S5.add('PRESCRIPTION_DISPOSITION_REQUIRED');
  }else if(r.fenceStatus==='LOCKED'||r.fenceStatus==='DISPENSED')S5.add('REVOKED_PRESCRIPTION_FENCE_ACTIVE');
  if(r.fenceReservationId!==null&&!reservations.has(r.fenceReservationId))S5.add('PRESCRIPTION_FENCE_ORPHAN');
 }
 if([...drugCharges.keys()].some(k=>!reservations.has(k)))S6.add('UNEXPECTED_DRUG_CHARGE');
 return {S3:[...S3].sort(),S4:[...S4].sort(),S5:[...S5].sort(),S6:[...S6].sort()};
}
