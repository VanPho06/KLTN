import {check,object,id} from './policy.js';
import {quoteTotal,type BillingQuote} from './sale-quote.js';
export function cancellationProof(raw:unknown,q:BillingQuote,invoiceId?:string){
 const b=object(raw,['contractVersion','facilityId','reservationId','invoiceId','amount','netCollected','state']);
 check(b.contractVersion===1&&b.facilityId===q.facilityId&&b.reservationId===q.reservationId&&(!invoiceId||b.invoiceId===invoiceId)&&b.amount===quoteTotal(q.items),'CANCELLATION_PROOF_INVALID',503);
 check(typeof b.netCollected==='number'&&Number.isSafeInteger(b.netCollected)&&b.netCollected>=0&&b.netCollected<=Number(b.amount),'CANCELLATION_PROOF_INVALID',503);
 check(['WAITING_REFUND','WAITING_INTENT','CANCELLED'].includes(String(b.state))&&(b.state!=='CANCELLED'||b.netCollected===0),'CANCELLATION_PROOF_INVALID',503);
 return {state:String(b.state),netCollected:b.netCollected,invoiceId:id(b.invoiceId)};
}
