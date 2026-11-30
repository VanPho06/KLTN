import axios from 'axios';
import { authenticatedGateway } from '../lib/auth.api';
export interface Base { id:string; facilityId:string; version:number; }
export interface PriceList extends Base { priceListCode:string;name:string;effectiveFrom:string;effectiveTo:string|null;status:'DRAFT'|'ACTIVE'|'EXPIRED'|'CANCELLED';items:{itemId:string;serviceId:string;price:number;currency:'VND'}[]; }
export interface Charge extends Base { chargeCode:string; patientId:string;visitId:string;serviceId:string;descriptionSnapshot:string;quantity:number;unitPrice:number;amount:number;currency:'VND';invoiceId:string|null;status:'ACTIVE'|'INVOICED'|'VOIDED';sourceType:string; }
export interface Invoice extends Base { invoiceNo:string;patientId:string;visitId:string;items:{itemId:string;chargeId:string;serviceId:string;descriptionSnapshot:string;quantity:number;unitPrice:number;amount:number;sourceType:string}[];grossTotal:number;discountTotal:number;adjustmentTotal:number;netTotal:number;collectedAmount:number;refundedAmount:number;balanceDue:number;currency:'VND';status:'DRAFT'|'ISSUED'|'PARTIALLY_PAID'|'PAID'|'CANCELLED';issuedAt:string|null; }
export interface Page<T> {items:T[];page:number;limit:number;hasMore:boolean}
export interface PriceInput {name:string;effectiveFrom:string;effectiveTo:string|null;items:{serviceId:string;price:number}[]}
const path = (id:string) => encodeURIComponent(id);
async function get<T>(url:string, params?:Record<string,string|number>,signal?:AbortSignal):Promise<T>{return (await authenticatedGateway.get<{data:T}>('/billing'+url,{params,signal})).data.data;}
async function post<T>(url:string, body:object):Promise<T>{return (await authenticatedGateway.post<{data:T}>('/billing'+url,body,{headers:{'Content-Type':'application/json'}})).data.data;}
export const billingApi={
  prices:(page:number,signal?:AbortSignal)=>get<Page<PriceList>>('/price-lists',{page,limit:25},signal),
  charges:(page:number,visitId:string,signal?:AbortSignal)=>get<Page<Charge>>('/charges',{page,limit:25,...(visitId?{visitId}:{})},signal),
  invoices:(page:number,invoiceNo:string,signal?:AbortSignal)=>get<Page<Invoice>>('/invoices',{page,limit:25,...(invoiceNo?{invoiceNo}:{})},signal),
  charge:(id:string,signal?:AbortSignal)=>get<Charge>('/charges/'+path(id),undefined,signal),
  invoice:(id:string,signal?:AbortSignal)=>get<Invoice>('/invoices/'+path(id),undefined,signal),
  createPrice:(body:PriceInput&{priceListCode:string})=>post<PriceList>('/price-lists',body),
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
