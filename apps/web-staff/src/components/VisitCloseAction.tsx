import {useState,useRef} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import axios from 'axios';
import {authenticatedGateway} from '../lib/auth.api';
type Result={visitId:string;status:'CLOSED';version:number;closedAt:string;operationId:string|null;replayed:boolean;cleanupPending:boolean};
export function VisitCloseAction({visitId,version,onChanged}:{visitId:string;version:number;onChanged:()=>void}){
 const cache=useQueryClient(),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[operation,setOperation]=useState(''),[finished,setFinished]=useState(false),inFlight=useRef(false);
 async function close(){if(inFlight.current||finished)return;if(!operation&&!window.confirm('Xác nhận kết thúc lượt khám? Nhà thuốc và tiền thuốc vẫn xử lý độc lập.'))return;
  const op=operation||Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');setOperation(op);inFlight.current=true;setBusy(true);setNotice('');
  try{const {data}=await authenticatedGateway.post<{data:Result}>('/access/reception/visits/'+encodeURIComponent(visitId)+'/close',{operationId:op,expectedVersion:version},{timeout:45000});const r=data.data;
   if(!r||r.visitId!==visitId||r.status!=='CLOSED'||!Number.isSafeInteger(r.version)||!Number.isFinite(Date.parse(r.closedAt))||typeof r.cleanupPending!=='boolean')throw Error('CLOSURE_RESPONSE_INVALID');
   setFinished(true);setNotice(r.cleanupPending?'Đã đóng lượt. Hệ thống đang phục hồi khóa liên phân hệ; không cần đóng lại.':'Đã đóng lượt khám. Bệnh nhân vẫn có thể mua thuốc.');setOperation('');
   void cache.invalidateQueries();onChanged();
  }catch(e){const code=axios.isAxiosError(e)?String(e.response?.data?.error?.code??''):'';if(code==='INVALID_VISIT_STATE'||code==='VERSION_CONFLICT'||code==='IDEMPOTENCY_CONFLICT'){setOperation('');onChanged();}setNotice(axios.isAxiosError(e)&&e.response?.data?.error?.message?String(e.response.data.error.message):'Chưa xác nhận kết quả. Thử lại cùng yêu cầu hoặc tải lại lượt khám; không thao tác database.');}
  finally{inFlight.current=false;setBusy(false);}
 }
 return <div className="border rounded-lg p-3 space-y-2"><p className="text-sm">Máy chủ sẽ khóa và kiểm tra lại S2, S3, S4, S6; kết quả đối chiếu phía trên không phải giấy phép đóng lượt.</p><button type="button" className="btn-primary" disabled={busy||finished} onClick={()=>void close()}>{busy?'Đang xác minh và đóng lượt…':finished?'Đã đóng':operation?'Thử lại cùng yêu cầu':'Kết thúc lượt khám'}</button>{notice&&<p role="status">{notice}</p>}</div>;
}
