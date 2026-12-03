import axios from 'axios';
import { authenticatedGateway } from '../lib/auth.api';
export interface Base { id:string; facilityId:string; version:number; }
export interface PriceList extends Base { priceListCode:string;name:string;effectiveFrom:string;effectiveTo:string|null;status:'DRAFT'|'ACTIVE'|'EXPIRED'|'CANCELLED';items:{itemId:string;serviceId:string;price:number;currency:'VND'}[]; }
export interface Charge extends Base { chargeCode:string; patientId:string;visitId:string;serviceId:string;descriptionSnapshot:string;quantity:number;unitPrice:number;amount:number;currency:'VND';invoiceId:string|null;status:'ACTIVE'|'INVOICED'|'VOIDED';sourceType:string; }
export interface Invoice extends Base { diagnosticCancellation?:{cancellationId:string;chargeId:string;amount:number;requestedAmount:number;refundedAmount:number;status:'WAITING_REFUND'|'RECONCILIATION_REQUIRED'}|null;diagnosticCredits?:{cancellationId:string;chargeId:string;amount:number;refundedAmount:number}[]; invoiceNo:string;patientId:string;visitId:string;items:{itemId:string;chargeId:string;serviceId:string;descriptionSnapshot:string;quantity:number;unitPrice:number;amount:number;sourceType:string}[];grossTotal:number;discountTotal:number;adjustmentTotal:number;netTotal:number;collectedAmount:number;refundedAmount:number;balanceDue:number;currency:'VND';status:'DRAFT'|'ISSUED'|'PARTIALLY_PAID'|'PAID'|'CANCELLED';issuedAt:string|null; }
export interface DiagnosticCancellation extends Base {sourceId:string;sourceLineId:string;patientId:string;visitId:string;serviceId:string;chargeId:string|null;invoiceId:string|null;reason:string;status:'WAITING_REFUND'|'COMPLETED'|'RECONCILIATION_REQUIRED';amount:number;requestedAmount:number;refundedAmount:number;lastError:string|null;}
export interface DiagnosticChargeEvent {id:string;orderId:string;status:'PENDING'|'PROCESSED'|'FAILED';attempts:number;lastError:string|null;issuedAt:string;receivedAt:string;processedAt:string|null;services:{serviceId:string;description:string}[]}
export interface Page<T> {items:T[];page:number;limit:number;hasMore:boolean}
export interface PriceInput {name:string;effectiveFrom:string;effectiveTo:string|null;items:{serviceId:string;price:number}[]}
const path = (id:string) => encodeURIComponent(id);
async function get<T>(url:string, params?:Record<string,string|number>,signal?:AbortSignal):Promise<T>{return (await authenticatedGateway.get<{data:T}>('/billing'+url,{params,signal})).data.data;}
async function post<T>(url:string, body:object):Promise<T>{return (await authenticatedGateway.post<{data:T}>('/billing'+url,body,{headers:{'Content-Type':'application/json'}})).data.data;}
export interface BillingInbox extends Base {status:string;attempts:number;lastError:string|null;batch:{visitId:string;sourceId:string;occurredAt:string;items:{serviceId:string;description:string}[]}}
export interface BillingOutbox extends Base {status:string;target:string;eventType:string;attempts:number;lastError:string|null;nextAttemptAt:string;payload:{invoiceId?:string;orderId?:string;orderItemId?:string}}
export interface CounterQueueRow {visitId:string;patientId:string;unbilled:number;due:number;draftCount:number;partial:boolean;locked:boolean}
export const billingApi={
  workSummary:(signal?:AbortSignal)=>get<{requestedRefunds:number;approvedRefunds:number;pendingDiscounts:number;cancellations:number;reconcile:number}>('/work-summary',undefined,signal),
  counterQueue:(signal?:AbortSignal)=>get<CounterQueueRow[]>('/counter-queue',undefined,signal),
  diagnosticCancellations:(page:number,status:string,signal?:AbortSignal)=>get<Page<DiagnosticCancellation>>('/diagnostic-cancellations',{page,limit:25,...(status?{status}:{})},signal),
  filteredInvoices:(page:number,filters:Record<string,string>,signal?:AbortSignal)=>get<Page<Invoice>>('/invoices',{page,limit:50,...filters},signal),
  filteredPayments:(page:number,filters:Record<string,string>,signal?:AbortSignal)=>get<Page<import('./settlement-api').Payment>>('/payments',{page,limit:50,...filters},signal),
  filteredRefunds:(page:number,filters:Record<string,string>,signal?:AbortSignal)=>get<Page<import('./settlement-api').Refund>>('/refunds',{page,limit:50,...filters},signal),
  inbox:(page:number,status:string,signal?:AbortSignal)=>get<Page<BillingInbox>>('/integration/inbox',{page,limit:50,...(status?{status}:{})},signal),
  outbox:(page:number,status:string,signal?:AbortSignal)=>get<Page<BillingOutbox>>('/integration/outbox',{page,limit:50,...(status?{status}:{})},signal),
  retryOutbox:(id:string)=>post<BillingOutbox>('/integration/outbox/'+path(id)+'/retry',{}),
  reconcile:(id:string,signal?:AbortSignal)=>get<{invoiceId:string;consistent:boolean;mismatches:string[]}>('/integration/invoices/'+path(id)+'/reconcile',undefined,signal),
  replacePrice:(id:string,body:{expectedVersion:number;oldPriceListId:string;expectedOldVersion:number})=>post<PriceList>('/price-lists/'+path(id)+'/replace',body),
  visitCharges:(visitId:string,page:number,signal?:AbortSignal)=>get<Page<Charge>>('/charges',{visitId,page,limit:100},signal),
  visitInvoices:(visitId:string,page:number,signal?:AbortSignal)=>get<Page<Invoice>>('/invoices',{visitId,page,limit:100},signal),
  diagnosticChargeStatus:(visitId:string,page:number,signal?:AbortSignal)=>get<Page<DiagnosticChargeEvent>>('/visits/'+path(visitId)+'/diagnostic-charge-status',{page,limit:100},signal),
  retryDiagnosticCharge:(id:string)=>post<{status:string;lastError:string|null}>('/integration/inbox/'+path(id)+'/retry',{}),
  createIssuedInvoice:(chargeIds:string[])=>post<Invoice>('/invoices',{chargeIds,issueNow:true}),
  prices:(page:number,signal?:AbortSignal)=>get<Page<PriceList>>('/price-lists',{page,limit:25},signal),
  charges:(page:number,visitId:string,signal?:AbortSignal)=>get<Page<Charge>>('/charges',{page,limit:25,...(visitId?{visitId}:{})},signal),
  invoices:(page:number,invoiceNo:string,signal?:AbortSignal)=>get<Page<Invoice>>('/invoices',{page,limit:25,...(invoiceNo?{invoiceNo}:{})},signal),
  charge:(id:string,signal?:AbortSignal)=>get<Charge>('/charges/'+path(id),undefined,signal),
  invoice:(id:string,signal?:AbortSignal)=>get<Invoice>('/invoices/'+path(id),undefined,signal),
  createPrice:(body:PriceInput&{priceListCode?:string})=>post<PriceList>('/price-lists',body),
  updatePrice:(id:string,body:PriceInput&{expectedVersion:number})=>post<PriceList>('/price-lists/'+path(id)+'/update',body),
  priceAction:(id:string,action:'activate'|'close',expectedVersion:number)=>post<PriceList>('/price-lists/'+path(id)+'/'+action,{expectedVersion}),
  examCharge:(visitId:string)=>post<Charge[]>('/visits/'+path(visitId)+'/exam-charge',{}),
  createInvoice:(chargeIds:string[])=>post<Invoice>('/invoices',{chargeIds}),
  invoiceAction:(id:string,action:'issue'|'cancel',expectedVersion:number)=>post<Invoice>('/invoices/'+path(id)+'/'+action,{expectedVersion}),
};
export function billingError(e:unknown):string{
  if(axios.isAxiosError(e)){
    const error=e.response?.data?.error;
    if(!e.response)return 'Không xác nhận được kết quả. Tải lại danh sách trước khi thử lại; không gửi lại thao tác một cách tự động.';
    return `${typeof error?.code==='string'?error.code:'HTTP '+e.response.status}: ${typeof error?.message==='string'?error.message:'Không thể hoàn thành yêu cầu. Tải lại dữ liệu nếu có xung đột.'}`;
  }
  return e instanceof Error?e.message:'Không thể hoàn thành yêu cầu.';
}
// SHMS Cashier Workspace patch: v1
// SHMS Billing Workspace B patch: v1
