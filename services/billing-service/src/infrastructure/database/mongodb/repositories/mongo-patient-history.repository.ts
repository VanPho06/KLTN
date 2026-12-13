import type {BillingStore,BillingSession} from '../../../../application/ports/store.port.js';
import type {Invoice} from '../../../../domain/entities/invoice.entity.js';
import type {Payment} from '../../../../domain/entities/payment.entity.js';
import {jsonResult,type PatientHistoryRepository,type HistoryRequest} from '../../../../application/ports/patient-history.port.js';
import {canReadInvoice,missing,unavailable,pageResult,type PatientScope} from '../../../../domain/patient-history.policy.js';
function own(i:Invoice|null,c:PatientScope):i is Invoice{return !!i&&i.facilityId===c.facilityId&&i.patientId===c.patientId&&canReadInvoice(i.status,i.issuedAt);}
function summary(i:Invoice){return {id:i.id,visitId:i.visitId,invoiceNo:i.invoiceNo,status:i.status,issuedAt:i.issuedAt,grossTotal:i.grossTotal,discountTotal:i.discountTotal,adjustmentTotal:i.adjustmentTotal,netTotal:i.netTotal,collectedAmount:i.collectedAmount,refundedAmount:i.refundedAmount,balanceDue:i.balanceDue,currency:i.currency};}
function payment(p:Payment){return {id:p.id,paymentNo:p.paymentNo,receiptNo:p.receiptNo??null,amount:p.amount,currency:p.currency,method:p.method,confirmedAt:p.confirmedAt,status:p.status};}
async function invoice(s:BillingSession,c:PatientScope,id:string){const i=await s.get('invoices',id);if(!own(i,c)||i.id!==id)throw missing();return i;}
export class MongoPatientHistoryRepository implements PatientHistoryRepository {
 constructor(private readonly store:BillingStore|undefined){}
 async read(c:PatientScope,r:HistoryRequest){
  if(!this.store)throw unavailable();const opts={limit:r.query.limit+1,offset:(r.query.page-1)*r.query.limit};
  return this.store.read(c.facilityId,async s=>{
   if(r.kind==='invoices'&&!r.id){const rows=await s.find('invoices',{patientId:c.patientId,...(r.query.visitId?{visitId:r.query.visitId}:{})},{...opts,patientVisibleInvoices:true});if(rows.some(i=>!own(i,c)||(r.query.visitId&&i.visitId!==r.query.visitId)))throw unavailable();return jsonResult(pageResult(rows.map(summary),r.query));}
   if(!r.id)throw missing();
   if(r.kind==='receipts'){
    const p=await s.get('payments',r.id);if(!p||p.id!==r.id||p.facilityId!==c.facilityId||p.status!=='CONFIRMED')throw missing();const i=await invoice(s,c,p.invoiceId);
    return jsonResult({invoice:summary(i),payment:payment(p),patient:{patientCode:c.patientCode,fullName:c.fullName}});
   }
   const i=await invoice(s,c,r.id);
   if(r.kind==='invoices')return jsonResult({...summary(i),items:i.items.map(x=>({description:x.descriptionSnapshot,quantity:x.quantity,unitPrice:x.unitPrice,amount:x.amount,sourceType:x.sourceType}))});
   if(r.kind==='payments'){const rows=await s.find('payments',{invoiceId:i.id,status:'CONFIRMED'},opts);if(rows.some(p=>p.facilityId!==c.facilityId||p.invoiceId!==i.id||p.status!=='CONFIRMED'))throw unavailable();return jsonResult(pageResult(rows.map(payment),r.query));}
   if(r.kind==='refunds'){
    const rows=await s.find('refunds',{invoiceId:i.id},opts);if(rows.some(p=>p.facilityId!==c.facilityId||p.invoiceId!==i.id))throw unavailable();
    const result=[];for(const p of rows){const original=await s.get('payments',p.paymentId);if(!original||original.facilityId!==c.facilityId||original.invoiceId!==i.id||original.status!=='CONFIRMED')throw unavailable();result.push({id:p.id,refundNo:p.refundNo,amount:p.amount,currency:p.currency,status:p.status,createdAt:p.createdAt,completedAt:p.completedAt,refundMethod:p.refundMethod??null});}
    return jsonResult(pageResult(result,r.query));
   }throw missing();
  });
 }
}
