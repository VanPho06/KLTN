import {DirtyGroups} from './draft-guard';
import type {ClinicalDraftTab} from './draft-vitals-policy';
import type { UseQueryResult } from '@tanstack/react-query';
import { useActionAccess } from '../../lib/action-access';
import { clinicalApi,clinicalError,type RoomWorkflowStatus } from '../../features/clinical-api';
export function RoomWorkflowPanel({visitId,workflow,busy,dirty,perform,onTab}:{visitId:string;workflow:UseQueryResult<RoomWorkflowStatus,Error>;busy:boolean;dirty:boolean;perform:(work:()=>Promise<unknown>,message:string)=>Promise<boolean>;onTab:(tab:ClinicalDraftTab)=>void}){
 const access=useActionAccess(),data=workflow.data,old=data?.state,pending=old?.state==='PENDING'?old:null;
 if(!access.can('cln.record.update-draft'))return null;
 if(workflow.isError)return <div className="rounded-xl border bg-amber-50 p-3 text-sm">Không xác minh được quy trình chờ CLS: {clinicalError(workflow.error)} <button type="button" className="underline" onClick={()=>void workflow.refetch()}>Tải lại</button></div>;
 if(!data||data.recordVersion===null)return null;
 if(!pending&&data.visitStatus==='WAITING')return null;
 if(!pending&&data.visitStatus==='IN_EXAMINATION'&&!data.orderCount)return null;
 const action=pending?.action??(data.visitStatus==='WAITING_RESULTS'?'RESUME':'PAUSE');
 const perms=['cln.record.update-draft',action==='PAUSE'?'que.entry.complete-service':'que.entry.enqueue'];
 const permitted=access.can(perms),available=pending?true:action==='PAUSE'?data.canPause:data.canResume;
 const run=()=>{
  if(!access.canNow(perms)||busy||!available||(!pending&&dirty)||data.recordVersion===null)return;
  if(!pending&&!window.confirm(action==='PAUSE'?'Nội dung nháp đã lưu. Tạm dừng khám và giải phóng phòng?':'Đã có đủ kết quả công bố. Cấp số FIFO để khám tiếp cùng lượt?'))return;
  const body=pending?{expectedVersion:pending.expectedVersion,expectedVisitVersion:pending.expectedVisitVersion}:{expectedVersion:data.recordVersion,expectedVisitVersion:data.visitVersion};
  const key=pending?.key??crypto.randomUUID();
  void (async()=>{await perform(()=>clinicalApi.roomWorkflowAction(visitId,action,body,key),action==='PAUSE'?'Đã tạm dừng khám; phòng đã giải phóng.':'Đã cấp số khám tiếp. Gọi và bắt đầu phục vụ từ hàng đợi.');await workflow.refetch();})();
 };
 return <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 space-y-2"><div className="font-semibold">{pending?'Cần xác nhận lại thao tác hàng đợi':data.visitStatus==='WAITING_RESULTS'?'Chờ kết quả cận lâm sàng':'Tạm dừng khám để thực hiện CLS'}</div>
 {pending?<p className="text-sm text-amber-800">Yêu cầu trước chưa xác định kết quả. Thử lại cùng yêu cầu, không tạo số mới hoặc ký phiếu.</p>:<p className="text-sm">{data.orderCount} đợt chỉ định · {data.pendingResults} đợt chưa đủ kết quả công bố. Giữ nguyên lượt khám, bệnh án và phí khám.</p>}
 {!pending&&dirty&&<div className="text-sm text-amber-800">Còn dữ liệu chưa lưu. Hãy lưu hoặc bỏ các thay đổi trước khi chuyển trạng thái.<DirtyGroups onTab={onTab}/></div>}
 {!pending&&!available&&<p className="text-xs text-slate-600">{action==='RESUME'?'Chờ đủ kết quả đã đồng bộ về S3; kết quả nghiêm trọng sẽ được xác nhận trước khi ký.':'Chỉ tạm dừng khi có chỉ định đã phát hành chưa đủ kết quả và không còn chỉ định nháp.'}</p>}
 {!permitted&&<p className="text-xs text-rose-700">Thiếu quyền {perms.join(' / ')}.</p>}
 <div className="flex flex-wrap gap-2"><button type="button" className="btn-primary" disabled={busy||workflow.isFetching||!available||!permitted||(!pending&&dirty)} onClick={run}>{pending?'Thử lại yêu cầu trước':action==='PAUSE'?'Tạm dừng khám – chờ CLS':'Đưa vào hàng đợi khám tiếp'}</button><button type="button" className="btn-soft" disabled={busy} onClick={()=>void workflow.refetch()}>Cập nhật tiến trình</button></div></div>;
}
