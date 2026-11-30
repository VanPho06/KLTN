import {json,type Express} from 'express';
import {timingSafeEqual} from 'node:crypto';
import type {BillingStore,ClockIds} from '../../application/ports/store.port.js';
import type {Charge} from '../../domain/entities/charge.entity.js';
import type {Invoice} from '../../domain/entities/invoice.entity.js';
import {InvoiceEntity} from '../../domain/entities/invoice.entity.js';
import {BillingError,check} from '../../domain/errors.js';
import {base,changed} from '../../application/usecases/common.js';
import {assertNoPendingRefund} from '../../application/usecases/invoice.use-cases.js';
import {obj,id} from '../../application/validation/input.js';
// Dedicated invoice. One billing unit = one complete drug line, not one tablet.
function quote(raw:unknown){
 const b=obj(raw,['facilityId','reservationId','patientId','visitId','actorAccountId','items']);
 check(Array.isArray(b.items)&&b.items.length>0&&b.items.length<=100,'INVALID_DRUG_QUOTE');
 const items=b.items.map(raw=>{const i=obj(raw,['drugId','description','unit','quantity','unitPrice','amount']);
  check(typeof i.description==='string'&&i.description.length>0&&i.description.length<=300&&typeof i.unit==='string'&&i.unit.length>0&&i.unit.length<=100&&typeof i.quantity==='string'&&/^(0|[1-9]\d{0,8})\.\d{3}$/.test(i.quantity),'INVALID_DRUG_QUOTE');
  check(typeof i.unitPrice==='number'&&Number.isSafeInteger(i.unitPrice)&&i.unitPrice>=0&&i.unitPrice<=1e12&&typeof i.amount==='number'&&Number.isSafeInteger(i.amount)&&i.amount>0&&i.amount<=1e12,'INVALID_DRUG_QUOTE');
  const q=BigInt(i.quantity.replace('.',''));check(q>0n&&(q*BigInt(i.unitPrice)+500n)/1000n===BigInt(i.amount),'INVALID_DRUG_QUOTE');
  const description=`${i.description} (${i.quantity} ${i.unit})`;check(description.length<=500,'INVALID_DRUG_QUOTE');return{drugId:id(i.drugId),description,amount:i.amount};});
 const total=items.reduce((a,i)=>a+i.amount,0);check(new Set(items.map(i=>i.drugId)).size===items.length&&Number.isSafeInteger(total)&&total<=1e12,'INVALID_DRUG_QUOTE');
 return{facilityId:id(b.facilityId),reservationId:id(b.reservationId),patientId:id(b.patientId),visitId:id(b.visitId),actorAccountId:id(b.actorAccountId),items,total};
}
export function registerS5DrugInvoice(app:Express,store:BillingStore,c:ClockIds,secret:string){
 app.post(['/internal/s5/drug-invoice/open','/internal/s5/drug-invoice/status','/internal/s5/drug-invoice/cancel'],json({limit:'128kb',strict:true,inflate:false}),async(q,r)=>{
  const key=q.get('x-shms-service-key')??'';check(/^[a-f0-9]{64}$/i.test(key)&&timingSafeEqual(Buffer.from(key,'hex'),Buffer.from(secret,'hex')),'INTERNAL_CALLER_UNAUTHORIZED','Invalid service key',401);
  check(q.is('application/json'),'UNSUPPORTED_MEDIA_TYPE','JSON required',415);const readOnly=q.path.endsWith('/status'),cancel=q.path.endsWith('/cancel');const input=cancel?obj(q.body,['quote','actorAccountId']):null;const x=quote(input?input.quote:q.body),cancelActor=input?id(input.actorAccountId):x.actorAccountId;
  const fn=async(s:import('../../application/ports/store.port.js').BillingSession)=>{
   const prior=await s.find('charges',{sourceType:'DRUG',sourceId:x.reservationId},{limit:101});let invoice:Invoice;
   if(prior.length){check(prior.length===x.items.length&&prior.every(ch=>(ch.status==='INVOICED'||cancel&&ch.status==='VOIDED')&&ch.invoiceId===prior[0]!.invoiceId&&ch.patientId===x.patientId&&ch.visitId===x.visitId&&ch.quantity===1&&x.items.some(i=>i.drugId===ch.sourceLineId&&i.drugId===ch.serviceId&&i.description===ch.descriptionSnapshot&&i.amount===ch.amount&&i.amount===ch.unitPrice)),'DRUG_INVOICE_CONFLICT');
    const i=await s.get('invoices',prior[0]!.invoiceId!);check(i&&i.patientId===x.patientId&&i.visitId===x.visitId&&i.items.length===prior.length&&i.items.every(y=>prior.some(ch=>ch.id===y.chargeId&&ch.amount===y.amount&&y.sourceType==='DRUG'&&y.sourceId===x.reservationId))&&i.netTotal===x.total&&i.discountTotal===0&&i.adjustmentTotal===0&&(i.refundedAmount===0||cancel&&i.drugCancellationRequested===true),'DRUG_INVOICE_CONFLICT');invoice=i;
   }else{check(!readOnly,'DRUG_INVOICE_NOT_FOUND','No invoice',404);
    const row=base(x.facilityId,c);const charges:Charge[]=x.items.map(i=>{const b=base(x.facilityId,c);return{...b,chargeCode:'CH-'+b.id,patientId:x.patientId,visitId:x.visitId,sourceType:'DRUG',sourceId:x.reservationId,sourceLineId:i.drugId,sourceEventId:null,serviceId:i.drugId,descriptionSnapshot:i.description,quantity:1,unitPrice:i.amount,amount:i.amount,currency:'VND',invoiceId:row.id,status:'INVOICED',createdBy:x.actorAccountId,priceListId:null,pricedAt:row.createdAt};});
    invoice=InvoiceEntity.recalculate({...row,invoiceNo:'INV-'+row.id,patientId:x.patientId,visitId:x.visitId,items:charges.map(ch=>({itemId:c.uuid(),chargeId:ch.id,descriptionSnapshot:ch.descriptionSnapshot,quantity:ch.quantity,unitPrice:ch.unitPrice,amount:ch.amount,sourceType:ch.sourceType,sourceId:ch.sourceId,sourceLineId:ch.sourceLineId,serviceId:ch.serviceId})),grossTotal:0,discountTotal:0,adjustmentTotal:0,netTotal:0,collectedAmount:0,refundedAmount:0,balanceDue:0,currency:'VND',status:'ISSUED',issuedAt:row.createdAt,issuedBy:x.actorAccountId});
    // A cancellation before the open response is a durable tombstone, never a payable invoice.
    if(cancel){invoice={...invoice,status:'CANCELLED',drugCancellationRequested:true,issuedAt:null,issuedBy:null};for(const ch of charges)await s.insert('charges',{...ch,status:'VOIDED'});await s.insert('invoices',invoice);await s.insert('audit_events',{...base(x.facilityId,c),actorId:cancelActor,action:'DRUG_INVOICE_CANCELLED_BEFORE_OPEN',targetId:invoice.id,occurredAt:c.now()});return {contractVersion:1,facilityId:x.facilityId,reservationId:x.reservationId,invoiceId:invoice.id,amount:x.total,netCollected:0,state:'CANCELLED'};}
    for(const ch of charges)await s.insert('charges',ch);await s.insert('invoices',invoice);await s.insert('audit_events',{...base(x.facilityId,c),actorId:x.actorAccountId,action:'DRUG_INVOICE_ISSUED',targetId:invoice.id,occurredAt:c.now()});
   }
   if(cancel){
    // Facility write guard serializes cancellation with payment/refund operations.
    check(invoice.items.every(i=>i.sourceType==='DRUG'&&i.sourceId===x.reservationId),'DRUG_INVOICE_CONFLICT');
    const response=(state:string)=>({contractVersion:1,facilityId:x.facilityId,reservationId:x.reservationId,invoiceId:invoice.id,amount:x.total,netCollected:invoice.collectedAmount-invoice.refundedAmount,state});
    // Reconcile actual receipts/refunds with the invoice aggregate before releasing medication.
    const payments=await s.find('payments',{invoiceId:invoice.id},{limit:10001}),refunds=await s.find('refunds',{invoiceId:invoice.id},{limit:10001});
    check(payments.length<=10000&&refunds.length<=10000&&payments.every(p=>p.status==='CONFIRMED'&&p.amount>0)&&payments.reduce((n,p)=>n+p.amount,0)===invoice.collectedAmount&&refunds.filter(r=>r.status==='COMPLETED').reduce((n,r)=>n+r.amount,0)===invoice.refundedAmount&&refunds.every(r=>payments.some(p=>p.id===r.paymentId))&&invoice.collectedAmount>=invoice.refundedAmount,'DRUG_PAYMENT_EVIDENCE_INVALID');
    if(invoice.status==='CANCELLED'){check(invoice.drugCancellationRequested===true&&invoice.collectedAmount===invoice.refundedAmount&&prior.every(ch=>ch.status==='VOIDED'),'DRUG_INVOICE_CONFLICT');return response('CANCELLED');}
    check(['ISSUED','PARTIALLY_PAID','PAID'].includes(invoice.status)&&prior.every(ch=>ch.status==='INVOICED'),'DRUG_INVOICE_CONFLICT');
    if(!invoice.drugCancellationRequested){const next=changed({...invoice,drugCancellationRequested:true},c);await s.replace('invoices',next,invoice.version);invoice=next;await s.insert('audit_events',{...base(x.facilityId,c),actorId:cancelActor,action:'DRUG_CANCEL_REQUESTED',targetId:invoice.id,occurredAt:c.now()});}
    const intents=await s.find('payment_intents',{invoiceId:invoice.id},{limit:10001});check(intents.length<=10000,'INTENT_SCAN_LIMIT');
    if(intents.some(i=>['CREATED','PENDING'].includes(i.status)&&i.expiresAt>c.now()))return response('WAITING_INTENT');
    if(invoice.collectedAmount!==invoice.refundedAmount)return response('WAITING_REFUND');
    await assertNoPendingRefund(s,invoice.id);
    const next=changed({...invoice,status:'CANCELLED' as const},c);await s.replace('invoices',next,invoice.version);
    for(const ch of prior)await s.replace('charges',changed({...ch,status:'VOIDED' as const},c),ch.version);
    await s.insert('audit_events',{...base(x.facilityId,c),actorId:cancelActor,action:'DRUG_INVOICE_CANCELLED',targetId:invoice.id,occurredAt:c.now()});return response('CANCELLED');
   }
   check(!invoice.drugCancellationRequested&&invoice.status!=='CANCELLED','DRUG_INVOICE_CANCELLING');
   if(invoice.status==='PAID'){const payments=await s.find('payments',{invoiceId:invoice.id},{limit:10001});check(payments.length>0&&payments.length<=10000&&payments.every(p=>p.status==='CONFIRMED'&&p.amount>0)&&payments.reduce((a,p)=>a+p.amount,0)===x.total&&invoice.collectedAmount===x.total&&invoice.balanceDue===0,'DRUG_PAYMENT_EVIDENCE_INVALID');}
   return {contractVersion:1,facilityId:x.facilityId,reservationId:x.reservationId,patientId:x.patientId,visitId:x.visitId,invoiceId:invoice.id,status:invoice.status,amount:invoice.netTotal,balanceDue:invoice.balanceDue};
  };
  let result;try{result=await (readOnly?store.read(x.facilityId,fn):store.write(x.facilityId,fn));}catch(e){if(readOnly||!(e instanceof BillingError)||e.code!=='DUPLICATE_OR_CONCURRENT_WRITE')throw e;result=await store.write(x.facilityId,fn);}
  r.set('Cache-Control','no-store');r.json({data:result});
 });
}
