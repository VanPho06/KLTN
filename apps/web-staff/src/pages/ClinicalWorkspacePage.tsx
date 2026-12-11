import { RoomWorkflowPanel } from '../components/clinical-workspace/RoomWorkflowPanel';
import { DiagnosticProgress } from '../components/clinical-workspace/DiagnosticProgress';
import { ClinicalHistoryWorkspace } from '../components/clinical-workspace/ClinicalHistoryWorkspace';
import { ClinicalSummary } from '../components/clinical-workspace/ClinicalSummary';
import { VitalsBatchPanel, VitalsTrend } from '../components/clinical-workspace/VitalsBatchPanel';
import { IcdPicker } from '../components/clinical-workspace/IcdPicker';
import {dirtyGroups,vitalError} from '../components/clinical-workspace/draft-vitals-policy';
import { DraftGuardContext, DirtyGroups, DraftStatus, useServerDraft, useDirtyFlag, useAnyDirty, useDebounced, same } from '../components/clinical-workspace/draft-guard';
import { clinicalStatus, visitGroup } from '../components/clinical-workspace/display';
import {diagnosisErrors,normalizeDiagnosisRows} from '../components/clinical-workspace/diagnosis-workflow-policy';
import {PrescriptionScheduleFields} from '../components/clinical-workspace/PrescriptionScheduleFields';
import {rxFormError} from '../features/prescription-schedule-policy';
const equalDiagnosisRows=(a:Diagnosis[],b:Diagnosis[])=>same(normalizeDiagnosisRows(a),normalizeDiagnosisRows(b));
const normalizedRx=(rows:PrescriptionItem[])=>rows.map(x=>({...x,dose:x.dose.includes('.')?x.dose.replace(/0+$/,'').replace(/\.$/,''):x.dose,prescribedQuantity:x.prescribedQuantity.includes('.')?x.prescribedQuantity.replace(/0+$/,'').replace(/\.$/,''):x.prescribedQuantity,frequency:x.frequency.trim(),instruction:x.instruction.trim(),timesOfDay:[...x.timesOfDay].sort()}));
const equalRx=(a:PrescriptionItem[],b:PrescriptionItem[])=>same(normalizedRx(a),normalizedRx(b));
import { textMatches } from '../features/front-desk-display';
import { useStaffAccess } from '../lib/staff-access';
import { Link } from 'react-router-dom';
import { useActionAccess } from '../lib/action-access';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity, AlertTriangle, ArrowRight, BookOpen, CheckCircle2, ClipboardList,
  FileCheck2, FilePenLine, FlaskConical, HeartPulse, Loader2, Plus, Printer,
  RefreshCw, Search, ShieldAlert, Stethoscope, Trash2, Pill, LockKeyhole,
} from 'lucide-react';
import { PageHead, Panel, Badge, Field, Modal } from '../components/UI';
import { NursingIntakeReview } from './NursingIntakeReview';
import { getReceptionVisits, type Visit } from '../features/reception-api';
import {
  clinicalApi, clinicalError, EMPTY_DRAFT, isRecordMissing,
  type ClinicalRecord, type DraftContent, type Diagnosis, type Drug, type PrescriptionItem,
  type DiagnosticItem, type DiagnosticService, type ObservationType, type Observation, type PatientAlert,
} from '../features/clinical-api';

