import { authenticatedGateway } from '../lib/auth.api';
import type { Base, Page } from './billing-api';
export type Method = 'CASH'|'CARD'|'BANK_TRANSFER';
export interface Intent extends Base {intentCode:string;invoiceId:string;idempotencyKey:string;requestedAmount:number;method:Method;status:'CREATED'|'PENDING'|'SUCCEEDED'|'FAILED'|'EXPIRED'|'CANCELLED';expiresAt:string;createdBy:string;note:string|null;reference:string|null;failureCode:string|null;}
export interface Payment extends Base {paymentNo:string;invoiceId:string;intentId:string;amount:number;method:Method;status:'CONFIRMED';receivedBy:string;confirmedAt:string;note:string|null;reference:string|null;idempotencyKey:string;}
export interface Receipt {paymentNo:string;receiptNo?:string;invoiceNo:string;patientId:string;visitId:string;amount:number;currency:'VND';method:Method;confirmedAt:string;receivedBy:string;reference:string|null;}
export interface Discount extends Base {invoiceId:string;discountType:'FIXED'|'PERCENT';value:number;calculatedAmount:number;reason:string;status:'PENDING'|'APPROVED'|'REJECTED'|'CANCELLED'|'APPLIED';requestedBy:string;approvedBy:string|null;decidedAt:string|null;idempotencyKey:string;}
export interface Adjustment extends Base {invoiceId:string;adjustmentType:'DEBIT'|'CREDIT';amount:number;reason:string;status:'APPLIED';createdBy:string;approvedBy:string;occurredAt:string;idempotencyKey:string;}
export interface Refund extends Base {diagnosticCancellationId?:string;refundMethod?:Method;refundTransactionNo?:string;completedBy?:string;completionNote?:string|null;refundNo:string;paymentId:string;invoiceId:string;amount:number;reason:string;status:'REQUESTED'|'APPROVED'|'PROCESSING'|'COMPLETED'|'REJECTED'|'FAILED';requestedBy:string;approvedBy:string|null;completedAt:string|null;completionReference:string|null;failureReason:string|null;idempotencyKey:string;}
const path=(id:string)=>encodeURIComponent(id);
async function get<T>(url:string,params?:Record<string,string|number>,signal?:AbortSignal):Promise<T>{return (await authenticatedGateway.get<{data:T}>('/billing'+url,{params,signal})).data.data;}
async function post<T>(url:string,body:object):Promise<T>{return (await authenticatedGateway.post<{data:T}>('/billing'+url,body,{headers:{'Content-Type':'application/json'}})).data.data;}
// Never infer available amounts from an incomplete page of financial records.
async function all<T>(url:string,invoiceId:string,signal?:AbortSignal):Promise<T[]>{const items:T[]=[];for(let page=1;page<=100;page++){const p=await get<Page<T>>(url,{invoiceId,page,limit:100},signal);items.push(...p.items);if(!p.hasMore)return items;}throw new Error('Lịch sử vượt 10.000 dòng; không thể xác minh đầy đủ. Liên hệ quản trị viên.');}
export const settlementApi={
 checkoutCounter:(body:{chargeIds:string[];amount:number;method:Method;idempotencyKey:string})=>post<{invoiceId:string;payment:Payment}>('/counter-checkout',{...body,received:true}),
 collectCounter:(id:string,body:{expectedVersion:number;amount:number;method:Method;idempotencyKey:string})=>post<Payment>('/invoices/'+path(id)+'/collect-counter',{...body,received:true}),
 listDiscounts:(page:number,status:string,signal?:AbortSignal)=>get<Page<Discount>>('/discounts',{page,limit:50,...(status?{status}:{})},signal),
 intents:(id:string,s?:AbortSignal)=>all<Intent>('/payment-intents',id,s),
 payments:(id:string,s?:AbortSignal)=>all<Payment>('/payments',id,s),
 discounts:(id:string,s?:AbortSignal)=>all<Discount>('/discounts',id,s),
 adjustments:(id:string,s?:AbortSignal)=>all<Adjustment>('/adjustments',id,s),
 refunds:(id:string,s?:AbortSignal)=>all<Refund>('/refunds',id,s),
 receipt:(id:string,s?:AbortSignal)=>get<Receipt>('/payments/'+path(id)+'/receipt',undefined,s),
 createIntent:(id:string,body:{expectedVersion:number;amount:number;method:Method;idempotencyKey:string;note:string|null;reference:string|null})=>post<Intent>('/invoices/'+path(id)+'/payment-intents',body),
 confirmIntent:(id:string,expectedVersion:number)=>post<Payment>('/payment-intents/'+path(id)+'/confirm',{expectedVersion,received:true}),
 cancelIntent:(id:string,expectedVersion:number)=>post<Intent>('/payment-intents/'+path(id)+'/cancel',{expectedVersion}),
 requestDiscount:(id:string,body:{discountType:'FIXED'|'PERCENT';value:number;reason:string;idempotencyKey:string})=>post<Discount>('/invoices/'+path(id)+'/discounts',body),
 decideDiscount:(id:string,expectedVersion:number,approve:boolean)=>post<Discount>('/discounts/'+path(id)+'/decision',{expectedVersion,approve}),
 adjust:(id:string,body:{expectedVersion:number;adjustmentType:'DEBIT'|'CREDIT';amount:number;reason:string;idempotencyKey:string})=>post<Adjustment>('/invoices/'+path(id)+'/adjustments',body),
 requestRefund:(id:string,body:{amount:number;reason:string;idempotencyKey:string;diagnosticCancellationId?:string})=>post<Refund>('/payments/'+path(id)+'/refunds',body),
 decideRefund:(id:string,expectedVersion:number,approve:boolean)=>post<Refund>('/refunds/'+path(id)+'/decision',{expectedVersion,approve}),
 completeRefund:(id:string,expectedVersion:number,method:Method,note?:string)=>post<Refund>('/refunds/'+path(id)+'/complete',{expectedVersion,returned:true,method,note:note?.trim()||null}),
 failRefund:(id:string,expectedVersion:number,reason:string)=>post<Refund>('/refunds/'+path(id)+'/fail',{expectedVersion,notReturned:true,reason}),
};
