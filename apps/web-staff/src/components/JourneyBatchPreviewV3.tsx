import {useState} from 'react';
import {useDisplayReferences} from '../features/readable-references';
import {solverPatientLabel} from '../features/readable-reference-policy';
import axios from 'axios';
import {journeyAiApi,type JourneyAiPreview} from '../features/journey-ai-api';
import {JourneyEvaluation} from './JourneyEvaluation';
function clock(m:number){return `${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;}
export function JourneyBatchPreviewV3({visitId,disabled}:{visitId:string;disabled:boolean}){
  const [busy,setBusy]=useState(false),[result,setResult]=useState<JourneyAiPreview|null>(null),[error,setError]=useState('');
  const refs=useDisplayReferences('visits',result?.visitIds??[],!!result);
  async function run(){if(busy||disabled)return;setBusy(true);setResult(null);setError('');try{
    const data=await journeyAiApi.batchPreview(visitId);
    if(data.visitId!==visitId||data.scope!=='MULTI_VISIT_READ_ONLY'||data.previewOnly!==true||data.readyForApply!==false)throw new Error('Phạm vi kết quả không hợp lệ');
    setResult(data);
  }catch(e){setError(axios.isAxiosError(e)?String(e.response?.data?.error?.message??'Không thể kiểm tra đủ bằng chứng của tất cả lượt khám.'):e instanceof Error?e.message:'Không thể tính toán');}finally{setBusy(false);}}
  return <section className="panel p-4 sm:p-5 space-y-3" aria-busy={busy}>
    <h2 className="font-semibold text-slate-800">AI V3 · So sánh nhiều hành trình</h2>
    <p className="text-sm text-slate-600">Xem trước đồng thời 2–4 lượt khám bổ sung đang chờ cùng ngày, cùng cơ sở. Tất cả kế hoạch phải được duyệt và tài khoản phải có quyền đọc từng kế hoạch. Không giữ chỗ, không tạo proposal, không áp dụng lịch.</p>
    <button type="button" className="btn-primary" disabled={busy||disabled} onClick={()=>void run()}>{busy?'Đang kiểm chứng và tối ưu...':'Tối ưu nhiều lượt khám (chỉ xem trước)'}</button>
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
    {result&&<div className="space-y-3"><p className="text-sm" role="status">{result.patientCount} lượt khám · {result.status} · Không đặt lịch</p>
      {result.comparison&&<JourneyEvaluation comparison={result.comparison}/>}
      {!!result.schedule.length&&<div className="overflow-x-auto"><table className="data-table"><thead><tr><th>Bệnh nhân</th><th>Dịch vụ</th><th>Bắt đầu</th><th>Kết thúc</th></tr></thead><tbody>{result.schedule.map((s,i)=><tr key={`${s.patientId}-${s.stepId}-${i}`}><td>{solverPatientLabel(s.patientId,result.visitIds??[],refs?.visits)}</td><td>{s.serviceCode}</td><td>{clock(s.startMinute)}</td><td>{clock(s.endMinute)}</td></tr>)}</tbody></table></div>}
      <p className="text-sm text-amber-800">Phương án chung chỉ phục vụ đánh giá. Đặt lịch từng lượt hiện vẫn sử dụng quy trình V2, không áp dụng kết quả batch này.</p>
    </div>}
  </section>;
}
