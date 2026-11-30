import {check,object,id,text,quantity,qstr,money,cost,sumCost} from './policy.js';
export function saleLine(drugId:unknown,description:unknown,unit:unknown,qty:unknown,price:unknown){
 const q=quantity(qty),p=money(price),amount=Number(cost(q,p));check(amount>0,'ZERO_DRUG_LINE_UNSUPPORTED',409);
 return {drugId:id(drugId),description:text(description,300),unit:text(unit,100),quantity:qstr(q),unitPrice:Number(p),amount};
}
export type SaleLine=ReturnType<typeof saleLine>;
export type BillingQuote={facilityId:string;reservationId:string;patientId:string;visitId:string;actorAccountId:string;items:SaleLine[]};
export function quoteTotal(items:SaleLine[]){check(items.length>0&&items.length<=100&&new Set(items.map(x=>x.drugId)).size===items.length,'INVALID_QUOTE');return Number(sumCost(items.map(i=>BigInt(saleLine(i.drugId,i.description,i.unit,i.quantity,i.unitPrice).amount))));}
export function invoiceProof(raw:unknown,q:BillingQuote,requirePaid:boolean){
 const b=object(raw,['contractVersion','facilityId','reservationId','patientId','visitId','invoiceId','status','amount','balanceDue']);
 check(b.contractVersion===1&&b.facilityId===q.facilityId&&b.reservationId===q.reservationId&&b.patientId===q.patientId&&b.visitId===q.visitId&&b.amount===quoteTotal(q.items),'BILLING_PROOF_INVALID',503);
 const invoiceId=id(b.invoiceId);check(typeof b.balanceDue==='number'&&Number.isSafeInteger(b.balanceDue)&&b.balanceDue>=0&&b.balanceDue<=Number(b.amount),'BILLING_PROOF_INVALID',503);
 check(['ISSUED','PARTIALLY_PAID','PAID'].includes(String(b.status))&&(b.status==='PAID')===(b.balanceDue===0),'BILLING_PROOF_INVALID',503);
 if(requirePaid)check(b.status==='PAID'&&b.balanceDue===0,'PAYMENT_REQUIRED',409);
 return {invoiceId,status:String(b.status),amount:Number(b.amount),balanceDue:b.balanceDue};
}
