import {VisitLookup,WorkSteps,WorkHint} from '../components/WorkspaceTools';
import {JourneyEvaluation} from '../components/JourneyEvaluation';
import {useQuery} from '@tanstack/react-query';
import {useStaffAccess} from '../lib/staff-access';
import {loadAllPractitioners,loadAllActiveConsultationRooms} from '../features/scheduling-api';
import {solverResourceLabel,displayPatient} from '../features/readable-reference-policy';
import {useDisplayReferences} from '../features/readable-references';
import {JourneyBatchPreviewV3} from '../components/JourneyBatchPreviewV3';
import {visitStatusLabel,sameWorkspaceVisit} from '../features/workspace-ux-policy';
import { useActionAccess } from '../lib/action-access';
/**
 * One-stop physician UI for SHMS multi-specialty AI Journey pilot.
 * Clinical approval is EXPLICIT and physician-authorized in S3.
 * Optimization is preview-only. It never creates an appointment or Visit.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { journeyAiApi, type JourneySnapshot, type PlanRead, type JourneyAiPreview, type ApprovedStep, type AiProposalStatus, type AiExecution } from '../features/journey-ai-api';
import { listServiceCatalog, type ServiceCatalog } from '../features/service-catalog-api';

const ID = /^[a-f\d]{24}$/i;
const FIELD = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const P = 'panel p-4 sm:p-5 space-y-3';
function message(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as { error?: { code?: string; message?: string } } | undefined;
    return [data?.error?.code, data?.error?.message].filter(Boolean).join(' — ') ||
      `Không gọi được API (${error.response?.status ?? 'network'}).`;
  }
  return error instanceof Error ? error.message : 'Không thể xử lý yêu cầu.';
}
function localToday(): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date());
  const v = (x: string) => p.find(q => q.type === x)?.value ?? '';
  return `${v('year')}-${v('month')}-${v('day')}`;
}
function clock(minute: number): string {
  if (!Number.isFinite(minute)) return '—';
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}
export function JourneyAiPage() {
  const actionAccess = useActionAccess();
  const [params, setParams] = useSearchParams();
  const urlVisitId = params.get('visitId')?.trim().toLowerCase() ?? '';
  const [visitId, setVisitId] = useState(urlVisitId);
  const [snapshot, setSnapshot] = useState<JourneySnapshot | null>(null);
  const [plan, setPlan] = useState<PlanRead | null>(null);
  const [services, setServices] = useState<Record<string, ServiceCatalog[]>>({});
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  const [dependencies,setDependencies]=useState<Record<string,string[]>>({});
  const [clinicalProof, setClinicalProof] = useState<{ status: string; blockers: string[] } | null>(null);
  const [occupancy, setOccupancy] = useState<{ status: string; blockers: string[] } | null>(null);
  const [preview, setPreview] = useState<JourneyAiPreview | null>(null);
  const [proposal, setProposal] = useState<AiProposalStatus | null>(null);
  const [execution, setExecution] = useState<AiExecution | null>(null);
  const applyKey = useRef<string | null>(null);
  const [busy, setBusy] = useState('');
  const [clockNow,setClockNow]=useState(Date.now);
  useEffect(()=>{const t=window.setInterval(()=>setClockNow(Date.now()),1000);return()=>window.clearInterval(t);},[]);
  const expired=!!proposal&&proposal.status==='PROPOSED'&&Date.parse(proposal.expiresAt)<=clockNow;
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const requestKey = useRef<{key:string;fingerprint:string}|null>(null);
  const clean = visitId.trim().toLowerCase();
  const sameLoadedVisit=sameWorkspaceVisit(snapshot?.request.visitId,clean);
  const access=useStaffAccess();
  const visitNames=useDisplayReferences('visits',sameLoadedVisit?[clean]:[]);
  const currentVisit=visitNames?.visits?.find(v=>v.id===clean);
  const doctors=useQuery({queryKey:['journey-display','doctors',access.staffId],queryFn:loadAllPractitioners,enabled:access.can('apt.schedule.read')&&!!preview&&sameLoadedVisit,retry:false,staleTime:15000});
  const rooms=useQuery({queryKey:['journey-display','rooms',access.staffId],queryFn:loadAllActiveConsultationRooms,enabled:access.can('cfg.room.read')&&!!preview&&sameLoadedVisit,retry:false,staleTime:15000});
  const doctorNames=access.can('apt.schedule.read')&&doctors.isSuccess&&!doctors.isError?doctors.data.map(d=>({id:d.practitionerId,name:d.fullName,code:d.staffCode})):undefined;
  const roomNames=access.can('cfg.room.read')&&rooms.isSuccess&&!rooms.isError?rooms.data.map(r=>({id:r.id,name:r.name,code:r.roomCode})):undefined;
  const extra = snapshot?.steps.filter(s => s.kind === 'ADDITIONAL') ?? [];
  const hasToday = snapshot?.serviceDate === localToday();
  const canApprove = !!snapshot && plan?.status !== 'APPROVED' &&
    snapshot.primaryVisit.status === 'IN_EXAMINATION' && extra.length > 0;


  const loadEpoch=useRef(0);
  const load = useCallback(async (targetVisitId: string) => {
    const epoch=++loadEpoch.current;
    const id = targetVisitId.trim().toLowerCase();

    setError('');
    setInfo('');
    setPreview(null);
    setClinicalProof(null);
    setOccupancy(null);
    setSnapshot(null);
    setPlan(null);
    setServices({});
    setSelected({});
    setDependencies({});
    setConfirm(false);
    setProposal(null);
    setExecution(null);
    applyKey.current = null;
    requestKey.current = null;

    if (!ID.test(id)) {
      setError('Visit ID phải gồm 24 ký tự hex.');
      return;
    }

    setBusy('load');

    try {
      const [s, r, p, latest, run] = await Promise.all([
        journeyAiApi.snapshot(id),
        journeyAiApi.request(id),
        journeyAiApi.readPlan(id),
        journeyAiApi.latest(id),
        journeyAiApi.execution(id),
      ]);

      if(epoch!==loadEpoch.current)return;

      if (
        r.visitId !== id ||
        s.request.visitId !== id ||
        r.serviceDate !== s.serviceDate
      ) {
        throw new Error('Journey Request không khớp Visit.');
      }

      const addons = s.steps.filter(
        x => x.kind === 'ADDITIONAL'
      );

      const listing: Record<string, ServiceCatalog[]> = {};
      const choices: Record<string, string> = {};

      for (const step of (
        p.status === 'APPROVED' ? [] : addons
      )) {
        const all: ServiceCatalog[] = [];

        for (let page = 1; page <= 30; page++) {
          const result = await listServiceCatalog({
            page,
            limit: 50,
            status: 'ACTIVE',
            serviceType: 'EXAM',
            specialtyId: step.specialtyId,
          });

          all.push(...result.data);

          if (!result.pagination.hasMore) break;

          if (page === 30) {
            throw new Error(
              'Danh mục dịch vụ vượt giới hạn đọc; không cắt bớt.'
            );
          }
        }

        const ids = new Set(
          step.serviceChoices.map(q => q.serviceId)
        );

        listing[step.specialtyId] = all.filter(
          service => ids.has(service.id)
        );

        if (listing[step.specialtyId].length === 1) {
          choices[step.specialtyId] =
            listing[step.specialtyId][0].id;
        }
      }

      if(epoch!==loadEpoch.current)return;
      setProposal(latest);
      setExecution(run);
      setSnapshot(s);
      setPlan(p);
      setServices(listing);
      setSelected(choices);

      setInfo(
        p.status === 'APPROVED'
          ? 'Kế hoạch đã được bác sĩ duyệt trong S3.'
          : 'Dữ liệu đã tải. Bác sĩ kiểm tra các chuyên khoa bổ sung trước khi phê duyệt.'
      );
    } catch (e) {
      if(epoch===loadEpoch.current)setError(message(e));
    } finally {
      if(epoch===loadEpoch.current)setBusy('');
    }
  }, []);

useEffect(() => {
  if (!urlVisitId) {
    loadEpoch.current++;
    setBusy('');
    setVisitId('');
    setSnapshot(null);
    setPlan(null);
    setPreview(null);
    setProposal(null);
    setExecution(null);
    return;
  }

  setVisitId(urlVisitId);

  if (!ID.test(urlVisitId)) {
    setError('Visit ID trên URL không hợp lệ.');
    return;
  }

  void load(urlVisitId);
}, [urlVisitId, load]);

function handleLoadClick() {
  const id = visitId.trim().toLowerCase();

  if (!ID.test(id)) {
    setError('Visit ID phải gồm 24 ký tự hex.');
    return;
  }

  if (id === urlVisitId) {
    void load(id);
  } else {
    setParams({ visitId: id });
  }
}



  async function approve() {
    if (!actionAccess.canNow("cln.record.sign")) return;
    if (!sameLoadedVisit || !canApprove || !confirm || busy) return;
    setError(''); setInfo(''); setBusy('approve');
    try {
      const steps: ApprovedStep[] = extra.map((step, index) => {
        const service = services[step.specialtyId]?.find(x => x.id === selected[step.specialtyId]);
        if (!service) throw new Error(`Chọn dịch vụ khám cho ${step.specialtyName}.`);
        if (service.durationMinutes !== 30) throw new Error(`Dịch vụ ${service.name} phải có thời lượng 30 phút trong demo slot hiện tại.`);
        return {
          stepId: `STEP_${index + 1}`, specialtyId: step.specialtyId, serviceCode: service.serviceCode,
          serviceType: 'EXAM', durationMinutes: 30, resultLagMinutes: 0, dependsOn: (dependencies[step.specialtyId]??[]).map(id=>`STEP_${extra.findIndex(x=>x.specialtyId===id)+1}`)
        };
      });
      const fingerprint=JSON.stringify([clean,snapshot!.primaryVisit.version,steps]);
      if(requestKey.current&&requestKey.current.fingerprint!==fingerprint)throw new Error('Yêu cầu duyệt trước chưa xác nhận. Tải lại lượt khám và đối chiếu kế hoạch trước khi thay đổi nội dung.');
      const key=requestKey.current?.key??crypto.randomUUID();
      requestKey.current={key,fingerprint};
      const saved = await journeyAiApi.approvePlan(clean, snapshot!.primaryVisit.version, steps, key);
      setPlan(saved); requestKey.current = null;
      setInfo('S3 đã lưu kế hoạch khám bổ sung. Đảm bảo Journey Outbox và S2 Inbox worker đang chạy.');
    } catch (e) { setError(message(e)); }
    finally { setBusy(''); }
  }
  async function checkEvidence() {
    if(!sameLoadedVisit||busy)return;
    setError(''); setInfo(''); setBusy('evidence');
    try {
      const [a, b] = await Promise.all([journeyAiApi.clinicalProof(clean), journeyAiApi.occupancy(clean)]);
      setClinicalProof(a); setOccupancy(b);
      setInfo('Đã đối chiếu Clinical Proof và Resource Occupancy.');
    } catch (e) { setError(message(e)); }
    finally { setBusy(''); }
  }
  async function solve() {
    if(!sameLoadedVisit||busy)return;
    if (!actionAccess.canNow(["vis.visit.read","cln.record.read"])) return;
    const epoch=loadEpoch.current;
    setError(''); setInfo(''); setBusy('preview'); setPreview(null); setProposal(null);
    try {
      const result = await journeyAiApi.prepare(clean);
      if(epoch!==loadEpoch.current)return;
      setPreview(result.preview);
      if(!result.proposalId){setInfo(result.preview.status==='INFEASIBLE'?'Không có lịch hợp lệ theo snapshot hiện tại. Kiểm tra tài nguyên và tải lại bằng chứng.':'Chưa tìm được lịch hợp lệ trong giới hạn chạy. Có thể thử lại; chưa có đề xuất mới.');return;}
      const latest = await journeyAiApi.latest(clean);
      if(epoch!==loadEpoch.current)return;
      if(!latest||latest.id!==result.proposalId){setPreview(null);throw new Error('Đề xuất mới nhất đã thay đổi. Tải lại lượt khám trước khi xác nhận.');}
      setProposal(latest); applyKey.current = null;
      setInfo('AI đã lưu đề xuất có thời hạn. Chưa đặt chỗ. Bác sĩ được phân công hoặc lễ tân có quyền xác nhận hành trình có thể Apply.');
    } catch (e) { if(epoch===loadEpoch.current)setError(message(e)); }
    finally { if(epoch===loadEpoch.current)setBusy(''); }
  }
  async function apply() {
    if(!sameLoadedVisit||busy)return;
    if (!actionAccess.canNow(["vis.visit.read","apt.journey.apply"])) return;
    if (!proposal || proposal.status !== 'PROPOSED' || Date.parse(proposal.expiresAt)<=Date.now()) return;
    if (!window.confirm('Bệnh nhân đã đồng ý với phương án này? Xác nhận đặt TẤT CẢ lịch khám bổ sung vào S2. Nếu dữ liệu thay đổi hệ thống sẽ từ chối toàn bộ.')) return;
    setError(''); setInfo(''); setBusy('apply');
    const key = applyKey.current ?? crypto.randomUUID(); applyKey.current = key;
    try {
      const result = await journeyAiApi.apply(clean, proposal.id, key);
      setExecution(await journeyAiApi.execution(clean));
      setProposal(await journeyAiApi.latest(clean));
      applyKey.current = null;
      setInfo(result.replayed ? 'Yêu cầu đã áp dụng trước đó; không tạo lịch trùng.' : 'Đã Apply: S2 tạo Appointment và giữ slot nguyên tử.');
    } catch (e) { setError(message(e)); }
    finally { setBusy(''); }
  }
  async function refreshExecution() {
    if(!sameLoadedVisit||busy)return;
    setBusy('refresh'); setError('');
    try { setExecution(await journeyAiApi.execution(clean)); setProposal(await journeyAiApi.latest(clean)); setPreview(null); }
    catch (e) { setError(message(e)); } finally { setBusy(''); }
  }
  return <div className="mx-auto max-w-6xl space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-2xl font-bold text-slate-800">AI tối ưu hành trình khám nhiều khoa</h1>
        <p className="mt-2 text-sm text-slate-500">CP-SAT đề xuất lịch khám. Bước Apply riêng dùng giao dịch đặt chỗ S2, không tự động cập nhật khi chỉ Preview.</p></div>
      <Link className="rounded-lg border px-3 py-2 text-sm text-blue-700" to="/examinations">Mở phiếu khám bác sĩ</Link>
    </div>
    {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
    {info && <div role="status" className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800">{info}</div>}
    <WorkSteps steps={['Chọn lượt khám','Duyệt kế hoạch','Xác minh khám chính','Tối ưu / xem trước','Áp dụng']} current={!sameLoadedVisit?0:execution&&execution.status!=='NOT_APPLIED'?4:preview?3:clinicalProof?3:plan?.status==='APPROVED'?2:1}/>
    <WorkHint>AI chỉ đề xuất thứ tự và thời gian dự kiến. Nhân viên có thẩm quyền kiểm tra ràng buộc và xác nhận áp dụng riêng; không tự tạo lượt khám khi xem trước.</WorkHint>
    <section className={P}><h2 className="font-semibold text-slate-800">1. Chọn lượt khám cần tối ưu</h2>
      <p className="mb-3 mt-1 text-sm text-slate-500">Lễ tân đã tiếp nhận và ghi nhu cầu khám nhiều khoa. Chọn bệnh nhân theo ngày hoặc dùng ID kỹ thuật, sau đó tải yêu cầu.</p>
      <VisitLookup value={visitId} onPick={setVisitId} disabled={!!busy}/><div className="flex flex-wrap gap-2"><input aria-label="Visit ID" className={`${FIELD} min-w-0 flex-1 font-mono`} disabled={!!busy} placeholder="Visit ID (24 ký tự)" value={visitId} onChange={e => setVisitId(e.target.value)} />
        <button
          className="btn-primary rounded-lg px-5 py-2 disabled:opacity-50"
          disabled={!!busy}
          onClick={handleLoadClick}
        >
          Tải yêu cầu hành trình
        </button>
      </div>
      {snapshot&&!sameLoadedVisit&&<WorkHint tone="warning">Lượt khám đã thay đổi. Tải yêu cầu mới trước khi thao tác để tránh xử lý nhầm bệnh nhân.</WorkHint>}{snapshot && sameLoadedVisit && <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
        <div>Ngày khám: <strong>{snapshot.serviceDate}</strong></div>
        <div>Lượt khám: <strong>{visitStatusLabel(snapshot.primaryVisit.status)}</strong></div>
        <div> Chuyên khoa : <strong>{snapshot.steps.length}</strong></div>
      </div>}
      {snapshot && sameLoadedVisit && !hasToday && <p className="mt-2 text-sm text-amber-700">Visit không thuộc hôm nay ({localToday()}). Chức năng AI thời gian thực sẽ không chạy cho ca cũ.</p>}
    </section>
    {snapshot && sameLoadedVisit && <section className={P}><h2 className="font-semibold text-slate-800">2. Bác sĩ phê duyệt kế hoạch khám bổ sung (S3)</h2>
      <p className="mt-1 text-sm text-slate-500">Chỉ bác sĩ đang được phân công Visit và có quyền S3 mới được duyệt. Thao tác duyệt không tự kê đơn, tạo Visit hay xếp hàng.</p>
      <div className="my-3 flex flex-wrap gap-2">{snapshot.steps.map(s => <span key={s.specialtyId} className="rounded-lg bg-slate-100 px-3 py-1.5 text-sm">{s.kind === 'PRIMARY' ? 'Khám chính' : 'Bổ sung'}: {s.specialtyName}</span>)}</div>
      {plan?.status === 'APPROVED' ? <div className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">Đã phê duyệt · phiên bản {plan.plan?.clinicalVersion}. Không được phê duyệt lần hai để đổi ngầm kế hoạch.
        <div className="mt-2">{plan.plan?.steps.map(s => <div key={s.stepId}>{s.serviceCode} — {s.durationMinutes} phút</div>)}</div></div>
        : <div className="space-y-3">
          {extra.map(s => <div key={s.specialtyId} className="rounded-lg border border-slate-100 p-3">
            <div className="mb-2 text-sm font-semibold">{s.specialtyName}</div>
            <select aria-label={`Dịch vụ ${s.specialtyName}`} className={FIELD} value={selected[s.specialtyId] ?? ''} onChange={e => {setSelected(v => ({ ...v, [s.specialtyId]: e.target.value }));setConfirm(false);}}>
              <option value="">Chọn dịch vụ EXAM có trong danh mục</option>
              {(services[s.specialtyId] ?? []).map(service => <option key={service.id} value={service.id}>{service.name} · {service.serviceCode} · {service.durationMinutes} phút</option>)}
            </select>
            {extra.slice(0,extra.findIndex(x=>x.specialtyId===s.specialtyId)).length>0&&<fieldset className="mt-3 space-y-1" disabled={!!busy}><legend className="text-xs font-semibold">Chỉ khám sau khi hoàn thành (tùy chọn)</legend>{extra.slice(0,extra.findIndex(x=>x.specialtyId===s.specialtyId)).map(before=><label key={before.specialtyId} className="flex gap-2 text-sm"><input type="checkbox" checked={(dependencies[s.specialtyId]??[]).includes(before.specialtyId)} onChange={e=>{const checked=e.target.checked;setDependencies(old=>({...old,[s.specialtyId]:checked?[...(old[s.specialtyId]??[]),before.specialtyId]:(old[s.specialtyId]??[]).filter(id=>id!==before.specialtyId)}));setConfirm(false);}}/>{before.specialtyName}</label>)}</fieldset>}
            {!(services[s.specialtyId] ?? []).length && <p className="mt-2 text-sm text-amber-700">Chưa có dịch vụ EXAM ACTIVE tương ứng. Cần cấu hình danh mục dịch vụ S2.</p>}
          </div>)}
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)} />
            Tôi là bác sĩ phụ trách, đã kiểm tra chỉ định khám bổ sung và xác nhận chuyên môn. Các bước chỉ phụ thuộc nhau khi bác sĩ chọn rõ ở trên. Ràng buộc này áp dụng cho lịch dự kiến; nhân viên vẫn cần kiểm tra thứ tự thực tế khi tiếp nhận.</label>
          <button className="btn-primary rounded-lg px-4 py-2 disabled:opacity-50" disabled={(!canApprove || !confirm || !!busy) || !actionAccess.can("cln.record.sign")} onClick={actionAccess.protect("cln.record.sign", () => void approve())} data-required-permission={String(("cln.record.sign"))}>
            Phê duyệt kế hoạch trong S3</button>
          {snapshot.primaryVisit.status !== 'IN_EXAMINATION' && <p className="text-sm text-amber-700">Chỉ phê duyệt khi Visit đang IN_EXAMINATION. Nếu đã ký mà chưa có kế hoạch, phải tạo ca demo mới theo đúng quy trình.</p>}
        </div>}
    </section>}
    {snapshot && sameLoadedVisit && <section className={P}><h2 className="font-semibold text-slate-800">3. Hoàn tất khám chính và xác minh bằng chứng</h2>
      <p className="mt-2 text-sm text-slate-600">Tại trang Khám bệnh: hoàn thiện phiếu, chẩn đoán đúng ca demo và ký. S3 Clinical Outbox và S2 Clinical Inbox phải xử lý xong để Visit thành <code>CLINICALLY_COMPLETED</code>.</p>
      <button type="button" className="btn-soft mt-3 mr-2" disabled={!!busy} onClick={handleLoadClick}>Tải lại lượt khám sau khi ký</button>
      <button className="mt-3 rounded-lg border border-blue-300 px-4 py-2 text-sm text-blue-700 disabled:opacity-50" onClick={() => void checkEvidence()} disabled={!!busy}>Kiểm tra Clinical + Occupancy</button>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg bg-slate-50 p-3 text-sm">Clinical Proof: <strong>{clinicalProof?.status ?? 'Chưa kiểm tra'}</strong>{!!clinicalProof?.blockers?.length && <p className="mt-1 text-amber-800">{clinicalProof.blockers.join(', ')}</p>}</div>
        <div className="rounded-lg bg-slate-50 p-3 text-sm">Resource Occupancy: <strong>{occupancy?.status ?? 'Chưa kiểm tra'}</strong>{!!occupancy?.blockers?.length && <p className="mt-1 text-amber-800">{occupancy.blockers.map(code=>code.startsWith('S2_QUEUE_HISTORY_')||code==='S2_MULTIPLE_ACTIVE_QUEUES_PER_VISIT'||code==='S2_MULTIPLE_QUEUES_PER_VISIT'?`Lịch sử hàng chờ chưa được xác minh (${code}). Cần đối soát lượt khám; không xóa phiếu lịch sử.`:code).join(' · ')}</p>}</div>
      </div>
    </section>}
    {snapshot && sameLoadedVisit && <section className={P}><h2 className="font-semibold text-slate-800">4. Chạy AI tối ưu lịch khám bổ sung</h2>
      <p className="mt-1 text-sm text-slate-500">Chỉ sử dụng slot tương lai còn chỗ, cùng bác sĩ/phòng hợp lệ và không trùng lịch còn hiệu lực của bệnh nhân. Lịch khám đã hoàn tất có bằng chứng kết thúc phục vụ không còn chặn thời gian tương lai của bệnh nhân; không giải phóng slot bác sĩ.</p>
      <button className="btn-primary mt-3 rounded-lg px-5 py-2 disabled:opacity-50" onClick={actionAccess.protect(["vis.visit.read","cln.record.read"], () => void solve())} disabled={(!!busy || !hasToday || plan?.status !== 'APPROVED' || !['CLINICALLY_COMPLETED','CLOSED'].includes(snapshot.primaryVisit.status) || (execution!==null&&execution.status!=='NOT_APPLIED')) || !actionAccess.can(["vis.visit.read","cln.record.read"])} data-required-permission={String((["vis.visit.read","cln.record.read"]))}>
        {busy === 'preview' ? 'Đang tính toán...' : 'Chạy CP-SAT và lưu đề xuất'}</button>
      {preview && <div className="mt-4 space-y-3">
        <p className="text-sm"><b>Bệnh nhân: </b>{currentVisit?displayPatient(visitNames?.visits,clean,currentVisit.patientId):'Chưa tra được tên bệnh nhân'}</p><div className="text-sm"><strong>Solver:</strong> {preview.status} · <strong>Ngày:</strong> {preview.serviceDate} · <strong>Booking:</strong> Chưa áp dụng</div>
        {(preview.status === 'OPTIMAL' || preview.status === 'FEASIBLE') && <>
          <div className="overflow-x-auto"><table className="w-full border-collapse text-left text-sm"><thead><tr className="border-b"><th className="p-2">Bước khám</th><th className="p-2">Bắt đầu</th><th className="p-2">Kết thúc</th><th className="p-2">Bác sĩ/phòng</th></tr></thead>
            <tbody>{preview.schedule.map((s, i) => <tr key={`${s.stepId}-${i}`} className="border-b"><td className="p-2">{s.serviceCode}</td><td className="p-2 font-semibold">{clock(s.startMinute)}</td><td className="p-2">{clock(s.endMinute)}</td>
              <td className="p-2 text-xs">{(s.resourceIds ?? (s.resourceId ? [s.resourceId] : [])).filter(x => x.startsWith('D:') || x.startsWith('R:')).map(x=>solverResourceLabel(x,doctorNames,roomNames)).join(' · ')}</td></tr>)}</tbody></table></div>
          <p className="text-sm">Thời gian còn lại dự kiến: <strong>{preview.patientMetrics[0]?.journeyMinutes ?? '—'} phút</strong> · Chờ ban đầu: <strong>{preview.patientMetrics[0]?.initialWaitMinutes ?? '—'} phút</strong>.</p>
        </>}
        {preview.comparison&&<JourneyEvaluation comparison={preview.comparison}/>}
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Kết quả tính toán chưa giữ chỗ. Chỉ xác nhận nếu có đề xuất hợp lệ và đã kiểm tra thông tin bệnh nhân, bác sĩ, phòng.</p>
      </div>}
    </section>}
    {snapshot && sameLoadedVisit && <JourneyBatchPreviewV3 key={clean} visitId={clean} disabled={!!busy||!hasToday||plan?.status!=='APPROVED'||!actionAccess.can(["vis.visit.read","cln.record.read"])}/>}
    {snapshot && sameLoadedVisit && <section className={P}>
      <h2 className="font-semibold text-slate-800">5. Xác nhận áp dụng và theo dõi hành trình</h2>
      <p className="mt-2 text-sm text-slate-600">Bác sĩ được phân công hoặc lễ tân cùng cơ sở có quyền <code>apt.journey.apply</code> xác nhận đề xuất hợp lệ. Tất cả bước được commit cùng nhau trong S2.</p>
      {proposal && <div className="mt-3 rounded-lg border border-slate-200 p-3 text-sm space-y-2">
        <p>Proposal: <strong className="font-mono">{proposal.id}</strong></p>
        <p>Trạng thái: <strong>{proposal.status}</strong> · Hết hạn: <strong>{new Date(proposal.expiresAt).toLocaleTimeString('vi-VN')}</strong></p>
        {proposal.steps.map(s => <div key={s.stepId} className="text-slate-600">{s.stepId} · {new Date(s.startAt).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' })} · Slot {s.slotId}</div>)}
        <button className="btn-primary rounded-lg px-4 py-2 disabled:opacity-50" disabled={(!!busy || proposal.status !== 'PROPOSED' || expired) || !actionAccess.can(["vis.visit.read","apt.journey.apply"])}
          onClick={actionAccess.protect(["vis.visit.read","apt.journey.apply"], () => void apply())} data-required-permission={String((["vis.visit.read","apt.journey.apply"]))}>{busy === 'apply' ? 'Đang đặt lịch...' : 'Xác nhận đặt lịch bổ sung'}</button>
        <div className="rounded-lg bg-slate-50 p-3 space-y-1 text-sm" aria-live="polite">
          {proposal.status==='PROPOSED'&&!expired&&<p>Đề xuất còn hiệu lực: {Math.max(0,Math.ceil((Date.parse(proposal.expiresAt)-clockNow)/1000))} giây.</p>}
          {!actionAccess.can('vis.visit.read')&&<p className="text-amber-800">Thiếu quyền xem lượt khám (vis.visit.read).</p>}
          {!actionAccess.can('apt.journey.apply')&&<p className="text-amber-800">Thiếu quyền xác nhận hành trình AI (apt.journey.apply). Liên hệ quản trị viên hoặc lễ tân có quyền.</p>}
          {busy&&<p>Đang xử lý yêu cầu khác.</p>}
          {proposal.status==='APPLIED'&&<p className="text-emerald-700">Đã xác nhận đặt lịch bổ sung; không cần áp dụng lại.</p>}
          {proposal.status==='PROPOSED'&&!expired&&actionAccess.can(['vis.visit.read','apt.journey.apply'])&&!busy&&<p className="text-emerald-700">Có thể xác nhận nếu tài nguyên và lịch bệnh nhân chưa thay đổi.</p>}
        </div>
        {(proposal.status === 'EXPIRED' || expired) && <p className="text-amber-700">Proposal đã hết hạn. Bác sĩ cần chạy CP-SAT lại trước khi Apply.</p>}
      </div>}
      {!proposal && <p className="mt-3 text-sm text-slate-500">Chưa có proposal. Bác sĩ hãy chạy CP-SAT trước; sau đó bác sĩ được phân công hoặc lễ tân có quyền xác nhận đề xuất.</p>}
      <button className="mt-3 rounded-lg border px-4 py-2 text-sm text-blue-700 disabled:opacity-50" disabled={!!busy} onClick={() => void refreshExecution()}>Tải trạng thái hành trình đã áp dụng</button>
      {execution?.status === 'NOT_APPLIED' && <p className="mt-2 text-sm text-slate-500">Chưa có lịch bổ sung được xác nhận.</p>}
      {execution && execution.status !== 'NOT_APPLIED' && <div className="mt-3 space-y-2 text-sm">
        <p><strong>Journey: {execution.status}</strong></p>
        {execution.steps.map(step => <div key={step.stepId} className="rounded-lg bg-slate-50 p-3">
          <strong>{step.stepId}</strong> · Appointment <code>{step.appointmentId}</code>
          <p>Lịch hẹn: {step.appointmentStatus} · Lượt khám: {step.visitStatus?visitStatusLabel(step.visitStatus):'Chưa tiếp nhận'} · Hàng đợi: {step.queueStatus ?? 'Chưa có'}</p>
          <p>Dự kiến: {step.startAt?new Date(step.startAt).toLocaleTimeString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour:'2-digit',minute:'2-digit'}):'—'} – {step.endAt?new Date(step.endAt).toLocaleTimeString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour:'2-digit',minute:'2-digit'}):'—'} · Tiếp nhận thực tế: {step.checkedInAt?new Date(step.checkedInAt).toLocaleTimeString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour:'2-digit',minute:'2-digit'}):'Chưa có'}</p>
          {!!step.attention?.length&&<WorkHint tone="warning">Cần điều phối kiểm tra: {step.attention.join(' · ')}. AI không tự thay đổi lịch đã xác nhận.</WorkHint>}
          {step.visitId && <Link className="text-blue-700 underline" to={`/examinations?visitId=${step.visitId}`}>Mở Visit S3</Link>}
        </div>)}
        <div className="flex flex-wrap gap-3"><Link to="/reception" className="text-blue-700 underline">Tiếp nhận Appointment bổ sung</Link><Link to="/queue" className="text-blue-700 underline">Theo dõi hàng chờ</Link></div>
      </div>}
    </section>}
  </div>;
}
