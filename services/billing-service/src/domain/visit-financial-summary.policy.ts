/** Snapshot arithmetic; no client-supplied amounts or mutation. VND only. */
export interface SummaryCharge { id:string; facilityId:string; patientId:string; visitId:string; sourceType:string; sourceId:string; invoiceId:string|null; status:string; amount:number; currency:string; }
export interface SummaryInvoice { id:string; facilityId:string; patientId:string; visitId:string; status:string; currency:string; grossTotal:number; netTotal:number; discountTotal:number; adjustmentTotal:number; collectedAmount:number; refundedAmount:number; balanceDue:number; items:readonly {chargeId:string;amount:number}[]; diagnosticCredits?:readonly {chargeId:string;amount:number}[]; diagnosticCancellation?:unknown; drugCancellationRequested?:boolean; }
export interface LedgerEvidence { invoiceId:string; collected:number; refunded:number; discount:number; adjustment:number; pendingRefunds:number; pendingDiscounts:number; openIntents:number; consistent:boolean; }
export interface SummaryCancellation {facilityId:string;visitId:string;patientId:string;status:string;}
export interface FinancialInput {facilityId:string;visitId:string;expectedPatientId:string;charges:readonly SummaryCharge[];invoices:readonly SummaryInvoice[];ledger:readonly LedgerEvidence[];cancellations:readonly SummaryCancellation[];pendingDiagnosticEvents:number;sourceConflict:boolean;}
export const MAX_VND=1000000000000;
function sum(values:readonly number[],signed=false):number{
  if(values.some(n=>!Number.isSafeInteger(n)||Math.abs(n)>MAX_VND||(!signed&&n<0)))throw Error('VISIT_FINANCIAL_AMOUNT_INVALID');
  const x=values.reduce((a,n)=>a+BigInt(n),0n);
  if(x>BigInt(MAX_VND)||x< -BigInt(MAX_VND)||(!signed&&x<0n))throw Error('VISIT_FINANCIAL_AMOUNT_INVALID');
  return Number(x);
}
export function summarizeVisitFinancial(input:FinancialInput){
  const {charges,invoices,ledger,cancellations}=input;
  const blockers=new Set<string>(),mismatches=new Set<string>();
  const rows=[...charges,...invoices,...cancellations];
  const patients=new Set(rows.map(x=>x.patientId));
  if(rows.some(x=>x.facilityId!==input.facilityId||x.visitId!==input.visitId||!/^[a-f0-9]{24}$/.test(x.patientId))||patients.size>1||rows.some(x=>x.patientId!==input.expectedPatientId)||input.sourceConflict)mismatches.add('SCOPE_MISMATCH');
  const unique=(a:readonly {id:string}[])=>new Set(a.map(x=>x.id)).size===a.length;
  if(!unique(charges)||!unique(invoices)||new Set(ledger.map(x=>x.invoiceId)).size!==ledger.length||ledger.length!==invoices.length)mismatches.add('DUPLICATE_OR_MISSING_LEDGER');
  if([...charges,...invoices].some(x=>x.currency!=='VND'))mismatches.add('INVALID_CURRENCY');
  const cm=new Map(charges.map(x=>[x.id,x])),im=new Map(invoices.map(x=>[x.id,x])),lm=new Map(ledger.map(x=>[x.invoiceId,x]));
  const active=invoices.filter(x=>x.status!=='CANCELLED');
  const unbilled=charges.filter(x=>x.status==='ACTIVE'&&x.invoiceId===null);
  const drafts=active.filter(x=>x.status==='DRAFT');
  const issued=active.filter(x=>['ISSUED','PARTIALLY_PAID','PAID'].includes(x.status));
  if(!charges.some(x=>x.sourceType==='EXAM'&&x.sourceId===input.visitId&&x.status!=='VOIDED'))blockers.add('EXAM_CHARGE_MISSING');
  const bindings=new Set<string>();
  for(const i of invoices){
    if(!['DRAFT','ISSUED','PARTIALLY_PAID','PAID','CANCELLED'].includes(i.status))mismatches.add('INVOICE_STATUS_INVALID');
    const l=lm.get(i.id);
    if(!l||!l.consistent||l.collected!==i.collectedAmount||l.refunded!==i.refundedAmount||l.discount!==i.discountTotal||l.adjustment!==i.adjustmentTotal)mismatches.add('LEDGER_MISMATCH');
    if(i.diagnosticCancellation||i.drugCancellationRequested===true&&i.status!=='CANCELLED')blockers.add('CANCELLATION_LOCKED');
    if(!i.items.length||new Set(i.items.map(x=>x.chargeId)).size!==i.items.length)mismatches.add('INVOICE_ITEMS_INVALID');
    sum([i.grossTotal,i.netTotal,i.discountTotal,i.collectedAmount,i.refundedAmount,i.balanceDue]);
    const gross=sum(i.items.map(x=>x.amount));
    const net=sum([gross,-i.discountTotal,i.adjustmentTotal],true);
    const due=sum([net,-i.collectedAmount,i.refundedAmount],true);
    if(net<0||due<0||i.refundedAmount>i.collectedAmount||i.grossTotal!==gross||i.netTotal!==net||i.balanceDue!==due)mismatches.add('INVOICE_TOTAL_MISMATCH');
    if(i.status==='PAID'&&due!==0||i.status==='ISSUED'&&(due<=0||i.collectedAmount!==i.refundedAmount)||i.status==='PARTIALLY_PAID'&&(due<=0||i.collectedAmount<=i.refundedAmount)||i.status==='DRAFT'&&(i.collectedAmount!==0||i.refundedAmount!==0)||i.status==='CANCELLED'&&i.collectedAmount!==i.refundedAmount)mismatches.add('INVOICE_STATE_MISMATCH');
    const credits=i.diagnosticCredits??[];
    if(new Set(credits.map(x=>x.chargeId)).size!==credits.length||credits.some(x=>!i.items.some(y=>y.chargeId===x.chargeId&&y.amount===x.amount)))mismatches.add('CREDIT_BINDING_INVALID');
    for(const item of i.items){
      const c=cm.get(item.chargeId);
      if(!c||c.amount!==item.amount)mismatches.add('CHARGE_BINDING_INVALID');
      if(i.status==='CANCELLED')continue; // historical invoices may have been replaced
      if(bindings.has(item.chargeId)||!c||c.invoiceId!==i.id||c.status!==(credits.some(x=>x.chargeId===item.chargeId)?'VOIDED':'INVOICED'))mismatches.add('CHARGE_BINDING_INVALID');
      bindings.add(item.chargeId);
    }
  }
  for(const c of charges){
    if(!['ACTIVE','INVOICED','VOIDED'].includes(c.status)||c.status==='ACTIVE'&&c.invoiceId!==null||c.status==='INVOICED'&&!bindings.has(c.id)||c.invoiceId!==null&&!im.has(c.invoiceId))mismatches.add('CHARGE_STATE_INVALID');
  }
  const pendingRefunds=sum(ledger.map(x=>x.pendingRefunds)),pendingDiscounts=sum(ledger.map(x=>x.pendingDiscounts)),openIntents=sum(ledger.map(x=>x.openIntents));
  const pendingCancellations=cancellations.filter(x=>x.status!=='COMPLETED').length;
  const collected=sum(ledger.map(x=>x.collected)),refunded=sum(ledger.map(x=>x.refunded));
  const netCash=sum([collected,-refunded],true);
  const issuedDue=sum(issued.map(x=>x.balanceDue)),draftDue=sum(drafts.map(x=>x.netTotal)),unbilledTotal=sum(unbilled.map(x=>x.amount));
  if(unbilled.length)blockers.add('UNBILLED_CHARGES');
  if(drafts.length)blockers.add('DRAFT_INVOICES');
  if(issuedDue>0)blockers.add('OUTSTANDING_BALANCE');
  if(pendingRefunds)blockers.add('PENDING_REFUNDS');
  if(pendingDiscounts)blockers.add('PENDING_DISCOUNTS');
  if(openIntents)blockers.add('OPEN_PAYMENT_INTENTS');
  if(pendingCancellations)blockers.add('PENDING_CANCELLATIONS');
  if(input.pendingDiagnosticEvents!==0)blockers.add('DIAGNOSTIC_INBOX_PENDING');
  if(mismatches.size)blockers.add('RECONCILIATION_REQUIRED');
  const bySource=Object.entries(charges.reduce<Record<string,{gross:number;voided:number}>>((m,c)=>{const key=['EXAM','DIAGNOSTIC','PROCEDURE','DRUG','TELECONSULT','ADJUSTMENT','OTHER'].includes(c.sourceType)?c.sourceType:'OTHER';const a=m[key]??{gross:0,voided:0};a.gross=sum([a.gross,c.amount]);if(c.status==='VOIDED')a.voided=sum([a.voided,c.amount]);m[key]=a;return m;},{})).map(([sourceType,value])=>({sourceType,...value}));
  return {visitId:input.visitId,patientId:input.expectedPatientId,currency:'VND' as const,financialReady:blockers.size===0,blockers:[...blockers].sort(),mismatches:[...mismatches].sort(),
    grossCharges:sum(charges.map(x=>x.amount)),voidedCharges:sum(charges.filter(x=>x.status==='VOIDED').map(x=>x.amount)),issuedNet:sum(issued.map(x=>x.netTotal)),discountTotal:sum(issued.map(x=>x.discountTotal)),adjustmentTotal:sum(issued.map(x=>x.adjustmentTotal),true),collected,refunded,netCash,issuedDue,draftDue,unbilledTotal,remainingKnown:sum([issuedDue,draftDue,unbilledTotal]),pendingRefunds,pendingDiscounts,openIntents,pendingCancellations,pendingDiagnosticEvents:input.pendingDiagnosticEvents,invoiceCount:invoices.length,draftCount:drafts.length,chargeCount:charges.length,bySource};
}
