import {useState} from 'react';
import {authenticatedGateway} from '../lib/auth.api';
import {money,dateTime} from './pharmacy-workspace-policy';
type Payment={reservationId:string;invoiceId:string;version:number;status:'ISSUED'|'PARTIALLY_PAID'|'PAID';amount:number;balanceDue:number;checkedAt:string};
export function PharmacyPaymentStatus({id,version}:{id:string;version:number}){
 const [value,setValue]=useState<Payment|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 async function refresh(){setBusy(true);setValue(null);setError(false);try{
  const {data}=await authenticatedGateway.get<{data:Payment}>('/pharmacy/reservations/'+encodeURIComponent(id)+'/payment-status');const p=data.data;
  if(p.reservationId!==id||p.version!==version||!['ISSUED','PARTIALLY_PAID','PAID'].includes(p.status)||!Number.isSafeInteger(p.amount)||!Number.isSafeInteger(p.balanceDue)||p.balanceDue<0||p.balanceDue>p.amount||(p.status==='PAID')!==(p.balanceDue===0))throw Error('PAYMENT_STATUS_INVALID');setValue(p);
 }catch{setError(true);}finally{setBusy(false);}}
 return <div className="border rounded-lg p-3 space-y-2 text-sm"><p className="font-medium">Thanh toán thuốc</p><button type="button" className="btn-soft" disabled={busy} onClick={()=>void refresh()}>{busy?'Đang xác minh…':'Kiểm tra thanh toán'}</button>{error&&<p role="alert">Chưa xác minh được; tải lại chi tiết và thử lại. Không giao thuốc dựa vào thông tin này.</p>}{value&&<><p>{value.status==='PAID'?'Đã thanh toán đủ':value.status==='PARTIALLY_PAID'?'Thanh toán một phần':'Chưa thanh toán'} · Còn phải thu: {money(value.balanceDue)}</p><p className="text-xs">Kiểm tra lúc {dateTime(value.checkedAt)}. Máy chủ vẫn phải xác minh lại khi cấp phát.</p></>}</div>;
}
