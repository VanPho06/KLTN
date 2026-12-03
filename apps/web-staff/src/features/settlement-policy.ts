export const positiveMoney=(raw:string)=>/^\d+$/.test(raw.trim())&&Number.isSafeInteger(Number(raw))&&Number(raw)>0&&Number(raw)<=1e12;
export const validPercent=(raw:string)=>/^\d+(\.\d{1,2})?$/.test(raw.trim())&&Number(raw)>0&&Number(raw)<=100;
export const validReason=(raw:string)=>raw.trim().length>=10&&raw.trim().length<=2000&&!/[\x00-\x1f\x7f]/.test(raw.trim());
export const validReference=(raw:string)=>raw.trim().length>0&&raw.trim().length<=100&&!/[\x00-\x1f\x7f]/.test(raw.trim());
export const collectible=(status:string)=>['ISSUED','PARTIALLY_PAID'].includes(status);
export const adjustable=(status:string)=>status==='DRAFT'||collectible(status);
export const openIntent=(i:{status:string;expiresAt:string},now:number)=>['CREATED','PENDING'].includes(i.status)&&Date.parse(i.expiresAt)>now;
export const unsettledRefund=(r:{status:string})=>['REQUESTED','APPROVED','PROCESSING'].includes(r.status);
export const refundHolds=(r:{status:string})=>unsettledRefund(r)||r.status==='COMPLETED';
export const refundable=(i:{status:string;items:readonly {sourceType:string}[];diagnosticCancellation?:{status:string}|null;diagnosticCredits?:readonly unknown[]})=>i.diagnosticCancellation?i.diagnosticCancellation.status==='WAITING_REFUND':!i.diagnosticCredits?.length&&(collectible(i.status)||i.status==='PAID')&&!(i.status==='PAID'&&i.items.some(x=>x.sourceType==='DIAGNOSTIC'));
export const availableRefund=(p:{id:string;amount:number},rows:readonly {paymentId:string;status:string;amount:number}[])=>Math.max(0,p.amount-rows.filter(x=>x.paymentId===p.id&&refundHolds(x)).reduce((a,x)=>a+x.amount,0));
export const mayDecide=(status:string,expected:string,requestedBy:string,account:string)=>status===expected&&requestedBy!==account;
export interface RetryEntry {signature:string;key:string}
// Reuse the same key for an uncertain request. Never silently create a second operation with changed payload.
export function retryEntry(previous:RetryEntry|undefined,body:object,makeKey:()=>string):RetryEntry {const signature=JSON.stringify(body);if(previous){if(previous.signature!==signature)throw Error('Yêu cầu trước chưa rõ kết quả. Kiểm tra lịch sử và thử lại đúng nội dung cũ; không tạo yêu cầu mới.');return previous;}return {signature,key:makeKey()};}