const objectId = /^[a-f0-9]{24}$/i;
const newId = () => crypto.randomUUID();
const labels: Record<keyof DraftContent, string> = {
  chiefComplaint: 'Lý do khám', history: 'Tiền sử / bệnh sử', examination: 'Khám lâm sàng',
  assessment: 'Đánh giá', plan: 'Hướng xử trí', followUp: 'Hẹn tái khám / dặn dò',
};
const blockers: Record<string, string> = {
  PRIMARY_DIAGNOSIS_REQUIRED: 'Chưa có chẩn đoán chính', MISSING_REQUIRED_CONTENT: 'Thiếu nội dung bệnh án',
  RECORD_NOT_IN_PROGRESS: 'Phiếu chưa ở trạng thái đang khám', VISIT_NOT_IN_EXAMINATION: 'Lượt khám chưa ở trạng thái đang khám',
  DRAFT_PRESCRIPTION_PENDING: 'Còn toa thuốc nháp chưa ký', DIAGNOSTIC_DRAFT_PENDING: 'Còn chỉ định CLS nháp',
  DIAGNOSTIC_ORDERS_PENDING: 'Còn chỉ định CLS đang xử lý', DIAGNOSES_INVALID: 'Chẩn đoán chưa hợp lệ',
};
const tabs = [
  ['record', 'Phiếu khám', FilePenLine], ['diagnosis', 'Chẩn đoán', ClipboardList],
  ['vitals', 'Sinh hiệu', Activity], ['alerts', 'Cảnh báo', ShieldAlert],
  ['prescriptions', 'Đơn thuốc', Pill], ['diagnostics', 'Chỉ định CLS', FlaskConical],
  ['history', 'Bệnh sử', BookOpen],
] as const;
type Tab = typeof tabs[number][0];
function vietnamToday() {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const get = (type: string) => parts.find(x => x.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
function when(value?: string | null) { return value ? new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '—'; }
function ErrorLine({ error }: { error: unknown }) {
  return <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 text-rose-700 p-3 text-sm">{clinicalError(error)}</div>;
}
function EmptyLine({ children }: { children: React.ReactNode }) {
  return <div className="py-10 text-center text-sm text-slate-500">{children}</div>;
}
function BusyButton({ onClick, disabled, busy, children, secondary = false, requiredPermission }: {
  onClick: () => void; disabled?: boolean; busy?: boolean; children: React.ReactNode; secondary?: boolean; requiredPermission?: string;
}) {
  return <button type="button" onClick={onClick} data-required-permission={requiredPermission} disabled={busy || disabled} className={`${secondary ? 'btn-soft' : 'btn-primary'} disabled:opacity-50 disabled:cursor-not-allowed`}>
    {busy ? <Loader2 size={15} className="animate-spin" /> : null}{children}
  </button>;
}
/** S3 is doctor-assigned: permissions are always verified by S3, never by this UI. */
export function ClinicalWorkspacePage({ startTab = 'record' }: { startTab?: Tab }) {
  const actionAccess = useActionAccess();
  const [date, setDate] = useState(vietnamToday);
  const [search, setSearch] = useState('');
  const [visitInput, setVisitInput] = useState('');
  const [visitId, setVisitId] = useState(() => new URLSearchParams(window.location.search).get('visitId') ?? '');
  const [tab, setTab] = useState<Tab>(startTab);
  const [visited,setVisited]=useState<Tab[]>([startTab]);
  const [visitFilter,setVisitFilter]=useState('all');
  const [collapsed,setCollapsed]=useState(false);
  const staff=useStaffAccess();
  const [dirtyMap,setDirtyMap]=useState<Record<string,boolean>>({});
  const dirty=Object.values(dirtyMap).some(Boolean);
  const setDirty=useCallback((key:string,value:boolean)=>setDirtyMap(p=>p[key]===value?p:{...p,[key]:value}),[]);
  const dirtyContext=useMemo(()=>({any:dirty,set:setDirty,map:dirtyMap}),[dirty,setDirty,dirtyMap]);
  const dirtyTabs=new Set(dirtyGroups(dirtyMap).map(g=>g.tab));
  const lock=useRef(false);
  const goTab=(t:Tab)=>{if(lock.current)return;setTab(t);setVisited(p=>p.includes(t)?p:[...p,t]);setError('');setNotice('');};
  useEffect(()=>{const before=(e:BeforeUnloadEvent)=>{if(dirty||lock.current){e.preventDefault();e.returnValue='';}};const link=(e:MouseEvent)=>{if(!dirty&&!lock.current)return;const a=(e.target as HTMLElement|null)?.closest?.('a[href]');if(a&&(!a.getAttribute('href')?.startsWith('#'))&&(lock.current||!window.confirm('Có nội dung chưa lưu. Rời màn hình?'))){e.preventDefault();e.stopPropagation();}};window.addEventListener('beforeunload',before);document.addEventListener('click',link,true);return()=>{window.removeEventListener('beforeunload',before);document.removeEventListener('click',link,true);};},[dirty]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const qc = useQueryClient();
  const visits = useQuery({ queryKey: ['s3', 'visits', date,staff.staffId], queryFn: () => getReceptionVisits(date), enabled:staff.ready, retry:false, refetchInterval:30000 });
  const listed=visits.data?.find(v=>v.id===visitId&&v.assignment.doctorId===staff.staffId);
  const onlyPreview=!!listed&&['WAITING','CHECKED_IN','CANCELLED'].includes(listed.status);
  const context = useQuery({ queryKey: ['s3', visitId, 'context'], enabled: objectId.test(visitId)&&staff.ready&&!onlyPreview, queryFn: () => clinicalApi.context(visitId),retry:false });
  const record = useQuery({
    queryKey: ['s3', visitId, 'record'], enabled: objectId.test(visitId) && !!context.data && !onlyPreview && staff.ready, retry:false,
    queryFn: async () => { try { return await clinicalApi.record(visitId); } catch (err) { if (isRecordMissing(err)) return null; throw err; } },
  });
  const ownVisits=useMemo(()=>(visits.data??[]).filter(v=>staff.ready&&v.assignment.doctorId===staff.staffId),[visits.data,staff.ready,staff.staffId]);
  const selection=useMemo(()=>ownVisits.filter(v=>(visitFilter==='all'||visitGroup(v.status)===visitFilter)&&textMatches(search,[v.visitCode,v.patientSnapshot?.fullName,v.patientSnapshot?.patientCode])),[ownVisits,search,visitFilter]);
  useEffect(()=>{if(listed&&context.data&&listed.version!==context.data.visit.version&&!onlyPreview){void qc.invalidateQueries({queryKey:['s3',visitId,'context']});void qc.invalidateQueries({queryKey:['s3',visitId,'record']});}},[listed?.version,context.data?.visit.version,onlyPreview,visitId,qc]);
  const current = !onlyPreview&&!context.isError&&staff.ready&&context.data&&context.data.visit.doctorId===staff.staffId?context.data.visit:undefined;
  const refresh = async () => {
    await Promise.all([qc.invalidateQueries({ queryKey: ['s3', visitId] }),qc.invalidateQueries({queryKey:['s3','visits']})]);
  };
  const perform = async (work: () => Promise<unknown>, message: string) => {
    if(lock.current)return false;lock.current=true;setBusy(true); setError(''); setNotice('');
    try { await work(); await refresh(); setNotice(message); return true; }
    catch (e) { try{await refresh();}catch{/* retain original error */}setError(clinicalError(e)); return false; }
    finally { lock.current=false;setBusy(false); }
  };
  function selectVisit(id: string) {
    if(id===visitId||lock.current)return;
    if(dirty&&!window.confirm('Lượt khám hiện có nội dung chưa lưu. Bỏ nội dung và chuyển bệnh nhân?'))return;
    setDirtyMap({});setVisitId(id); setVisitInput(''); setTab(startTab);setVisited([startTab]); setError(''); setNotice('');
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('visitId', id); else url.searchParams.delete('visitId');
    window.history.replaceState({}, '', url.pathname + url.search);
  }
  const workflow=useQuery({queryKey:['s3',visitId,'room-workflow'],queryFn:()=>clinicalApi.roomWorkflow(visitId),enabled:!!listed&&['WAITING','IN_EXAMINATION','WAITING_RESULTS'].includes(listed.status)&&actionAccess.can('cln.record.update-draft'),retry:false,refetchInterval:10000});
  const transitionPending=workflow.data?.state?.state==='PENDING';
  const recordValue = current&&!record.isError?record.data?.record:undefined;
  const canEdit = current?.status === 'IN_EXAMINATION' && !!recordValue && ['DRAFT', 'IN_PROGRESS'].includes(recordValue.status)&&!transitionPending;
  const canEditNotes=!!current&&['IN_EXAMINATION','WAITING_RESULTS'].includes(current.status)&&!!recordValue&&['DRAFT','IN_PROGRESS'].includes(recordValue.status)&&!transitionPending;
  return <>
    <PageHead title={startTab === 'vitals' ? 'Sinh hiệu & hồ sơ lâm sàng' : 'Khám bệnh'}
      desc="Không gian làm việc của bác sĩ · Lượt khám được phân công · Theo dõi và hoàn thiện bệnh án"
      actions={<button className="btn-soft" onClick={() => { void qc.invalidateQueries({ queryKey: ['s3'] }); }}><RefreshCw size={16} />Làm mới dữ liệu</button>} />
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">{([['waiting','Chờ khám'],['active','Đang khám'],['results','Chờ kết quả'],['done','Đã khám']] as const).map(([id,label])=><button type="button" key={id} aria-pressed={visitFilter===id} className={`work-kpi ${visitFilter===id?'border-blue-500 ring-1 ring-blue-100':''}`} onClick={()=>setVisitFilter(p=>p===id?'all':id)}><div className="text-xs text-slate-500">{label}</div><div className="text-2xl font-bold mt-1">{visits.isError||!visits.data?'—':ownVisits.filter(v=>visitGroup(v.status)===id).length}</div></button>)}</div>
    <div className={`grid ${collapsed?'':'xl:grid-cols-[260px_minmax(0,1fr)]'} gap-4 items-start`}>
      <Panel title="Lượt khám của tôi" icon={<ClipboardList size={18} />} action={<button className="btn-soft" type="button" aria-expanded={!collapsed} onClick={()=>setCollapsed(x=>!x)}>{collapsed?'Mở danh sách':'Thu gọn'}</button>}>
        {!collapsed&&<>
        <Field label="Ngày khám"><input type="date" className="field" value={date} onChange={e => setDate(e.target.value)} /></Field>
        <div className="relative mt-3 mb-3"><Search size={16} className="absolute top-3 left-3 text-slate-400" />
          <input className="field !pl-9" value={search} onChange={e => setSearch(e.target.value)} placeholder="Mã lượt, tên bệnh nhân..." aria-label="Tìm lượt khám" /></div>
        {visits.isLoading && <EmptyLine>Đang tải lượt khám...</EmptyLine>}
        {visits.error && <ErrorLine error={visits.error} />}
        <select aria-label="Lọc trạng thái lượt khám" className="field mb-3" value={visitFilter} onChange={e=>setVisitFilter(e.target.value)}>{[['all','Tất cả'],['waiting','Chờ khám'],['active','Đang khám'],['results','Chờ kết quả'],['done','Đã khám'],['other','Khác']].map(([id,label])=><option key={id} value={id}>{label}</option>)}</select>
        <div className="space-y-2 max-h-[560px] overflow-y-auto">
          {selection.map((v: Visit) => <button type="button" key={v.id} aria-pressed={visitId===v.id} onClick={() => selectVisit(v.id)}
            className={`w-full text-left rounded-xl border p-3 transition-colors ${visitId === v.id ? 'border-blue-500 bg-blue-50' : 'border-slate-200 hover:border-blue-200 hover:bg-slate-50'}`}>
            <div className="font-semibold text-sm text-slate-800">{v.patientSnapshot?.fullName ?? 'Chưa có tên'}</div>
            <div className="text-xs text-slate-500 mt-1">{v.visitCode} · {v.patientSnapshot?.patientCode}</div>
            <div className="flex justify-between gap-2 mt-2"><Badge>{clinicalStatus(v.status)}</Badge><ArrowRight size={15} className="text-slate-400" /></div>
          </button>)}
        </div>
        {!visits.isLoading && !visits.error && selection.length === 0 && <EmptyLine>Không có lượt khám phù hợp trong ngày.</EmptyLine>}
        <details className="border-t mt-4 pt-4"><summary className="text-xs font-semibold mb-2 text-slate-600 cursor-pointer">Hỗ trợ kỹ thuật: ID lượt khám</summary>
          <div className="flex gap-2"><input className="field min-w-0" value={visitInput} onChange={e => setVisitInput(e.target.value.trim())} placeholder="ObjectId 24 ký tự" aria-label="ID lượt khám" />
            <BusyButton secondary disabled={!objectId.test(visitInput)||busy} onClick={() => selectVisit(visitInput)}>Mở</BusyButton></div>
        </details></>}
      </Panel>
      <div key={visitId} className="min-w-0 space-y-4">
        <DraftGuardContext.Provider value={dirtyContext}>
        {!visitId && <Panel><EmptyLine>Chọn một lượt khám ở cột bên trái để bắt đầu thao tác S3.</EmptyLine></Panel>}
        {listed&&['WAITING','IN_EXAMINATION','WAITING_RESULTS'].includes(listed.status)&&<RoomWorkflowPanel key={visitId} visitId={visitId} workflow={workflow} busy={busy} dirty={dirty} perform={perform} onTab={goTab} />}
        {onlyPreview&&error&&<ErrorLine error={error}/>}{onlyPreview&&notice&&<p role="status" className="text-sm text-emerald-700">{notice}</p>}
        {onlyPreview&&listed&&<Panel title="Thông tin lượt khám"><div className="font-bold text-lg">{listed.patientSnapshot.fullName}</div><p className="text-sm mt-1">{listed.visitCode} · {clinicalStatus(listed.status)}</p><p className="text-sm text-slate-600 mt-3">Chưa thể mở bệnh án. Điều phối bệnh nhân theo hàng đợi trước khi bắt đầu khám.</p>{listed.assignment.roomId&&<Link className="btn-soft mt-3" to={'/queue?'+new URLSearchParams({roomId:listed.assignment.roomId,day:listed.serviceDate}).toString()}>Đến hàng đợi</Link>}</Panel>}
        {visitId && !onlyPreview && context.isPending && <Panel><EmptyLine>Đang xác thực lượt khám và phân quyền S3...</EmptyLine></Panel>}
        {visitId && !onlyPreview && context.error && <Panel><ErrorLine error={context.error} /></Panel>}
        {current && <>
          <div className="work-context">
            <div className="flex flex-wrap justify-between items-start gap-3"><div>
              <p className="text-xs text-blue-100 mb-1">LƯỢT KHÁM · {current.visitCode}</p>
              <h2 className="text-xl font-bold">{current.patientSnapshot.fullName}</h2>
              <p className="text-sm text-blue-100 mt-1">Mã bệnh nhân: {current.patientSnapshot.patientCode} · Ngày khám: {current.serviceDate}</p>
            </div><div className="text-right"><span className="inline-flex bg-white/15 rounded-full px-3 py-1.5 text-xs font-semibold">{clinicalStatus(current.status)}</span>
              <div className="text-xs text-blue-100 mt-2">Phiếu: {recordValue?clinicalStatus(recordValue.status):(record.isLoading?'Đang tải':'Chưa mở')}</div>
            </div></div>
          </div>
          <details className="rounded-2xl border bg-white p-3"><summary className="font-semibold cursor-pointer text-sm">Thông tin điều dưỡng trước khám</summary><div className="mt-3"><NursingIntakeReview visitId={visitId} /></div></details>
          {record.isLoading && <Panel><EmptyLine>Đang đọc phiếu khám...</EmptyLine></Panel>}
          {record.error && <ErrorLine error={record.error} />}
          {!record.isLoading && !record.error && record.data === null && <Panel title="Mở phiếu khám">
            <div className="text-sm text-slate-600 mb-4">Lượt khám chưa có phiếu. S3 chỉ cho mở phiếu khi trạng thái lượt khám là <b>Đang khám</b>.</div>
            <BusyButton busy={busy} disabled={(current.status !== 'IN_EXAMINATION') || !actionAccess.can("cln.record.open")} onClick={actionAccess.protect("cln.record.open", () => void perform(() => clinicalApi.open(visitId, current.version), 'Mở phiếu khám thành công.'))} requiredPermission={String(("cln.record.open"))}><Plus size={16} />Mở phiếu khám S3</BusyButton>
          </Panel>}
          {!!recordValue && <div className="grid 2xl:grid-cols-[minmax(0,1fr)_270px] gap-4 items-start"><div className="min-w-0 space-y-3">
            {dirty&&<div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Có nội dung chưa lưu. Hãy xử lý từng nhóm trước khi ký hoặc tạm dừng khám.<DirtyGroups onTab={goTab}/></div>}
            <div className="workspace-tabs" role="group" aria-label="Các phân hệ lâm sàng">
              {tabs.map(([id, title, Icon]) => <button aria-pressed={tab === id} key={id} type="button" onClick={() => goTab(id)} disabled={busy}
                className={tab===id?'btn-primary':'btn-soft'}>
                <Icon size={15} />{title}{dirtyTabs.has(id)&&<span className="rounded border border-current px-1 text-[10px] font-semibold" aria-label="Có nội dung chưa lưu">Chưa lưu</span>}</button>)}
            </div>
            {notice && <div role="status" className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl p-3 text-sm">{notice}</div>}
            {error && <div role="alert" className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-3 text-sm">{error}</div>}
            {visited.includes('record')&&<section hidden={tab!=='record'}><RecordPanel visitId={visitId} visitVersion={current.version} record={recordValue} busy={busy} canEdit={canEditNotes} canSign={canEdit} canPause={workflow.data?.canPause===true&&!workflow.isError&&!workflow.isFetching} otherDirty={Object.entries(dirtyMap).some(([k,v])=>k!=='record'&&v)} perform={perform}/></section>}
            {visited.includes('diagnosis')&&<section hidden={tab!=='diagnosis'}><DiagnosesPanel visitId={visitId} visitVersion={current.version} busy={busy} perform={perform}/></section>}
            {visited.includes('vitals')&&<section hidden={tab!=='vitals'} className="space-y-3">{canEdit&&<VitalsBatchPanel visitId={visitId} serviceDate={current.serviceDate} timeZone={current.timeZone} enabled={canEdit} busy={busy} perform={perform}/>}<ObservationsPanel visitId={visitId} visitVersion={current.version} busy={busy} enabled={canEdit} perform={perform}/>{tab==='vitals'&&<VitalsTrend visitId={visitId}/>}</section>}
            {visited.includes('alerts')&&<section hidden={tab!=='alerts'}><AlertsPanel visitId={visitId} visitVersion={current.version} recordVersion={recordValue.version} enabled={canEdit} afterCompletion={['CLINICALLY_COMPLETED','CLOSED'].includes(current.status)&&['SIGNED','AMENDED'].includes(recordValue.status)} busy={busy} perform={perform}/></section>}
            {visited.includes('prescriptions')&&<section hidden={tab!=='prescriptions'}><PrescriptionsPanel visitId={visitId} busy={busy} perform={perform}/></section>}
            {visited.includes('diagnostics')&&<section hidden={tab!=='diagnostics'} className="space-y-3"><DiagnosticsPanel visitId={visitId} busy={busy} perform={perform}/><DiagnosticProgress visitId={visitId} busy={busy} perform={perform}/></section>}
            {visited.includes('history')&&<section hidden={tab!=='history'}><ClinicalHistoryWorkspace visitId={visitId} visitStatus={current.status} recordStatus={recordValue.status} busy={busy} perform={perform}/></section>}
          </div><ClinicalSummary visitId={visitId} visitStatus={current.status} record={recordValue} onTab={goTab}/></div>}
        </>}
        </DraftGuardContext.Provider>
      </div>
    </div>
  </>;
}
type Perform = (work: () => Promise<unknown>, message: string) => Promise<boolean>;
function RecordPanel({ visitId, visitVersion, record, canEdit, canSign, canPause, otherDirty, busy, perform }: {
  visitId: string; visitVersion: number; record: ClinicalRecord; canEdit: boolean; canSign:boolean; canPause:boolean; otherDirty:boolean; busy: boolean; perform: Perform;
}) {
  const actionAccess = useActionAccess();
  const recordDraft=useServerDraft<DraftContent>('record',record.draftContent,EMPTY_DRAFT);
  const {value:content,setValue:setContent}=recordDraft;
  const anyDirty=useAnyDirty();
  const [readinessOpen, setReadinessOpen] = useState(false);
  const [checked, setChecked] = useState(false);
  const readiness = useQuery({ queryKey: ['s3', visitId, 'readiness'], queryFn: () => clinicalApi.signReadiness(visitId), enabled: readinessOpen&&canSign, retry: false });
  useEffect(()=>setChecked(false),[readiness.data?.recordVersion,readiness.data?.visitVersion,readiness.data?.alertReview.revision,anyDirty]);
  const readyNow=!!readiness.data&&readiness.data.recordVersion===record.version&&readiness.data.visitVersion===visitVersion&&!readiness.isFetching&&!readiness.isError;
  const save = () => {if(recordDraft.conflict||!canEdit)return;void perform(() => clinicalApi.saveDraft(visitId, { expectedVersion: record.version, expectedVisitVersion: visitVersion, draftContent: content }, newId()), 'Đã lưu nội dung bệnh án lên S3.');};
  const saveAndPause = async () => {
    const perms=['cln.record.update-draft','que.entry.complete-service'];
    if(!canSign||!canPause||otherDirty||recordDraft.conflict||!actionAccess.canNow(perms))return;
    if(!window.confirm(recordDraft.dirty?'Lưu nội dung phiếu khám, chuyển sang chờ kết quả và giải phóng phòng?':'Phiếu đã lưu. Tạm dừng khám để chờ CLS và giải phóng phòng?'))return;
    await perform(async()=>{
      const saved=recordDraft.dirty?await clinicalApi.saveDraft(visitId,{expectedVersion:record.version,expectedVisitVersion:visitVersion,draftContent:content},newId()):null;
      const committedVersion=saved?.record.version??record.version;
      // Use the exact committed record version, never silently accept another user's change.
      try{
        const w=await clinicalApi.roomWorkflow(visitId);
        if(!w.canPause||w.recordVersion!==committedVersion||w.visitVersion!==visitVersion)throw Error('Trạng thái hoặc version đã thay đổi.');
        if(!actionAccess.canNow(perms))throw Error('Quyền thao tác đã thay đổi.');
        await clinicalApi.roomWorkflowAction(visitId,'PAUSE',{expectedVersion:committedVersion,expectedVisitVersion:visitVersion},newId());
      }catch(err){throw Error((saved?'Đã lưu nháp; ':'')+'Chưa xác nhận tạm dừng. '+clinicalError(err)+' Hãy cập nhật tiến trình và thử lại nếu cần.');}
    },'Đã lưu nháp và tạm dừng khám; phòng đã giải phóng.');
  };
  const sign = async () => {
    const ready = readiness.data;
    if (!ready?.canSign || !checked || anyDirty || recordDraft.dirty || !readyNow || !canSign) return;
    const result = await perform(() => clinicalApi.signRecord(visitId, {
      expectedVersion: ready.recordVersion, expectedVisitVersion: ready.visitVersion,
      expectedAlertRevision: ready.alertReview.revision, confirmed: true,
    }, newId()), 'Đã ký và khóa phiếu khám.');
    if (result) { setReadinessOpen(false); setChecked(false); }
  };
  const missing = (Object.keys(labels) as (keyof DraftContent)[]).filter(k => k!=='followUp'&&!content[k].trim());
  return <>
    <div className="grid sm:grid-cols-3 gap-3 mb-4">
      <div className="bg-white border rounded-xl p-4"><div className="text-xs text-slate-500">Trạng thái</div><div className="mt-2"><Badge>{clinicalStatus(record.status)}</Badge></div></div>
      <div className="bg-white border rounded-xl p-4"><div className="text-xs text-slate-500">Phiên bản phiếu</div><div className="font-extrabold text-lg mt-1">v{record.version}</div></div>
      <div className="bg-white border rounded-xl p-4"><div className="text-xs text-slate-500">Cập nhật gần nhất</div><div className="font-semibold text-sm mt-2">{when(record.updatedAt)}</div></div>
    </div>
    <Panel title="Bệnh án ngoại trú" icon={<FilePenLine size={18} />} action={<Badge>{canEdit ? 'Có thể chỉnh sửa' : 'Chỉ đọc'}</Badge>}>
      <DraftStatus draft={recordDraft}/>{canEdit&&!canSign&&<p className="text-sm text-blue-700 mb-3">Đang chờ kết quả CLS: được lưu ghi chú nháp, chưa được ký.</p>}
      {!canEdit&&<div className="text-sm bg-slate-50 border rounded-xl p-3 mb-3">Phiếu chỉ đọc tại trạng thái hiện tại. Nếu đã ký, xem bản ký và đính chính tại Bệnh sử.</div>}
      <div className="grid md:grid-cols-2 gap-4">
        {(Object.keys(labels) as (keyof DraftContent)[]).map(k => <Field key={k} label={labels[k]} required={k !== 'followUp'}>
          <textarea className="textarea min-h-[110px]" maxLength={4000} disabled={(!canEdit||busy) || !actionAccess.can("cln.record.update-draft")} value={content[k]} onChange={e => setContent(p => ({ ...p, [k]: e.target.value }))} placeholder={`Nhập ${labels[k].toLowerCase()}...`} />
        </Field>)}
      </div>
      <div className="flex justify-between gap-3 items-center flex-wrap border-t mt-5 pt-4">
        <span className="text-xs text-slate-500">{missing.length ? `Còn ${missing.length} trường trống (chỉ 5 trường đầu bắt buộc khi ký).` : 'Đã nhập đủ các trường.'}</span>
        <div className="flex gap-2 flex-wrap"><BusyButton secondary disabled={(!canEdit || recordDraft.conflict || !recordDraft.dirty) || !actionAccess.can("cln.record.update-draft")} busy={busy} onClick={actionAccess.protect("cln.record.update-draft", save)} requiredPermission={String(("cln.record.update-draft"))}>Lưu nháp</BusyButton>
          {canSign&&canPause&&<BusyButton busy={busy} secondary disabled={otherDirty||recordDraft.conflict||!actionAccess.can(['cln.record.update-draft','que.entry.complete-service'])} onClick={actionAccess.protect(['cln.record.update-draft','que.entry.complete-service'],()=>void saveAndPause())}>{recordDraft.dirty?'Lưu nháp & chờ CLS':'Tạm dừng khám – chờ CLS'}</BusyButton>}
          <BusyButton disabled={(!canSign||anyDirty||recordDraft.dirty) || !actionAccess.can("cln.record.sign")} busy={busy} onClick={actionAccess.protect("cln.record.sign", () => { setChecked(false); setReadinessOpen(true);void readiness.refetch(); })} requiredPermission={String(("cln.record.sign"))}><LockKeyhole size={15} />Kiểm tra & ký phiếu</BusyButton></div>
      </div>
    </Panel>
    <Modal open={readinessOpen} title="Kiểm tra điều kiện ký phiếu S3" onClose={() => setReadinessOpen(false)} size="lg">
      {readiness.isLoading && <EmptyLine>Đang kiểm tra điều kiện ký trên máy chủ...</EmptyLine>}
      {readiness.error && <ErrorLine error={readiness.error} />}
      {readiness.data && <div className="space-y-4">
        <div className={`rounded-xl p-4 ${readiness.data.canSign ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>
          <div className="font-bold">{readiness.data.canSign ? 'Đủ điều kiện ký' : 'Chưa thể ký phiếu khám'}</div>
          <div className="text-xs mt-1">Backend S3 kiểm tra dữ liệu lần cuối khi thực hiện ký.</div>
        </div>
        {readiness.data.missingFields.length > 0 && <div className="text-sm"><b>Trường còn thiếu:</b> {readiness.data.missingFields.map(k => labels[k as keyof DraftContent] ?? k).join(', ')}</div>}
        {readiness.data.blockers.length > 0 && <ul className="list-disc pl-5 text-sm text-amber-800 space-y-1">{readiness.data.blockers.map(x => <li key={x}>{blockers[x] ?? x}</li>)}</ul>}
        <div className="text-sm font-semibold">Cảnh báo bệnh nhân đang hoạt động ({readiness.data.alertReview.activeAlerts.length}):</div>
        {readiness.data.alertReview.activeAlerts.length === 0 ? <div className="text-xs text-slate-500">Không có cảnh báo đang hoạt động.</div> : readiness.data.alertReview.activeAlerts.map(a => <div className="bg-rose-50 text-rose-700 p-2 rounded-lg text-xs" key={a.id}>{a.severity}: {a.description}</div>)}
        <label className="flex gap-2 items-start text-sm cursor-pointer"><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} className="mt-1" />
          Tôi đã xem hồ sơ, chẩn đoán, toa thuốc, chỉ định và toàn bộ cảnh báo. Tôi xác nhận ký phiếu khám.</label>
        <div className="flex justify-end gap-2"><BusyButton secondary onClick={() => setReadinessOpen(false)}>Đóng</BusyButton>
          <BusyButton busy={busy} disabled={(!readiness.data.canSign || !checked || !readyNow || anyDirty || recordDraft.dirty || !canSign) || !actionAccess.can("cln.record.sign")} onClick={actionAccess.protect("cln.record.sign", () => void sign())} requiredPermission={String(("cln.record.sign"))}><FileCheck2 size={15} />Ký phiếu</BusyButton></div>
      </div>}
    </Modal>
  </>;
}

function DiagnosesPanel({ visitId, visitVersion, busy, perform }: { visitId: string; visitVersion: number; busy: boolean; perform: Perform }) {
  const actionAccess = useActionAccess();
  const query = useQuery({ queryKey: ['s3', visitId, 'diagnoses'], queryFn: () => clinicalApi.diagnoses(visitId) });
  const diagnosisDraft=useServerDraft<Diagnosis[]>('diagnoses',query.data?.diagnoses,[],equalDiagnosisRows);
  const {value:items,setValue:setItems}=diagnosisDraft;
  const [reason, setReason] = useState('Cập nhật chẩn đoán');
  const [saveError,setSaveError]=useState('');
  const issues=diagnosisErrors(items,reason);
  const diagnosisQc=useQueryClient();
  const stale=!!query.data&&query.data.visitVersion!==visitVersion;
  const reloadDiagnosis=()=>Promise.all([query.refetch(),diagnosisQc.invalidateQueries({queryKey:['s3',visitId,'context']}),diagnosisQc.invalidateQueries({queryKey:['s3',visitId,'record']})]);
  useEffect(()=>{if(stale)void reloadDiagnosis();},[visitVersion,query.data?.visitVersion]);
  const saveDiagnosis=async()=>{
    if(!query.data?.canEdit||query.isError||query.isFetching||stale||diagnosisDraft.conflict||!diagnosisDraft.dirty||issues.length||!actionAccess.canNow('cln.diagnosis.write'))return;
    setSaveError('');const submitted=normalizeDiagnosisRows(items);setItems(submitted);
    await perform(async()=>{try{return await clinicalApi.saveDiagnoses(visitId,{expectedVersion:query.data!.recordVersion,expectedVisitVersion:query.data!.visitVersion,diagnoses:submitted,reason:reason.trim()},newId());}catch(e){setSaveError(clinicalError(e));throw e;}},'Đã lưu chẩn đoán.');
  };
  const add = () => setItems(p => [...p, { itemId: newId(), code: null, text: '', type: p.some(x => x.type === 'PRIMARY') ? 'SECONDARY' : 'PRIMARY' }]);
  const edit = (itemId: string, patch: Partial<Diagnosis>) => setItems(p => p.map(x => x.itemId === itemId ? { ...x, ...patch } : x));
  return <Panel title="Chẩn đoán của lượt khám" icon={<ClipboardList size={18} />}>
    {query.isLoading && <EmptyLine>Đang tải chẩn đoán...</EmptyLine>}{query.error && <ErrorLine error={query.error} />}
    {query.data && <><DraftStatus draft={diagnosisDraft}/><IcdPicker disabled={!query.data.canEdit||busy||!actionAccess.can('cln.diagnosis.write')||items.length>=50} onChoose={entry=>setItems(p=>p.some(d=>d.code===entry.code)?p:[...p,{itemId:newId(),code:entry.code,text:entry.name,type:p.some(x=>x.type==='PRIMARY')?'SECONDARY':'PRIMARY'}])}/><div className="space-y-3">{items.map((d, idx) => <div className="grid md:grid-cols-[110px_120px_1fr_auto] gap-2 p-3 border rounded-xl" key={d.itemId}>
      <select className="field" disabled={(!query.data.canEdit||busy) || !actionAccess.can("cln.diagnosis.write")} value={d.type} onChange={e => setItems(p => p.map(x => ({ ...x, type: x.itemId === d.itemId ? e.target.value as Diagnosis['type'] : e.target.value === 'PRIMARY' && x.type === 'PRIMARY' ? 'SECONDARY' : x.type })))}><option value="PRIMARY">Chính</option><option value="SECONDARY">Phụ</option></select>
      <input className="field" disabled={(!query.data.canEdit||busy) || !actionAccess.can("cln.diagnosis.write")} value={d.code ?? ''} onChange={e => edit(d.itemId, { code: e.target.value || null })} placeholder="Mã ICD (nếu có)" aria-label={`Mã chẩn đoán ${idx + 1}`} />
      <input className="field" maxLength={500} disabled={(!query.data.canEdit||busy) || !actionAccess.can("cln.diagnosis.write")} value={d.text} onChange={e => edit(d.itemId, { text: e.target.value })} placeholder="Nội dung chẩn đoán" aria-label={`Chẩn đoán ${idx + 1}`} />
      <button title="Xóa chẩn đoán" disabled={(!query.data.canEdit||busy) || !actionAccess.can("cln.diagnosis.write")} onClick={actionAccess.protect("cln.diagnosis.write", () => setItems(p => p.filter(x => x.itemId !== d.itemId)))} className="btn-ghost disabled:opacity-40" data-required-permission={String(("cln.diagnosis.write"))}><Trash2 size={16} /></button>
    </div>)}</div>
      <div className="flex flex-wrap justify-between mt-4 gap-3"><BusyButton secondary disabled={(!query.data.canEdit || busy || items.length >= 50) || !actionAccess.can("cln.diagnosis.write")} onClick={actionAccess.protect("cln.diagnosis.write", add)} requiredPermission={String(("cln.diagnosis.write"))}><Plus size={15} />Thêm chẩn đoán</BusyButton>
        <Field label="Lý do cập nhật"><input className="field" maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></Field></div>
      {saveError&&<p role="alert" className="text-sm text-rose-700">{saveError}</p>}
      {!query.data.canEdit&&<p role="status" className="text-sm text-amber-800">Máy chủ chưa cho phép sửa: kiểm tra trạng thái lượt khám, phiếu khám hoặc chuyển phòng đang xử lý.</p>}
      {stale&&<p className="text-sm text-amber-800">Phiên bản lượt khám chưa đồng bộ. <button type="button" className="btn-soft" onClick={()=>void reloadDiagnosis()}>Tải lại chẩn đoán</button></p>}
      {diagnosisDraft.dirty&&issues.length>0&&<ul role="alert" className="list-disc pl-5 text-sm text-rose-700">{issues.map(x=><li key={x}>{x}</li>)}</ul>}
      <div className="flex justify-end mt-4"><BusyButton busy={busy} disabled={(!query.data.canEdit || query.isError || query.isFetching || stale || diagnosisDraft.conflict || !diagnosisDraft.dirty || issues.length>0) || !actionAccess.can("cln.diagnosis.write")}
        onClick={actionAccess.protect("cln.diagnosis.write", () => void saveDiagnosis())} requiredPermission={String(("cln.diagnosis.write"))}>
        Lưu chẩn đoán</BusyButton></div>
    </>}
  </Panel>;
}

const measures: { type: ObservationType; label: string; unit: string }[] = [
  { type: 'HEART_RATE', label: 'Mạch', unit: '/min' }, { type: 'BLOOD_PRESSURE', label: 'Huyết áp', unit: 'mm[Hg]' },
  { type: 'TEMPERATURE', label: 'Nhiệt độ', unit: 'Cel' }, { type: 'SPO2', label: 'SpO₂', unit: '%' },
  { type: 'RESPIRATORY_RATE', label: 'Nhịp thở', unit: '/min' }, { type: 'HEIGHT', label: 'Chiều cao', unit: 'cm' }, { type: 'WEIGHT', label: 'Cân nặng', unit: 'kg' },
];
function ObservationsPanel({ visitId, busy, enabled, perform }: { visitId: string; visitVersion: number; busy: boolean; enabled: boolean; perform: Perform }) {
  const actionAccess = useActionAccess();
  const [view, setView] = useState<'current' | 'history'>('current');
  const query = useQuery({ queryKey: ['s3', visitId, 'observations', view], queryFn: () => clinicalApi.observations(visitId, view) });
  const [selectedObs, setSelectedObs] = useState<Observation | null>(null);
  const [obsAction, setObsAction] = useState<'corrections' | 'void'>('corrections');
  const [correctionA, setCorrectionA] = useState('');
  const [correctionB, setCorrectionB] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');
  const selectCorrection = (o: Observation, action: 'corrections' | 'void') => {
    setSelectedObs(o); setObsAction(action); setCorrectionReason('');
    setCorrectionA('number' in o.value ? String(o.value.number) : String(o.value.systolic ?? ''));
    setCorrectionB(String(o.value.diastolic ?? ''));
  };
  const submitCorrection = async () => {
    if (!selectedObs || !query.data || correctionReason.trim().length < 5) return;
    const val = selectedObs.observationType === 'BLOOD_PRESSURE'
      ? { systolic: Number(correctionA), diastolic: Number(correctionB), unit: selectedObs.value.unit }
      : { number: Number(correctionA), unit: selectedObs.value.unit };
    const body = {
      expectedVersion: query.data.recordVersion, expectedVisitVersion: query.data.visitVersion,
      reason: correctionReason,
      ...(obsAction === 'corrections' ? { value: val, measuredAt: selectedObs.measuredAt } : {}),
    };
    if (await perform(() => clinicalApi.changeObservation(visitId, selectedObs.id, obsAction, body, newId()),
      obsAction === 'void' ? 'Đã đánh dấu sinh hiệu nhập nhầm.' : 'Đã đính chính sinh hiệu.')) setSelectedObs(null);
  };
  const [type, setType] = useState<ObservationType>('HEART_RATE');
  const [a, setA] = useState(''); const [b, setB] = useState('');
  const unit = measures.find(x => x.type === type)?.unit ?? '';
  const singleError=vitalError(type,a,b);
  useDirtyFlag('vitals-single',!!a.trim()||!!b.trim()||!!selectedObs);
  const save = async () => {
    const data = query.data;
    if (!data || query.isError || query.isFetching || singleError || a.trim() === '' || (type === 'BLOOD_PRESSURE' && b.trim() === '')) return;
    const value = type === 'BLOOD_PRESSURE' ? { systolic: Number(a), diastolic: Number(b), unit } : { number: Number(a), unit };
    const success = await perform(() => clinicalApi.recordObservation(visitId, {
      expectedVersion: data.recordVersion, expectedVisitVersion: data.visitVersion,
      observationType: type, value, measuredAt: new Date().toISOString(),
    }, newId()), 'Đã ghi nhận sinh hiệu.');
    if (success) { setA(''); setB(''); }
  };
  return <div className="space-y-4">
    {enabled&&<Panel title="Ghi một chỉ số sinh hiệu" icon={<HeartPulse size={18} />}>
      <div className="grid md:grid-cols-[1fr_1fr_1fr_auto] gap-3 items-end">
        <Field label="Chỉ số"><select className="field" value={type} onChange={e => { setType(e.target.value as ObservationType); setA(''); setB(''); }}>
          {measures.map(x => <option key={x.type} value={x.type}>{x.label} ({x.unit})</option>)}</select></Field>
        <Field label={type === 'BLOOD_PRESSURE' ? 'Tâm thu' : `Giá trị (${unit})`}><input type="number" step="any" className="field" value={a} onChange={e => setA(e.target.value)} /></Field>
        {type === 'BLOOD_PRESSURE' ? <Field label="Tâm trương"><input type="number" step="1" className="field" value={b} onChange={e => setB(e.target.value)} /></Field> : <div className="text-xs text-slate-500 pb-3">Thời gian đo: hiện tại (UTC)</div>}
        <BusyButton busy={busy} disabled={(!enabled || !query.data || query.isError || query.isFetching || !!singleError || !Number.isFinite(Number(a)) || !a.trim() || type === 'BLOOD_PRESSURE' && !b.trim()) || !actionAccess.can("cln.observation.record")} onClick={actionAccess.protect("cln.observation.record", () => void save())} requiredPermission={String(("cln.observation.record"))}><Plus size={15} />Ghi nhận</BusyButton>
      </div>{singleError&&<p role="alert" className="text-xs text-rose-700 mt-2">{singleError}</p>}{(a.trim()||b.trim())&&<button type="button" className="btn-soft mt-2" disabled={busy} onClick={()=>{if(window.confirm('Bỏ chỉ số chưa lưu?')){setA('');setB('');}}}>Bỏ chỉ số đang nhập</button>}<p className="text-xs text-slate-500 mt-3">Chỉ ghi sinh hiệu cho lượt đang khám. S3 kiểm tra đơn vị, giới hạn kỹ thuật và thời điểm đo.</p>
    </Panel>}
    <Panel title={view === 'current' ? 'Sinh hiệu hiện tại' : 'Lịch sử sinh hiệu'} icon={<Activity size={18} />}
      action={<div className="flex gap-1"><button className="btn-soft" onClick={() => setView('current')}>Hiện tại</button><button className="btn-soft" onClick={() => setView('history')}>Lịch sử</button></div>}>
      {query.isLoading && <EmptyLine>Đang tải...</EmptyLine>}{query.error && <ErrorLine error={query.error} />}
      {query.data && (query.data.items.length ? <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">{query.data.items.map(o => <div key={o.id} className="rounded-xl border border-slate-200 p-4 bg-slate-50/70">
        <div className="text-xs text-slate-500">{measures.find(x => x.type === o.observationType)?.label ?? o.observationType}</div>
        <div className="text-lg font-bold mt-2">{'number' in o.value ? o.value.number : `${o.value.systolic}/${o.value.diastolic}`} <span className="text-xs font-normal">{o.value.unit}</span></div>
        <div className="text-[11px] text-slate-500 mt-2">{when(o.measuredAt)} · {clinicalStatus(o.status)}</div>
        {enabled && o.isCurrent && <div className="flex gap-2 mt-3"><button className="text-xs text-blue-600 underline" onClick={actionAccess.protect("cln.observation.correct", () => selectCorrection(o, 'corrections'))} data-required-permission={String(("cln.observation.correct"))} disabled={!actionAccess.can("cln.observation.correct")}>Đính chính</button>
          <button className="text-xs text-rose-600 underline" onClick={actionAccess.protect("cln.observation.void", () => selectCorrection(o, 'void'))} data-required-permission={String(("cln.observation.void"))} disabled={!actionAccess.can("cln.observation.void")}>Nhập nhầm</button></div>}
      </div>)}</div> : <EmptyLine>Chưa ghi nhận sinh hiệu cho lượt khám này.</EmptyLine>)}
    </Panel>
    <Modal open={!!selectedObs} title={obsAction === 'void' ? 'Đánh dấu sinh hiệu nhập nhầm' : 'Đính chính sinh hiệu'} onClose={() => setSelectedObs(null)}>
      {obsAction === 'corrections' && <div className="grid grid-cols-2 gap-3 mb-3">
        <Field label={selectedObs?.observationType === 'BLOOD_PRESSURE' ? 'Tâm thu' : 'Giá trị'}><input className="field" type="number" step="any" value={correctionA} onChange={e => setCorrectionA(e.target.value)} /></Field>
        {selectedObs?.observationType === 'BLOOD_PRESSURE' && <Field label="Tâm trương"><input className="field" type="number" step="1" value={correctionB} onChange={e => setCorrectionB(e.target.value)} /></Field>}
      </div>}
      <Field label="Lý do (tối thiểu 5 ký tự)" required><textarea className="textarea" maxLength={2000} value={correctionReason} onChange={e => setCorrectionReason(e.target.value)} /></Field>
      <div className="flex justify-end gap-2 mt-4"><BusyButton secondary onClick={() => setSelectedObs(null)}>Hủy</BusyButton>
        <BusyButton busy={busy} disabled={(correctionReason.trim().length < 5 || (obsAction === 'corrections' && (!correctionA.trim() || selectedObs?.observationType === 'BLOOD_PRESSURE' && !correctionB.trim()))) || !actionAccess.can(obsAction === "corrections" ? "cln.observation.correct" : "cln.observation.void")}
          onClick={actionAccess.protect(obsAction === "corrections" ? "cln.observation.correct" : "cln.observation.void", () => void submitCorrection())} requiredPermission={String((obsAction === "corrections" ? "cln.observation.correct" : "cln.observation.void"))}>Xác nhận</BusyButton></div>
    </Modal>
  </div>;
}

function AlertsPanel({ visitId, visitVersion, recordVersion, enabled, afterCompletion, busy, perform }: { visitId: string; visitVersion: number; recordVersion: number; enabled: boolean; afterCompletion:boolean; busy: boolean; perform: Perform }) {
  const actionAccess = useActionAccess();
  const query = useQuery({ queryKey: ['s3', visitId, 'alerts'], queryFn: () => clinicalApi.alerts(visitId) });
  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState<'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL'>('MODERATE');
  const [type, setType] = useState<'ALLERGY' | 'DRUG_REACTION' | 'CLINICAL_RISK' | 'OTHER'>('ALLERGY');
  const [reason, setReason] = useState('Đã xác minh thông tin cảnh báo với bệnh nhân');
  const [editAlert, setEditAlert] = useState<PatientAlert | null>(null);
  const [alertAction, setAlertAction] = useState<'update' | 'void'>('update');
  const [editDescription, setEditDescription] = useState('');
  const [editReason, setEditReason] = useState('');
  const [editSeverity, setEditSeverity] = useState<PatientAlert['severity']>('UNSPECIFIED');
  const [editType, setEditType] = useState<PatientAlert['alertType']>('ALLERGY');
  useDirtyFlag('alerts',!!description.trim()||!!editAlert);
  const mayEditCurrent=(a:PatientAlert)=>enabled||(afterCompletion&&a.sourceVisitId===visitId&&actionAccess.can('cln.record.amend'));
  const beginEdit = (alert: PatientAlert, action: 'update' | 'void') => {
    if(!mayEditCurrent(alert))return;
    setEditAlert(alert); setAlertAction(action); setEditDescription(alert.description);
    setEditSeverity(alert.severity); setEditType(alert.alertType); setEditReason('');
  };
  const submitEdit = async () => {
    if (!editAlert || editReason.trim().length < 5 || !mayEditCurrent(editAlert) || afterCompletion&&!actionAccess.canNow('cln.record.amend')) return;
    if(afterCompletion&&!window.confirm('Cập nhật cảnh báo đang hiệu lực của bệnh nhân, không sửa snapshot đã ký. Xác nhận?'))return;
    const body = {
      expectedVersion: recordVersion, expectedVisitVersion: visitVersion,
      expectedAlertVersion: editAlert.version, reason: editReason,
      ...(afterCompletion?{afterCompletion:true}:{}),
      ...(alertAction === 'update' ? { alertType: editType, code: editAlert.code, severity: editSeverity, description: editDescription } : {}),
    };
    if (await perform(() => clinicalApi.changeAlert(visitId, editAlert.id, alertAction, body, newId()),
      alertAction === 'update' ? 'Đã cập nhật cảnh báo.' : 'Đã đánh dấu cảnh báo nhập nhầm.')) setEditAlert(null);
  };
  return <div className="space-y-4">
    <Panel title="Cảnh báo hiện tại của bệnh nhân" icon={<AlertTriangle size={18} />}>{afterCompletion&&<p className="text-sm rounded-lg bg-amber-50 p-3 mb-3">Chỉ sửa/đánh dấu nhập nhầm cảnh báo phát sinh từ lượt này nếu chưa có cập nhật ở lượt khác. Không thay đổi bản ký lịch sử. Đính chính snapshot tại Bệnh sử.</p>}
      {query.error && <ErrorLine error={query.error} />}{query.isLoading && <EmptyLine>Đang tải cảnh báo...</EmptyLine>}
      {query.data && (query.data.items.length ? <div className="space-y-3">{query.data.items.map(a => <div className="rounded-xl bg-rose-50 border border-rose-100 p-4 flex flex-wrap justify-between gap-3" key={a.id}>
        <div><div className="font-bold text-sm text-rose-700">{a.alertType} · {a.severity}</div><div className="text-sm mt-1">{a.description}</div><div className="text-xs text-slate-500 mt-2">Trạng thái: {a.status}</div></div>
        <div className="flex gap-2 items-center">{(['verify', 'resolve'] as const).map(action => <BusyButton key={action} secondary busy={busy} disabled={(!enabled || (action === 'verify' && a.status !== 'ACTIVE')) || !actionAccess.can(action === "verify" ? "cln.alert.verify" : "cln.alert.resolve")}
          onClick={actionAccess.protect(action === "verify" ? "cln.alert.verify" : "cln.alert.resolve", () => { if (!window.confirm(action === 'resolve' ? 'Xác nhận đã giải quyết cảnh báo?' : 'Xác nhận đã kiểm tra cảnh báo?')) return;
            void perform(() => clinicalApi.changeAlert(visitId, a.id, action, { expectedVersion: recordVersion, expectedVisitVersion: visitVersion, expectedAlertVersion: a.version, reason }, newId()), 'Đã cập nhật cảnh báo.'); })} requiredPermission={String((action === "verify" ? "cln.alert.verify" : "cln.alert.resolve"))}>
          {action === 'verify' ? 'Xác minh' : 'Đã giải quyết'}</BusyButton>)}
          <BusyButton secondary disabled={(!mayEditCurrent(a) || busy) || !actionAccess.can("cln.alert.update")} onClick={actionAccess.protect("cln.alert.update", () => beginEdit(a, 'update'))} requiredPermission={String(("cln.alert.update"))}>Sửa</BusyButton>
          <BusyButton secondary disabled={(!mayEditCurrent(a) || busy) || !actionAccess.can("cln.alert.void")} onClick={actionAccess.protect("cln.alert.void", () => beginEdit(a, 'void'))} requiredPermission={String(("cln.alert.void"))}>Nhập nhầm</BusyButton></div>
      </div>)}</div> : <EmptyLine>Không có cảnh báo đang hoạt động.</EmptyLine>)}
    </Panel>
    {enabled&&<Panel title="Thêm cảnh báo" icon={<ShieldAlert size={18} />}>
      <div className="grid sm:grid-cols-2 gap-3 mb-3"><Field label="Loại"><select className="field" value={type} onChange={e => setType(e.target.value as typeof type)}>
        <option value="ALLERGY">Dị ứng</option><option value="DRUG_REACTION">Phản ứng thuốc</option><option value="CLINICAL_RISK">Nguy cơ lâm sàng</option><option value="OTHER">Khác</option></select></Field>
        <Field label="Mức độ"><select className="field" value={severity} onChange={e => setSeverity(e.target.value as typeof severity)}>
          {(['LOW', 'MODERATE', 'HIGH', 'CRITICAL'] as const).map(x => <option key={x}>{x}</option>)}</select></Field></div>
      <Field label="Nội dung cảnh báo"><textarea className="textarea" maxLength={2000} value={description} onChange={e => setDescription(e.target.value)} /></Field>{description.trim()&&<button type="button" className="btn-soft mt-2" disabled={busy} onClick={()=>{if(window.confirm('Bỏ cảnh báo đang nhập?'))setDescription('');}}>Bỏ nội dung đang nhập</button>}
      <div className="flex justify-between items-end flex-wrap gap-3 mt-3"><Field label="Lý do xác minh / giải quyết (5–2000 ký tự)"><input className="field" value={reason} maxLength={2000} onChange={e => setReason(e.target.value)} /></Field>
      <BusyButton busy={busy} disabled={(!enabled || !description.trim() || !query.data) || !actionAccess.can("cln.alert.create")} onClick={actionAccess.protect("cln.alert.create", () => void (async () => { const ok = await perform(() => clinicalApi.addAlert(visitId, {
        expectedVersion: recordVersion, expectedVisitVersion: visitVersion, alertType: type, code: null, description, severity,
      }, newId()), 'Đã tạo cảnh báo.'); if (ok) setDescription(''); })())} requiredPermission={String(("cln.alert.create"))}><Plus size={15} />Lưu cảnh báo</BusyButton></div>
    </Panel>}
    <Modal open={!!editAlert} title={alertAction === 'update' ? 'Chỉnh sửa cảnh báo' : 'Đánh dấu cảnh báo nhập nhầm'} onClose={() => setEditAlert(null)}>
      {alertAction === 'update' && <div className="space-y-3 mb-3">
        <Field label="Loại cảnh báo"><select className="field" value={editType} onChange={e => setEditType(e.target.value as PatientAlert['alertType'])}>
          {(['ALLERGY', 'DRUG_REACTION', 'CLINICAL_RISK', 'OTHER'] as const).map(x => <option key={x}>{x}</option>)}</select></Field>
        <Field label="Mức độ"><select className="field" value={editSeverity} onChange={e => setEditSeverity(e.target.value as PatientAlert['severity'])}>
          {(['LOW', 'MODERATE', 'HIGH', 'CRITICAL', 'UNSPECIFIED'] as const).map(x => <option key={x}>{x}</option>)}</select></Field>
        <Field label="Nội dung"><textarea className="textarea" maxLength={2000} value={editDescription} onChange={e => setEditDescription(e.target.value)} /></Field>
      </div>}
      <Field label="Lý do (tối thiểu 5 ký tự)" required><textarea className="textarea" maxLength={2000} value={editReason} onChange={e => setEditReason(e.target.value)} /></Field>
      <div className="flex justify-end gap-2 mt-4"><BusyButton secondary onClick={() => setEditAlert(null)}>Hủy</BusyButton>
        <BusyButton busy={busy} disabled={(!editAlert || !mayEditCurrent(editAlert) || editReason.trim().length < 5 || (alertAction === 'update' && !editDescription.trim())) || !actionAccess.can(alertAction === "update" ? "cln.alert.update" : "cln.alert.void")}
          onClick={actionAccess.protect(alertAction === "update" ? "cln.alert.update" : "cln.alert.void", () => void submitEdit())} requiredPermission={String((alertAction === "update" ? "cln.alert.update" : "cln.alert.void"))}>Lưu thay đổi</BusyButton></div>
    </Modal>
  </div>;
}

const emptyPrescription = (drugId: string): PrescriptionItem => ({
  itemId: newId(), drugId, dose: '', frequency: '', timesOfDay: [], durationDays: 1,
  prescribedQuantity: '', instruction: '',
});
function PrescriptionsPanel({ visitId, busy, perform }: { visitId: string; busy: boolean; perform: Perform }) {
  const actionAccess = useActionAccess();
  const draft = useQuery({ queryKey: ['s3', visitId, 'prescriptionDraft'], queryFn: () => clinicalApi.prescriptionDraft(visitId) });
  const list = useQuery({ queryKey: ['s3', visitId, 'prescriptions'], queryFn: () => clinicalApi.prescriptions(visitId) });
  const [term, setTerm] = useState('');
  const debouncedTerm=useDebounced(term);
  const drugs = useQuery({ queryKey: ['s3', visitId, 'drugs', debouncedTerm], queryFn: () => clinicalApi.drugs(visitId, debouncedTerm),retry:false });
  const [drugCache,setDrugCache]=useState<Record<string,Drug>>({});
  const sourceItems=useMemo(()=>draft.data?(draft.data.prescription?.items??[]).map(x=>({itemId:x.itemId,drugId:x.drugId,dose:x.dose,frequency:x.frequency,timesOfDay:[...x.timesOfDay],durationDays:x.durationDays,prescribedQuantity:x.prescribedQuantity,instruction:x.instruction})):undefined,[draft.data]);
  const rxDraft=useServerDraft<PrescriptionItem[]>('prescription',sourceItems,[],equalRx);
  const {value:items,setValue:setItems}=rxDraft;
  const [reason, setReason] = useState('Cập nhật toa thuốc');
  const [signRxId, setSignRxId] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [revokeId, setRevokeId] = useState('');
  const [revokeReason, setRevokeReason] = useState('');
  const [revokeConfirmed, setRevokeConfirmed] = useState(false);
  const [replaceId, setReplaceId] = useState('');
  const [replaceItems, setReplaceItems] = useState<PrescriptionItem[]>([]);
  const [replaceReason, setReplaceReason] = useState('');
  const [replaceConfirmed, setReplaceConfirmed] = useState(false);
  const revokeReady = useQuery({ queryKey: ['s3', visitId, 'revokeReadiness', revokeId], queryFn: () => clinicalApi.revokeReadiness(visitId, revokeId), enabled: !!revokeId, retry: false });
  const replaceReady = useQuery({ queryKey: ['s3', visitId, 'replacementReadiness', replaceId], queryFn: () => clinicalApi.replacementReadiness(visitId, replaceId), enabled: !!replaceId, retry: false });
  const readiness = useQuery({ queryKey: ['s3', visitId, 'prescriptionReadiness', signRxId], queryFn: () => clinicalApi.prescriptionReadiness(visitId, signRxId), enabled: !!signRxId, retry: false });
  useDirtyFlag('rx-modal',!!replaceId||!!revokeId);
  useEffect(()=>{if(drugs.data?.items)setDrugCache(p=>({...p,...Object.fromEntries(drugs.data!.items.map(d=>[d.id,d]))}));},[drugs.data]);
  useEffect(()=>setConfirmed(false),[readiness.data?.recordVersion,readiness.data?.visitVersion,readiness.data?.prescriptionVersion,readiness.data?.alertReview.revision]);
  const edit = (id: string, patch: Partial<PrescriptionItem>) => setItems(p => p.map(x => x.itemId === id ? { ...x, ...patch } : x));
  const append = (drug: Drug) => {
    if (items.some(x => x.drugId === drug.id)) return;
    setItems(p => [...p, emptyPrescription(drug.id)]);
  };
  const save = async () => {
    const data = draft.data;
    if (!data || rxDraft.conflict || items.some(x=>!!rxFormError(x))) return;
    await perform(() => clinicalApi.savePrescription(visitId, {
      expectedRecordVersion: data.recordVersion,
      expectedVisitVersion: data.visitVersion,
      expectedPrescriptionVersion: data.prescription?.version ?? null,
      items, reason,
    }, newId()), 'Đã lưu toa thuốc nháp trên S3.');
  };
  const signed = (list.data?.prescriptions ?? []).filter(x => x.status === 'SIGNED');
  return <div className="space-y-4">
    <Panel title="Soạn toa thuốc" icon={<Pill size={18} />} action={draft.data?.prescription?.demoOnly ? <Badge tone="orange">Danh mục thuốc DEMO</Badge> : undefined}>
      {draft.isLoading && <EmptyLine>Đang tải toa nháp...</EmptyLine>}{draft.error && <ErrorLine error={draft.error} />}
      {draft.data && <>
        <DraftStatus draft={rxDraft}/>
        <div className="grid md:grid-cols-2 gap-4 mb-4"><Field label="Tìm thuốc theo tên hoặc mã">
          <input className="field" value={term} onChange={e => setTerm(e.target.value)} placeholder="Tên thuốc hoặc mã thuốc" /></Field>
          <Field label="Lý do tạo/cập nhật toa"><input className="field" value={reason} maxLength={1000} onChange={e => setReason(e.target.value)} /></Field></div>
        <div className="mb-4 max-h-40 overflow-y-auto space-y-1 rounded-xl border border-slate-200 p-2" aria-label="Kết quả tìm thuốc">
          {drugs.isLoading && <div className="text-xs p-2">Đang tìm thuốc...</div>}{drugs.error && <ErrorLine error={drugs.error} />}
          {drugs.data?.items.map(drug => <button key={drug.id} type="button" disabled={(!draft.data.canEdit || items.some(x => x.drugId === drug.id)) || !actionAccess.can("cln.prescription.write-draft")}
            onClick={actionAccess.protect("cln.prescription.write-draft", () => append(drug))} className="w-full text-left p-2 rounded-lg hover:bg-blue-50 disabled:opacity-40 flex gap-3 justify-between items-center text-xs" data-required-permission={String(("cln.prescription.write-draft"))}>
            <span><b>{drug.displayName}</b> – {drug.strength} ({drug.drugCode})</span><Plus size={14} /></button>)}
          {drugs.data?.items.length === 0 && <div className="text-xs text-slate-500 p-2">Không tìm thấy thuốc phù hợp.</div>}
        </div>
        {items.length === 0 && <EmptyLine>Chọn thuốc từ danh mục để tạo toa.</EmptyLine>}
        <div className="space-y-3">{items.map((it, i) => {
          const drug = drugCache[it.drugId] ?? drugs.data?.items.find(x => x.id === it.drugId) ?? draft.data?.prescription?.items.find(x => x.drugId === it.drugId)?.drugSnapshot;
          const unit=drugCache[it.drugId]?.baseUnit??drugs.data?.items.find(x=>x.id===it.drugId)?.baseUnit??draft.data?.prescription?.items.find(x=>x.drugId===it.drugId)?.unit;
          return <div className="rounded-xl border border-blue-100 p-4 bg-blue-50/30" key={it.itemId}>
            <div className="flex justify-between gap-3 items-center mb-3"><div className="font-bold text-sm">{i + 1}. {drug?.displayName ?? `Mã thuốc: ${it.drugId}`}</div>
              <button className="btn-ghost" disabled={(!draft.data.canEdit) || !actionAccess.can("cln.prescription.write-draft")} onClick={actionAccess.protect("cln.prescription.write-draft", () => setItems(p => p.filter(x => x.itemId !== it.itemId)))} aria-label="Loại thuốc" data-required-permission={String(("cln.prescription.write-draft"))}><Trash2 size={16} /></button></div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <PrescriptionScheduleFields item={it} unit={unit} disabled={busy||!draft.data.canEdit||!actionAccess.can('cln.prescription.write-draft')} onChange={p=>edit(it.itemId,p)}/>
              <div className="sm:col-span-2"><Field label="Hướng dẫn sử dụng"><input className="field" disabled={(!draft.data.canEdit) || !actionAccess.can("cln.prescription.write-draft")} value={it.instruction} onChange={e => edit(it.itemId, { instruction: e.target.value })} /></Field></div>
            </div>
          </div>;
        })}</div>
        <div className="flex flex-wrap justify-between items-center gap-3 mt-4"><span className="text-xs text-slate-500">{items.length} thuốc · {draft.data.prescription ? `Phiên bản toa ${draft.data.prescription.version}` : 'Toa mới'}</span>
          <BusyButton busy={busy} disabled={(!draft.data.canEdit || rxDraft.conflict || !rxDraft.dirty || !reason.trim() || items.some(x=>!x.dose.trim()||!x.frequency.trim()||!x.prescribedQuantity.trim()||!x.instruction.trim()||!!rxFormError(x)) || (items.length === 0 && !draft.data.prescription)) || !actionAccess.can("cln.prescription.write-draft")} onClick={actionAccess.protect("cln.prescription.write-draft", () => void save())} requiredPermission={String(("cln.prescription.write-draft"))}>Lưu toa nháp</BusyButton></div>
      </>}
    </Panel>
    <Panel title="Danh sách toa thuốc đã lập" icon={<FileCheck2 size={18} />}>
      {list.isLoading && <EmptyLine>Đang tải toa thuốc...</EmptyLine>}{list.error && <ErrorLine error={list.error} />}
      {list.data && (list.data.prescriptions.length ? <div className="space-y-2">{list.data.prescriptions.map(rx => <div className="flex flex-wrap items-center justify-between gap-3 border rounded-xl p-3" key={rx.id}>
        <div><b className="text-sm">{rx.prescriptionNo}</b><div className="text-xs text-slate-500 mt-1">{rx.items.length} thuốc · phiên bản {rx.version}</div></div>
        <div className="flex flex-wrap gap-2 items-center"><Badge>{clinicalStatus(rx.status)}</Badge>{rx.demoOnly && <Badge tone="orange">DEMO</Badge>}
          {rx.status === 'DRAFT' && <BusyButton secondary disabled={(busy||rxDraft.dirty||rxDraft.conflict) || !actionAccess.can("cln.prescription.sign")} onClick={actionAccess.protect("cln.prescription.sign", () => { setConfirmed(false); setSignRxId(rx.id); })} requiredPermission={String(("cln.prescription.sign"))}>Kiểm tra & ký toa</BusyButton>}
          {rx.status === 'SIGNED' && <div className="basis-full text-xs text-slate-600"><div className="font-semibold">Cấp phát đã đồng bộ về S3</div>{rx.items.map(it=><div key={it.itemId}>{it.drugSnapshot?.displayName??'Thuốc'} · {it.dispensedQuantity??'Chưa có dữ liệu'} / {it.prescribedQuantity} {it.unit??''}</div>)}<div className="text-slate-500">Không thay thế xác nhận thanh toán hoặc giữ tồn tại S5/S6.</div></div>}
          {rx.status === 'SIGNED' && <BusyButton secondary onClick={actionAccess.protect("cln.prescription.revoke", () => { setRevokeReason(''); setRevokeConfirmed(false); setRevokeId(rx.id); })} requiredPermission={String(("cln.prescription.revoke"))} disabled={!actionAccess.can("cln.prescription.revoke")}>Thu hồi toa</BusyButton>}
          {rx.status === 'REVOKED' && <BusyButton secondary onClick={actionAccess.protect("cln.prescription.replace", () => {
            setReplaceReason('Thay thế toa đã thu hồi'); setReplaceConfirmed(false); setReplaceId(rx.id);
            setReplaceItems(rx.items.map(it => ({ itemId: newId(), drugId: it.drugId, dose: it.dose, frequency: it.frequency,
              timesOfDay: [...it.timesOfDay], durationDays: it.durationDays, prescribedQuantity: it.prescribedQuantity, instruction: it.instruction })));
          })} requiredPermission={String(("cln.prescription.replace"))} disabled={!actionAccess.can("cln.prescription.replace")}>Lập toa thay thế</BusyButton>}
          {rx.status === 'SIGNED' && <BusyButton secondary onClick={() => void (async () => {
            try { await clinicalApi.downloadPrescription(visitId, rx.id); } catch (e) { alert(clinicalError(e)); }
          })()}><Printer size={15} />Tải bản in</BusyButton>}
        </div></div>)}</div> : <EmptyLine>Chưa có toa thuốc.</EmptyLine>)}
      {signed.length > 0 && <div className="text-xs text-slate-500 mt-3">In toa sử dụng bản ký từ S3, không tạo đơn từ dữ liệu nháp của trình duyệt.</div>}
    </Panel>
    <Modal open={!!revokeId} title="Thu hồi toa thuốc đã ký" onClose={() => setRevokeId('')}>
      {revokeReady.isLoading && <EmptyLine>Đang kiểm tra điều kiện thu hồi...</EmptyLine>}{revokeReady.error && <ErrorLine error={revokeReady.error} />}
      {revokeReady.data && <div className="space-y-4">
        <div className="bg-amber-50 text-amber-800 p-3 rounded-xl text-sm">Thu hồi toa là hành động có nhật ký, không xóa toa đã ký.</div>
        {!revokeReady.data.canRevoke && <p className="text-sm text-rose-700">{revokeReady.data.blockers.join(' · ')}</p>}
        <Field label="Lý do thu hồi" required><textarea className="textarea" maxLength={1000} value={revokeReason} onChange={e => setRevokeReason(e.target.value)} /></Field>
        <label className="flex gap-2 items-center text-sm"><input type="checkbox" checked={revokeConfirmed} onChange={e => setRevokeConfirmed(e.target.checked)} />Tôi xác nhận thu hồi toa thuốc.</label>
        <div className="flex justify-end gap-2"><BusyButton secondary onClick={() => setRevokeId('')}>Hủy</BusyButton>
          <BusyButton busy={busy} disabled={(!revokeReady.data.canRevoke || !revokeReason.trim() || !revokeConfirmed) || !actionAccess.can("cln.prescription.revoke")} onClick={actionAccess.protect("cln.prescription.revoke", () => void (async () => {
            const ready = revokeReady.data;
            if (!ready) return;
            if (await perform(() => clinicalApi.revokePrescription(visitId, revokeId, {
              expectedRecordVersion: ready.recordVersion, expectedVisitVersion: ready.visitVersion,
              expectedPrescriptionVersion: ready.prescriptionVersion, reason: revokeReason, confirmed: true,
            }, newId()), 'Đã thu hồi toa thuốc.')) setRevokeId('');
          })())} requiredPermission={String(("cln.prescription.revoke"))}>Xác nhận thu hồi</BusyButton></div>
      </div>}
    </Modal>
    <Modal open={!!replaceId} title="Lập toa thuốc thay thế" onClose={() => setReplaceId('')} size="xl">
      {replaceReady.isLoading && <EmptyLine>Đang kiểm tra điều kiện thay thế...</EmptyLine>}{replaceReady.error && <ErrorLine error={replaceReady.error} />}
      {replaceReady.data && <div className="space-y-4">
        <div className="rounded-xl p-3 bg-amber-50 text-amber-800 text-sm">Toa thay thế sẽ tạo bản nháp mới từ nội dung được chỉnh sửa, cần ký riêng. Hãy kiểm tra danh mục thuốc và liều lượng.</div>
        {!replaceReady.data.canReplace && <p className="text-sm text-rose-700">{replaceReady.data.blockers.join(' · ')}</p>}
        {replaceItems.map((it, i) => <div className="p-3 rounded-xl border" key={it.itemId}>
          <div className="font-semibold text-sm mb-3">Thuốc {i + 1}: {it.drugId}</div>
          <div className="grid sm:grid-cols-3 gap-3">
            <PrescriptionScheduleFields item={it} unit={drugCache[it.drugId]?.baseUnit??list.data?.prescriptions.find(x=>x.id===replaceId)?.items.find(x=>x.drugId===it.drugId)?.unit} disabled={busy||!actionAccess.can('cln.prescription.replace')} onChange={p=>setReplaceItems(prev=>prev.map(x=>x.itemId===it.itemId?{...x,...p}:x))}/>
            <Field label="Hướng dẫn"><input className="field" value={it.instruction} onChange={e => setReplaceItems(p => p.map(x => x.itemId === it.itemId ? { ...x, instruction: e.target.value } : x))} /></Field>
          </div>
        </div>)}
        <Field label="Lý do thay thế" required><textarea className="textarea" value={replaceReason} onChange={e => setReplaceReason(e.target.value)} maxLength={1000} /></Field>
        <label className="flex gap-2 items-center text-sm"><input type="checkbox" checked={replaceConfirmed} onChange={e => setReplaceConfirmed(e.target.checked)} />Đã kiểm tra nội dung toa thay thế.</label>
        <div className="flex justify-end gap-2"><BusyButton secondary onClick={() => setReplaceId('')}>Hủy</BusyButton>
          <BusyButton busy={busy} disabled={(!replaceReady.data.canReplace || replaceItems.length === 0 || replaceItems.some(x=>!!rxFormError(x)) || !replaceReason.trim() || !replaceConfirmed) || !actionAccess.can("cln.prescription.replace")}
            onClick={actionAccess.protect("cln.prescription.replace", () => void (async () => {
              const ready = replaceReady.data;
              if (!ready||replaceItems.some(x=>!!rxFormError(x))) return;
              if (await perform(() => clinicalApi.replacePrescription(visitId, replaceId, {
                expectedRecordVersion: ready.recordVersion, expectedVisitVersion: ready.visitVersion,
                expectedPrescriptionVersion: ready.sourcePrescriptionVersion,
                items: replaceItems, reason: replaceReason, confirmed: true,
              }, newId()), 'Đã tạo toa thay thế ở trạng thái nháp.')) setReplaceId('');
            })())} requiredPermission={String(("cln.prescription.replace"))}>Tạo toa thay thế</BusyButton></div>
      </div>}
    </Modal>
    <Modal open={!!signRxId} title="Xác nhận ký toa thuốc" onClose={() => setSignRxId('')} size="lg">
      {readiness.isLoading && <EmptyLine>Đang kiểm tra điều kiện ký toa...</EmptyLine>}{readiness.error && <ErrorLine error={readiness.error} />}
      {readiness.data && <div className="space-y-4">
        <div className={`p-3 rounded-xl text-sm ${readiness.data.canSign ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
          {readiness.data.canSign ? 'Toa đủ điều kiện ký theo S3.' : 'Toa chưa đủ điều kiện ký.'}
        </div>
        {readiness.data.blockers.length > 0 && <div className="text-sm text-rose-700">{readiness.data.blockers.join(' · ')}</div>}
        {readiness.data.demoOnly && <div className="p-3 bg-amber-50 rounded-lg text-sm text-amber-800">Đây là toa sử dụng danh mục thuốc DEMO, không dùng để kê đơn lâm sàng thực tế.</div>}
        <div className="font-bold text-sm">Cảnh báo đang hoạt động ({readiness.data.alertReview.activeAlerts.length})</div>
        {readiness.data.alertReview.activeAlerts.map(a => <div className="p-2 bg-rose-50 text-rose-700 text-xs rounded" key={a.id}>{a.description} – {a.severity}</div>)}
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />Tôi đã kiểm tra toa, liều lượng và cảnh báo. Đồng ý ký.</label>
        <div className="flex justify-end gap-2"><BusyButton secondary onClick={() => setSignRxId('')}>Hủy</BusyButton>
          <BusyButton disabled={(!confirmed || !readiness.data.canSign || rxDraft.dirty || rxDraft.conflict || readiness.isFetching || readiness.isError) || !actionAccess.can("cln.prescription.sign")} busy={busy} onClick={actionAccess.protect("cln.prescription.sign", () => void (async () => {
            const ready = readiness.data;
            if (await perform(() => clinicalApi.signPrescription(visitId, signRxId, {
              expectedRecordVersion: ready.recordVersion, expectedVisitVersion: ready.visitVersion,
              expectedPrescriptionVersion: ready.prescriptionVersion,
              expectedAlertRevision: ready.alertReview.revision, confirmed: true,
            }, newId()), 'Đã ký toa thuốc.')) setSignRxId('');
          })())} requiredPermission={String(("cln.prescription.sign"))}><CheckCircle2 size={15} />Ký toa thuốc</BusyButton></div>
      </div>}
    </Modal>
  </div>;
}

function DiagnosticsPanel({ visitId, busy, perform }: { visitId: string; busy: boolean; perform: Perform }) {
  const actionAccess = useActionAccess();
  const draft = useQuery({ queryKey: ['s3', visitId, 'diagnosticDraft'], queryFn: () => clinicalApi.diagnosticDraft(visitId) });
  const orders = useQuery({ queryKey: ['s3', visitId, 'diagnosticOrders'], queryFn: () => clinicalApi.diagnosticOrders(visitId) });
  const [term, setTerm] = useState('');
  const debouncedTerm=useDebounced(term);
  const services = useQuery({ queryKey: ['s3', visitId, 'diagnosticServices', debouncedTerm], queryFn: () => clinicalApi.diagnosticServices(visitId, debouncedTerm),retry:false });
  const sourceItems=useMemo(()=>draft.data?(draft.data.draft?.items??[]).map(x=>({itemId:x.itemId,serviceId:x.serviceId,expectedCatalogVersion:x.serviceSnapshot?.version??0,priority:x.priority,clinicalIndication:x.clinicalIndication})):undefined,[draft.data]);
  const clsDraft=useServerDraft<DiagnosticItem[]>('diagnostics',sourceItems,[]);
  const {value:items,setValue:setItems}=clsDraft;
  const [reason, setReason] = useState('Chỉ định theo đánh giá lâm sàng');
  const [confirmIssue, setConfirmIssue] = useState(false);

  const add = (service: DiagnosticService) => {
    if (items.some(x => x.serviceId === service.id)) return;
    setItems(p => [...p, { itemId: newId(), serviceId: service.id, expectedCatalogVersion: service.version,
      priority: 'ROUTINE', clinicalIndication: 'Chỉ định theo đánh giá lâm sàng', }]);
  };
  const save = () => {
    const data = draft.data;
    if (!data || clsDraft.conflict) return;
    void perform(() => clinicalApi.saveDiagnostic(visitId, {
      expectedRecordVersion: data.recordVersion,
      expectedVisitVersion: data.visitVersion,
      expectedDraftVersion: data.draft?.version ?? null,
      items, reason,
    }, newId()), 'Đã lưu chỉ định CLS nháp.');
  };
  const issue = async () => {
    const data = draft.data; const savedDraft = data?.draft;
    if (!data || !savedDraft || clsDraft.dirty || clsDraft.conflict) return;
    if (await perform(() => clinicalApi.issueDiagnostic(visitId, {
      expectedRecordVersion: data.recordVersion,
      expectedVisitVersion: data.visitVersion,
      expectedDraftVersion: savedDraft.version,
      reason, confirmed: true,
    }, newId()), 'Đã phát hành chỉ định CLS tới hệ thống qua Outbox.')) setConfirmIssue(false);
  };
  return <div className="space-y-4">
    <Panel title="Soạn chỉ định cận lâm sàng" icon={<FlaskConical size={18} />}>
      {draft.isLoading && <EmptyLine>Đang tải chỉ định...</EmptyLine>}{draft.error && <ErrorLine error={draft.error} />}
      {draft.data && <>
        <DraftStatus draft={clsDraft}/>
        <div className="grid md:grid-cols-2 gap-4 mb-4"><Field label="Tìm dịch vụ cận lâm sàng"><input className="field" value={term} onChange={e => setTerm(e.target.value)} placeholder="Tên dịch vụ hoặc mã" /></Field>
          <Field label="Lý do chỉ định"><input className="field" maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} /></Field></div>
        <div className="max-h-44 overflow-y-auto rounded-xl border p-2 mb-4 space-y-1">
          {services.error && <ErrorLine error={services.error} />}{services.isLoading && <div className="text-xs p-2">Đang tìm dịch vụ...</div>}
          {services.data?.items.map(service => <button key={service.id} type="button" disabled={(!draft.data.canEdit || items.some(x => x.serviceId === service.id)) || !actionAccess.can("cln.diagnostic.write-draft")}
            onClick={actionAccess.protect("cln.diagnostic.write-draft", () => add(service))} className="text-xs p-2 w-full hover:bg-blue-50 rounded-lg flex justify-between gap-2 text-left disabled:opacity-40" data-required-permission={String(("cln.diagnostic.write-draft"))}>
            <span><b>{service.name}</b> · {service.serviceType} · {service.serviceCode}</span><Plus size={14} /></button>)}
          {services.data?.items.length === 0 && <div className="text-xs text-slate-500 p-2">Không có dịch vụ CLS phù hợp.</div>}
        </div>
        {items.length === 0 && <EmptyLine>Chọn dịch vụ cận lâm sàng từ danh mục để tạo chỉ định.</EmptyLine>}
        <div className="space-y-3">{items.map((it, i) => {
          const service = services.data?.items.find(x => x.id === it.serviceId) ?? draft.data?.draft?.items.find(x => x.serviceId === it.serviceId)?.serviceSnapshot;
          return <div className="p-4 border rounded-xl" key={it.itemId}>
            <div className="flex justify-between items-center gap-2 mb-3"><b className="text-sm">{i + 1}. {service?.name ?? 'Chưa tra được tên dịch vụ'}</b>
              <button className="btn-ghost" disabled={(!draft.data.canEdit) || !actionAccess.can("cln.diagnostic.write-draft")} onClick={actionAccess.protect("cln.diagnostic.write-draft", () => setItems(p => p.filter(x => x.itemId !== it.itemId)))} data-required-permission={String(("cln.diagnostic.write-draft"))}><Trash2 size={16} /></button></div>
            <div className="grid sm:grid-cols-[150px_1fr] gap-3"><Field label="Mức độ ưu tiên"><select className="field" disabled={(!draft.data.canEdit) || !actionAccess.can("cln.diagnostic.write-draft")} value={it.priority}
              onChange={e => setItems(p => p.map(x => x.itemId === it.itemId ? { ...x, priority: e.target.value as DiagnosticItem['priority'] } : x))}>
              <option value="ROUTINE">Thường</option><option value="URGENT">Khẩn</option></select></Field>
              <Field label="Lý do lâm sàng"><input className="field" maxLength={1000} disabled={(!draft.data.canEdit) || !actionAccess.can("cln.diagnostic.write-draft")} value={it.clinicalIndication}
                onChange={e => setItems(p => p.map(x => x.itemId === it.itemId ? { ...x, clinicalIndication: e.target.value } : x))} /></Field></div>
          </div>;
        })}</div>
        <div className="flex justify-between flex-wrap gap-3 mt-4 items-center"><span className="text-xs text-slate-500">{items.length} dịch vụ · Phải lưu nháp trước khi phát hành</span>
          <div className="flex gap-2"><BusyButton secondary disabled={(!draft.data.canEdit || !reason.trim() || (items.length === 0 && !draft.data.draft)) || !actionAccess.can("cln.diagnostic.write-draft")} busy={busy} onClick={actionAccess.protect("cln.diagnostic.write-draft", save)} requiredPermission={String(("cln.diagnostic.write-draft"))}>Lưu chỉ định nháp</BusyButton>
            <BusyButton busy={busy} disabled={(!draft.data.canEdit || clsDraft.dirty || clsDraft.conflict || !draft.data.draft || draft.data.draft.items.length === 0) || !actionAccess.can("cln.diagnostic.issue")}
              onClick={actionAccess.protect("cln.diagnostic.issue", () => setConfirmIssue(true))} requiredPermission={String(("cln.diagnostic.issue"))}>Phát hành chỉ định <ArrowRight size={15} /></BusyButton></div></div>
      </>}
    </Panel>
    <Panel title="Các chỉ định đã phát hành" icon={<CheckCircle2 size={18} />}>
      {orders.isLoading && <EmptyLine>Đang tải...</EmptyLine>}{orders.error && <ErrorLine error={orders.error} />}
      {orders.data && (orders.data.length ? <div className="space-y-2">{orders.data.map(o => <div className="flex justify-between items-center gap-3 p-3 border rounded-xl" key={o.orderId}>
        <div><div className="font-bold text-sm">{o.orderNo}</div><div className="text-xs text-slate-500 mt-1">{o.itemCount} dịch vụ · {when(o.issuedAt)}</div></div><Badge>{o.status}</Badge>
      </div>)}</div> : <EmptyLine>Chưa có chỉ định phát hành.</EmptyLine>)}
      <p className="text-xs text-slate-500 mt-3">S3 chỉ phát hành chỉ định và sự kiện; kết quả xét nghiệm/chẩn đoán hình ảnh cần module xử lý CLS riêng. Không hiển thị kết quả demo thành dữ liệu thật.</p>
    </Panel>
    <Modal open={confirmIssue} title="Xác nhận phát hành chỉ định CLS" onClose={() => setConfirmIssue(false)}>
      <div className="space-y-4"><div className="bg-amber-50 text-amber-800 p-3 rounded-xl text-sm">Sau khi phát hành, S3 tạo chỉ định và sự kiện Outbox. Hãy chắc chắn đã lưu nội dung nháp mới nhất.</div>
        <p className="text-sm">Số dịch vụ trong nháp đã lưu: <b>{draft.data?.draft?.items.length ?? 0}</b></p>
        <div className="flex justify-end gap-2"><BusyButton secondary onClick={() => setConfirmIssue(false)}>Hủy</BusyButton>
          <BusyButton busy={busy} onClick={actionAccess.protect("cln.diagnostic.issue", () => void issue())} requiredPermission={String(("cln.diagnostic.issue"))} disabled={clsDraft.dirty||clsDraft.conflict||!actionAccess.can("cln.diagnostic.issue")}>Xác nhận phát hành</BusyButton></div></div>
    </Modal>
  </div>;
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
// SHMS Clinical Pause Resume patch: v1
