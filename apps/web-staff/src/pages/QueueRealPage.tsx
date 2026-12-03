import {WorkHint} from '../components/WorkspaceTools';
import { useActionAccess } from '../lib/action-access';
import { queueActionPermission } from '../lib/action-access-policy';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { loadAllPractitioners } from '../features/scheduling-api';
import { useStaffAccess } from '../lib/staff-access';
import { textMatches, waitMinutes, serviceMinutes, formatMinutes, validId, elapsedMinutes } from '../features/front-desk-display';
import { loadAllDepartmentsForSpecialties } from '../features/specialties-api';
import { getReceptionSpecialties } from '../features/reception-api';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity, AlertCircle, CalendarDays, CheckCircle2, ClipboardList,
  Clock3, History, Loader2, Megaphone, RefreshCw, RotateCcw,
  Search, Stethoscope, UserRoundX, Users, Volume2,BrainCircuit
} from 'lucide-react';
import { PageHead, Panel, Modal } from '../components/UI';
import { getFacility } from '../features/facility-api';
import { getReceptionVisits } from '../features/reception-api';
import {
  listActiveQueueRooms, listRoomQueue, listQueueEvents, getQueueVisit, getQueueOverview,
  mutateQueue, queueError, type QueueEntry, type QueueStatus,
} from '../features/queue-api';
import axios from 'axios';
import { readJourneyRequest } from '../features/journey-request-api';

type StatusFilter = 'ALL' | QueueStatus;
type ConfirmAction = 'MARK_ABSENT' | 'ENQUEUE' | 'COMPLETE_SERVICE';
const statuses: { value: StatusFilter; label: string }[] = [
  { value: 'ALL', label: 'Tất cả trạng thái' },
  { value: 'WAITING', label: 'Đang chờ' },
  { value: 'CALLED', label: 'Đang gọi' },
  { value: 'IN_SERVICE', label: 'Đang khám' },
  { value: 'DONE', label: 'Đã phục vụ' },
  { value: 'ABSENT', label: 'Vắng mặt' },
  { value: 'CANCELLED', label: 'Đã hủy' },
];
const statusLabel: Record<QueueStatus, string> = {
  WAITING: 'Đang chờ', CALLED: 'Đang gọi', IN_SERVICE: 'Đang khám',
  DONE: 'Đã phục vụ', ABSENT: 'Vắng mặt', CANCELLED: 'Đã hủy',
};
const statusStyle: Record<QueueStatus, string> = {
  WAITING: 'bg-slate-100 text-slate-700',
  CALLED: 'bg-blue-100 text-blue-800',
  IN_SERVICE: 'bg-emerald-100 text-emerald-800',
  DONE: 'bg-teal-50 text-teal-700',
  ABSENT: 'bg-amber-100 text-amber-800',
  CANCELLED: 'bg-rose-50 text-rose-700',
};
const eventNames: Record<string, string> = {
  ENQUEUED: 'Cấp số vào hàng đợi', CALLED: 'Gọi bệnh nhân',
  RECALLED: 'Gọi lại', MARKED_ABSENT: 'Đánh dấu vắng mặt',
  SERVICE_STARTED: 'Bắt đầu khám', COMPLETED: 'Kết thúc phục vụ',
};

function dateInZone(timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date());
    const val = (type: string) => parts.find(p => p.type === type)?.value ?? '';
    return `${val('year')}-${val('month')}-${val('day')}`;
  } catch { return dateInZone('Asia/Ho_Chi_Minh'); }
}
function time(value: string | null, zone: string): string {
  if (!value) return '—';
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: zone, hour: '2-digit', minute: '2-digit',
      day: '2-digit', month: '2-digit', hour12: false,
    }).format(new Date(value));
  } catch { return '—'; }
}
function StatusPill({ status }: { status: QueueStatus }) {
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${statusStyle[status]}`}>
    {statusLabel[status]}
  </span>;
}
function Stat({ title, value, icon }: { title: string; value: number; icon: ReactNode }) {
  return <div className="rounded-2xl border border-slate-200 bg-white px-4 py-4 shadow-sm">
    <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-500">
      {title}<span className="text-slate-400">{icon}</span>
    </div>
    <div className="mt-2 text-3xl font-extrabold text-slate-800">{value}</div>
  </div>;
}

/** Trang hàng đợi S2 thực tế. Không dùng mock/Store hay ưu tiên tự đặt. */
export function QueueRealPage() {
  const actionAccess = useActionAccess();
  const qc = useQueryClient();
  const staff = useStaffAccess();
  const [params] = useSearchParams();
  const incomingRoom=params.get('roomId'), incomingEntry=params.get('entryId'), incomingDay=params.get('day');
  const [roomId, setRoomId] = useState(validId(incomingRoom)?incomingRoom:'');
  const [day, setDay] = useState(()=>incomingDay&&/^20\d{2}-\d{2}-\d{2}$/.test(incomingDay)&&Number.isFinite(Date.parse(incomingDay))?incomingDay:dateInZone('Asia/Ho_Chi_Minh'));
  const manualDayRef = useRef(Boolean(incomingDay));
  const [departmentFilter,setDepartmentFilter]=useState('');
  const [specialtyFilter,setSpecialtyFilter]=useState('');
  const [now,setNow]=useState(Date.now());
  useEffect(()=>{const t=window.setInterval(()=>setNow(Date.now()),15000);return()=>window.clearInterval(t);},[]);
  const [filter, setFilter] = useState<StatusFilter>('ALL');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState(validId(incomingEntry)?incomingEntry:'');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [modal, setModal] = useState<{ action: ConfirmAction; id: string } | null>(null);
  const [reason, setReason] = useState('');
  // Retry cùng thao tác giữ nguyên UUID, tránh 2 lần gọi/cấp số do timeout.
  const keys = useRef<Record<string, string>>({});
  const operationLock=useRef(false);

  const facility = useQuery({ queryKey: ['s2', 'queue', 'facility'], queryFn: getFacility, staleTime: 5 * 60_000, retry: false });
  const zone = facility.data?.timezone || 'Asia/Ho_Chi_Minh';
  useEffect(() => {
    if (!manualDayRef.current && facility.data?.timezone) setDay(dateInZone(facility.data.timezone));
  }, [facility.data?.timezone]);
  const today = dateInZone(zone);
  const isToday = day === today;

  const roomsQuery = useQuery({ queryKey: ['s2', 'queue', 'rooms'], queryFn: listActiveQueueRooms, staleTime: 60_000 });
  const overviewQuery=useQuery({queryKey:['s2','queue','overview',staff.staffId,day],queryFn:()=>getQueueOverview(day),enabled:staff.ready&&Boolean(day),refetchInterval:busy?false:15000,retry:false});
  const overview=overviewQuery.data;
  const own=overview?.scope==='OWN';
  const scopedRooms=useMemo(()=>{
    if(!overviewQuery.isSuccess||!overview||overview.staffId!==staff.staffId)return [];
    const known=(roomsQuery.data??[]).filter(r=>!own||overview.rooms.some(o=>o.roomId===r.id));
    return [...known.map(r=>({id:r.id,name:r.name,roomCode:r.roomCode,departmentId:r.departmentId})),...overview.rooms.filter(o=>!known.some(r=>r.id===o.roomId)).map(o=>({id:o.roomId,name:o.roomName,roomCode:o.roomCode,departmentId:null}))];
  },[roomsQuery.data,overview,overviewQuery.isSuccess,staff.staffId,own]);
  const rooms=scopedRooms;
  const departmentsQuery=useQuery({queryKey:['s2','queue','departments'],queryFn:loadAllDepartmentsForSpecialties,enabled:staff.can('cfg.department.read'),staleTime:60000,retry:false});
  const specialtiesQuery=useQuery({queryKey:['s2','queue','specialties'],queryFn:getReceptionSpecialties,enabled:staff.can('cfg.specialty.read'),staleTime:60000,retry:false});
  const doctorsQuery=useQuery({queryKey:['s2','practitioners'],queryFn:loadAllPractitioners,enabled:staff.can('apt.schedule.read'),staleTime:60000,retry:false});
  const doctorName=(id:string)=>doctorsQuery.data?.find(d=>d.practitionerId===id)?.fullName??(id===staff.staffId?'Bác sĩ của tôi':`BS · ${id.slice(-6)}`);
  const specialtyName=(id:string)=>specialtiesQuery.data?.find(s=>s.id===id)?.name??id;
  useEffect(()=>{if(!overviewQuery.isSuccess)return;setRoomId(previous=>rooms.some(r=>r.id===previous)?previous:(rooms[0]?.id??''));},[rooms,overviewQuery.isSuccess]);

  const queueQuery = useQuery({
    queryKey: ['s2', 'queue', 'entries', roomId, day],
    queryFn: () => listRoomQueue(roomId, day),
    enabled: Boolean(roomId && day && overviewQuery.isSuccess && rooms.some(r=>r.id===roomId)),
    refetchInterval: busy ? false : 15_000,
    refetchOnWindowFocus: true,
  });
  const visitsQuery = useQuery({
    queryKey: ['s2', 'queue', 'visits', day],
    queryFn: () => getReceptionVisits(day),
    enabled: Boolean(day && overviewQuery.isSuccess && staff.can('vis.visit.read')),
    refetchInterval: 30_000,
    retry: false,
  });
  const visitsById = useMemo(() => new Map((visitsQuery.data ?? []).map(v => [v.id, v])), [visitsQuery.data]);
  const entries = queueQuery.data ?? [];
  const selected = entries.find(e => e.id === selectedId)
    ?? entries.find(e => e.status === 'CALLED' || e.status === 'IN_SERVICE')
    ?? entries.find(e => e.status === 'WAITING')
    ?? entries[0];

  const journeyQuery = useQuery({
    queryKey: ['s2', 'journey-request', selected?.visitId],
    queryFn: () => readJourneyRequest(selected!.visitId),
    enabled: Boolean(selected?.visitId),
    retry: false,
    staleTime: 30_000,
  });

  const hasJourneyRequest =
    journeyQuery.isSuccess &&
    journeyQuery.data.visitId === selected?.visitId;

  const journeyNotFound =
    axios.isAxiosError(journeyQuery.error) &&
    journeyQuery.error.response?.status === 404;

  const events = useQuery({
    queryKey: ['s2', 'queue', 'events', selected?.id],
    queryFn: () => listQueueEvents(selected!.id),
    enabled: Boolean(selected?.id),
    retry: false,
  });
  const viewing = useMemo(() => entries.filter(entry => {
    if (filter !== 'ALL' && entry.status !== filter) return false;
    const visit = visitsById.get(entry.visitId);
    return textMatches(search,[entry.displayCode,entry.visitCode,entry.roomNameSnapshot,visit?.patientSnapshot?.fullName,visit?.patientSnapshot?.patientCode]);
  }), [entries, filter, search, visitsById]);
  const inRoom = entries.find(e => e.status === 'IN_SERVICE');
  const called = entries.find(e => e.status === 'CALLED');
  const serving = inRoom ?? called;
  const room = rooms.find(r => r.id === roomId);
  const roomSummary=overview?.rooms.find(r=>r.roomId===roomId);
  const canCall = isToday && Boolean(roomSummary?.canCall) && !serving && entries.some(e=>e.status==='WAITING') && !busy && overviewQuery.isSuccess && !overviewQuery.isError && queueQuery.isSuccess && !queueQuery.isError && !queueQuery.isFetching;
  const filteredRooms=rooms.filter(r=>{
    const roomVisits=(visitsQuery.data??[]).filter(v=>v.assignment.roomId===r.id);
    return (!departmentFilter||r.departmentId===departmentFilter||roomVisits.some(v=>v.assignment.departmentId===departmentFilter))&&(!specialtyFilter||roomVisits.some(v=>v.assignment.specialtyId===specialtyFilter));
  });
  useEffect(()=>{if(busy||(!departmentFilter&&!specialtyFilter))return;setRoomId(previous=>filteredRooms.some(r=>r.id===previous)?previous:(filteredRooms[0]?.id??''));},[busy,departmentFilter,specialtyFilter,filteredRooms]);
  const stats=overview?.rooms.reduce((a,r)=>({waiting:a.waiting+r.counts.WAITING,called:a.called+r.counts.CALLED,serving:a.serving+r.counts.IN_SERVICE,done:a.done+r.counts.DONE}),{waiting:0,called:0,serving:0,done:0});

  async function refresh() {
    await Promise.allSettled([
      qc.invalidateQueries({ queryKey: ['s2', 'queue', 'entries'] }),
      qc.invalidateQueries({ queryKey: ['s2', 'queue', 'overview'] }),
      qc.invalidateQueries({ queryKey: ['s2', 'queue', 'visits'] }),
      qc.invalidateQueries({ queryKey: ['s2', 'queue', 'rooms'] }),
      qc.invalidateQueries({ queryKey: ['s2', 'queue', 'events'] }),
    ]);
  }

  async function act(command: Parameters<typeof mutateQueue>[0], label: string) {
    if (!actionAccess.canNow(queueActionPermission(command.action))) return;
    if (operationLock.current || busy || !isToday || !overviewQuery.isSuccess || !queueQuery.isSuccess || queueQuery.isError || overviewQuery.isError) return;
    if(command.action==='CALL_NEXT'&&!canCall)return;
    operationLock.current=true;
    setError(''); setNotice(''); setBusy(true);
    // Serialize the actual request body; a retry has exactly the same fingerprint.
    const fingerprint = JSON.stringify(command);
    const key = keys.current[fingerprint] ?? crypto.randomUUID();
    keys.current[fingerprint] = key;
    try {
      const result = await mutateQueue(command, key);
      delete keys.current[fingerprint];
      setSelectedId(result.data.entry.id);
      setModal(null); setReason('');
      setNotice(`${label}: ${result.data.entry.displayCode}${result.replayed ? ' (yêu cầu đã được ghi nhận trước đó)' : ''}.`);
      await refresh();
    } catch (e) {
      setError(queueError(e));
      // Không xóa key khi lỗi/timeout; nếu server đã commit, lần retry sẽ trả receipt.
      await qc.invalidateQueries({ queryKey: ['s2', 'queue', 'entries'] });
    } finally { operationLock.current=false;setBusy(false); }
  }

  function openModal(action: ConfirmAction, entry: QueueEntry) {
    setReason(''); setModal({ action, id: entry.id }); setError('');
  }

  async function confirmAction() {
    if (!modal || busy) return;
    const entry = entries.find(e => e.id === modal.id);
    if (!entry) { setError('Phiếu không còn trong danh sách. Hãy tải lại.'); setModal(null); return; }
    if (modal.action === 'MARK_ABSENT') {
      if (entry.status !== 'CALLED' || !reason.trim()) return;
      await act({ action: 'MARK_ABSENT', entryId: entry.id, expectedVersion: entry.version, reason: reason.trim() }, 'Đã đánh dấu vắng mặt');
    } else if (modal.action === 'ENQUEUE') {
      if (entry.status !== 'ABSENT' || !reason.trim()) return;
      // Lượt vắng được S2 đổi về CHECKED_IN; muốn xếp lại cần version Visit mới.
      try {
        setBusy(true);
        const visit = await getQueueVisit(entry.visitId);
        if (visit.status !== 'CHECKED_IN') throw new Error('Chỉ xếp lại khi lượt khám ở trạng thái CHECKED_IN.');
        setBusy(false);
        await act({ action: 'ENQUEUE', visitId: visit.id, expectedVersion: visit.version, reason: reason.trim() }, 'Đã cấp phiếu mới');
      } catch (e) { setError(queueError(e)); setBusy(false); }
    } else {
      if (entry.status !== 'IN_SERVICE') return;
      try {
        setBusy(true);
        const visit = await getQueueVisit(entry.visitId);
        if (visit.status !== 'IN_EXAMINATION') throw new Error('Lượt khám không còn ở trạng thái IN_EXAMINATION.');
        setBusy(false);
        await act({
          action: 'COMPLETE_SERVICE', entryId: entry.id,
          expectedVersion: entry.version, expectedVisitVersion: visit.version
        }, 'Đã kết thúc phục vụ phòng');
      } catch (e) { setError(queueError(e)); setBusy(false); }
    }
  }

  return <>
    <PageHead title={own?'Hàng đợi của tôi':'Quản lý hàng đợi'} desc={own?'Các phiếu được phân công cho bạn. Thứ tự gọi vẫn do FIFO của phòng quyết định.':'Theo dõi các phòng khám và điều phối bệnh nhân theo FIFO.'}
      actions={<button type="button" className="btn-soft" onClick={() => void refresh()} disabled={busy}>
        <RefreshCw size={16} /> Làm mới
      </button>} />
    <div className="mb-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
      <div className="flex flex-wrap justify-between gap-2 items-center"><div><h2 className="font-bold text-slate-800">{own?'Phòng có bệnh nhân của tôi':'Tổng quan phòng khám'}</h2><p className="text-xs text-slate-500">{day} · số liệu trong phạm vi được phép đọc</p></div><span className="text-xs text-slate-500">{overviewQuery.isFetching?'Đang đồng bộ…':overviewQuery.isSuccess?'Cập nhật '+time(new Date(overviewQuery.dataUpdatedAt).toISOString(),zone):'Chưa đồng bộ'}</span></div>
      {overviewQuery.isError&&<p role="alert" className="text-sm text-rose-700">{queueError(overviewQuery.error)}. Không thao tác khi chưa xác minh phạm vi.</p>}
      {overviewQuery.isPending&&<p className="text-sm text-slate-500">Đang xác minh phạm vi hàng đợi…</p>}
      {stats&&overviewQuery.isSuccess&&<div className="grid grid-cols-2 md:grid-cols-4 gap-3"><Stat title="Đang chờ" value={stats.waiting} icon={<Users size={19}/>}/><Stat title="Đang gọi" value={stats.called} icon={<Volume2 size={19}/>}/><Stat title="Đang khám" value={stats.serving} icon={<Stethoscope size={19}/>}/><Stat title="Đã phục vụ" value={stats.done} icon={<CheckCircle2 size={19}/>}/></div>}
      {!own&&overviewQuery.isSuccess&&<div className="grid gap-3 md:grid-cols-2"><label className="text-xs font-semibold text-slate-600">Khoa<select className="field mt-1" disabled={busy} value={departmentFilter} onChange={e=>{setDepartmentFilter(e.target.value);setSpecialtyFilter('');}}><option value="">Tất cả khoa</option>{(departmentsQuery.data??[]).map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label><label className="text-xs font-semibold text-slate-600">Chuyên khoa<select className="field mt-1" disabled={busy||!visitsQuery.isSuccess} value={specialtyFilter} onChange={e=>setSpecialtyFilter(e.target.value)}><option value="">Tất cả chuyên khoa</option>{(specialtiesQuery.data??[]).filter(s=>!departmentFilter||s.departmentId===departmentFilter).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label></div>}
      {overviewQuery.isSuccess&&<div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{filteredRooms.map(r=>{const o=overview?.rooms.find(x=>x.roomId===r.id);const assigned=[...new Set((visitsQuery.data??[]).filter(v=>v.assignment.roomId===r.id).map(v=>v.assignment.doctorId))];return <button key={r.id} type="button" aria-pressed={roomId===r.id} disabled={busy} onClick={()=>{setRoomId(r.id);setSelectedId('');setError('');setNotice('');}} className={'rounded-xl border p-4 text-left transition-colors '+(roomId===r.id?'border-sky-500 bg-sky-50 ring-1 ring-sky-500':'border-slate-200 hover:border-sky-300')}><div className="flex gap-3 justify-between"><div><p className="font-bold text-slate-800">{r.name}</p><p className="text-xs text-slate-500">{r.roomCode}</p>{assigned.length>0&&<p className="text-xs text-slate-500 mt-1">{assigned.map(doctorName).join(', ')}</p>}</div><div className="text-right"><div className="text-2xl font-bold tabular-nums text-slate-800">{o?.counts.WAITING??0}</div><div className="text-xs text-slate-500">Đang chờ</div></div></div><div className="mt-3 border-t border-slate-200 pt-2 flex justify-between text-xs"><span>Phiếu hiện tại: <b>{o?.currentCode??'—'}</b></span><span className="text-sky-700 font-medium">{roomId===r.id?'Đang xem':'Xem phòng →'}</span></div></button>;})}{!filteredRooms.length&&<p className="py-4 text-sm text-slate-500">Không có phòng phù hợp trong phạm vi.</p>}</div>}
      {(departmentFilter||specialtyFilter)&&<p className="text-xs text-slate-500">Bộ lọc thu hẹp danh sách phòng; thống kê vẫn tính toàn bộ phiếu được phép xem trong phòng.</p>}
    </div>
    <div className="mb-4"><WorkHint>Chọn phòng khám → kiểm tra phiếu đang phục vụ → gọi bệnh nhân tiếp theo theo thứ tự FIFO. Bác sĩ chỉ bắt đầu khám cho phiếu được phân công.</WorkHint></div>
    <div className="grid grid-cols-1 md:grid-cols-[minmax(220px,1fr)_auto_auto] gap-3 mb-4 items-end rounded-2xl border border-slate-200 bg-white p-4">
      <label className="text-xs font-semibold text-slate-600">Phòng khám
        <select className="field mt-1 w-full" value={roomId} onChange={e => { setRoomId(e.target.value); setSelectedId(''); setError(''); setNotice(''); }} disabled={roomsQuery.isLoading || busy}>
          {filteredRooms.length === 0 && <option value="">Không có phòng phù hợp</option>}
          {filteredRooms.map(room => <option key={room.id} value={room.id}>{room.roomCode} · {room.name}</option>)}
        </select>
      </label>
      <label className="text-xs font-semibold text-slate-600">Ngày phục vụ
        <span className="relative block mt-1"><CalendarDays size={15} className="absolute left-3 top-3 text-slate-400 pointer-events-none" />
          <input type="date" className="field !pl-9" value={day} onChange={e => { manualDayRef.current = true; setDay(e.target.value); setSelectedId(''); }} disabled={busy} />
        </span>
      </label>
      <button type="button" className="btn-primary h-10 disabled:opacity-50 disabled:cursor-not-allowed" disabled={(!canCall) || !actionAccess.can("que.entry.call")}
        onClick={actionAccess.protect("que.entry.call", () => void act({ action: 'CALL_NEXT', roomId, serviceDate: day }, 'Đã gọi bệnh nhân'))} data-required-permission={String(("que.entry.call"))}>
        {busy ? <Loader2 size={16} className="animate-spin" /> : <Megaphone size={16} />} Gọi số tiếp theo
      </button>
    </div>
    {own&&roomId&&!roomSummary?.canCall&&!serving&&entries.some(e=>e.status==='WAITING')&&<p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">Chưa thể gọi phiếu của bạn: phòng đang bận hoặc phiếu đứng đầu FIFO thuộc bác sĩ khác.</p>}
    {!isToday && <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">Đang xem hàng chờ ngày {day}. Chỉ xem lịch sử; thao tác gọi/khám chỉ được phép trong ngày hiện tại theo múi giờ cơ sở ({zone}).</div>}
    {facility.isError && <div className="mb-4 text-xs text-amber-700">Không đọc được múi giờ cơ sở; tạm dùng Asia/Ho_Chi_Minh. Nếu cơ sở dùng múi giờ khác, cần cấp quyền đọc thông tin cơ sở.</div>}
    {roomsQuery.error && <div role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{queueError(roomsQuery.error)}</div>}
    {queueQuery.error && <div role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{queueError(queueQuery.error)}</div>}
    {error && <div role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}
    {notice && <div role="status" className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
    {visitsQuery.isError && <div className="mb-4 text-xs text-amber-700">Không tải được thông tin lượt khám: {queueError(visitsQuery.error)}. Vẫn hiển thị số phiếu và mã lượt khám từ S2.</div>}
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4 mb-4">
      <Stat title="Đang chờ" value={entries.filter(e => e.status === 'WAITING').length} icon={<Users size={19} />} />
      <Stat title="Đang gọi" value={entries.filter(e => e.status === 'CALLED').length} icon={<Volume2 size={19} />} />
      <Stat title="Đang khám" value={entries.filter(e => e.status === 'IN_SERVICE').length} icon={<Stethoscope size={19} />} />
      <Stat title="Vắng mặt" value={entries.filter(e => e.status === 'ABSENT').length} icon={<UserRoundX size={19} />} />
    </div>
    <div className="grid xl:grid-cols-[minmax(0,1fr)_340px] gap-4 items-start">
      <div className="min-w-0 space-y-4">
        <Panel title="Đang phục vụ tại phòng" icon={<Activity size={18} />}>
          {serving ? <div className="flex flex-wrap justify-between gap-4 items-center">
            <div><div className="text-[11px] uppercase font-bold tracking-widest text-slate-400">{room?.name ?? serving.roomNameSnapshot}</div>
              <div className="text-4xl font-extrabold text-blue-700 mt-2">{serving.displayCode}</div>
              <div className="text-sm font-semibold text-slate-700 mt-1">{visitsById.get(serving.visitId)?.patientSnapshot?.fullName ?? serving.visitCode}</div>
              <div className="text-xs text-slate-500 mt-1">{doctorName(serving.doctorId)}{visitsById.get(serving.visitId)?.assignment.specialtyId?' · '+specialtyName(visitsById.get(serving.visitId)!.assignment.specialtyId):''}</div>
              <div className="text-xs text-slate-500 mt-1">Đã gọi {serving.callCount} lần · {time(serving.calledAt, zone)}</div>
            </div>
            <div className="space-y-2"><StatusPill status={serving.status} />{serving.status==='CALLED'&&<div className="flex flex-wrap gap-2"><button type="button" className="btn-soft" disabled={busy||!isToday||!actionAccess.can('que.entry.recall')} onClick={actionAccess.protect('que.entry.recall',()=>void act({action:'RECALL',entryId:serving.id,expectedVersion:serving.version},'Đã gọi lại'))}>Gọi lại</button><button type="button" className="btn-primary" disabled={busy||!isToday||!actionAccess.can('que.entry.start-service')||staff.staffId!==serving.doctorId} onClick={actionAccess.protect('que.entry.start-service',()=>void act({action:'START_SERVICE',entryId:serving.id,expectedVersion:serving.version},'Bắt đầu khám'))}>Bắt đầu khám</button><button type="button" className="btn-ghost" disabled={busy||!isToday||!actionAccess.can('que.entry.mark-absent')} onClick={()=>openModal('MARK_ABSENT',serving)}>Vắng mặt</button></div>}{serving.status==='IN_SERVICE'&&<><p className="text-sm text-slate-600">Thời gian phục vụ: {formatMinutes(serviceMinutes(serving.status,serving.inServiceAt,serving.completedAt,now,isToday))}</p><div className="flex gap-2"><Link className="btn-primary" to={`/examinations?visitId=${encodeURIComponent(serving.visitId)}`}>Mở hồ sơ khám</Link><button type="button" className="btn-soft" disabled={busy||!isToday||!actionAccess.can('que.entry.complete-service')||staff.staffId!==serving.doctorId} onClick={()=>openModal('COMPLETE_SERVICE',serving)}>Kết thúc phục vụ</button></div></>}</div>
          </div> : <div className="text-sm text-slate-500">Chưa có bệnh nhân đang được gọi hoặc khám. Bấm “Gọi số tiếp theo” để lấy số WAITING đầu tiên từ Backend.</div>}
        </Panel>
        <Panel title={`Danh sách phiếu trong phòng (${entries.length})`} icon={<ClipboardList size={18} />}>
          <div className="flex flex-wrap gap-2 mb-4">
            <label className="relative flex-1 min-w-[160px]"><Search size={16} className="absolute top-3 left-3 text-slate-400" />
              <input className="field !pl-9" value={search} onChange={e => setSearch(e.target.value)} placeholder="Số phiếu, mã lượt, tên bệnh nhân..." aria-label="Tìm kiếm hàng chờ" /></label>
            <select value={filter} onChange={e => setFilter(e.target.value as StatusFilter)} className="field w-auto" aria-label="Lọc trạng thái">
              {statuses.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </div>
          {queueQuery.isPending && roomId && <p className="py-7 text-center text-slate-500 text-sm">Đang tải hàng chờ từ S2...</p>}
          {!roomId && <p className="py-7 text-center text-slate-500 text-sm">Chọn phòng khám đang hoạt động để xem hàng chờ.</p>}
          {!queueQuery.isPending && !queueQuery.error && roomId && <div className="overflow-x-auto"><table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-slate-500 text-left"><tr><th className="px-3 py-3">Số phiếu</th><th className="px-3 py-3">Bệnh nhân / lượt khám</th><th className="px-3 py-3">Giờ vào hàng</th><th className="px-3 py-3">Thời gian chờ</th><th className="px-3 py-3">Trạng thái</th><th className="px-3 py-3">Chi tiết</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{viewing.map(e => <tr key={e.id} className={selected?.id === e.id ? 'bg-blue-50/70' : 'hover:bg-slate-50'}>
              <td className="px-3 py-3 font-extrabold text-blue-700 whitespace-nowrap">{e.displayCode}</td>
              <td className="px-3 py-3"><div className="font-semibold text-slate-800">{visitsById.get(e.visitId)?.patientSnapshot?.fullName ?? 'Chưa có thông tin bệnh nhân'}</div><div className="text-xs text-slate-500">{e.visitCode}</div><div className="text-xs text-slate-500">{doctorName(e.doctorId)}{visitsById.get(e.visitId)?.assignment.specialtyId?' · '+specialtyName(visitsById.get(e.visitId)!.assignment.specialtyId):''}</div></td>
              <td className="px-3 py-3 whitespace-nowrap text-slate-500">{time(e.checkedInAt, zone)}</td>
              <td className="px-3 py-3 whitespace-nowrap"><span className={e.status==='WAITING'&&(waitMinutes(e.status,e.checkedInAt,e.calledAt,now,isToday)??0)>=30?'rounded-full bg-rose-50 text-rose-800 px-2 py-1':e.status==='WAITING'&&(waitMinutes(e.status,e.checkedInAt,e.calledAt,now,isToday)??0)>=15?'rounded-full bg-amber-50 text-amber-800 px-2 py-1':'text-slate-600'}>{formatMinutes(waitMinutes(e.status,e.checkedInAt,e.calledAt,now,isToday))}</span></td>
              <td className="px-3 py-3 whitespace-nowrap"><StatusPill status={e.status} /></td>
              <td className="px-3 py-3"><button type="button" className="btn-soft !px-3 !py-1.5" onClick={() => setSelectedId(e.id)}>Chọn</button></td>
            </tr>)}</tbody></table>
            {viewing.length === 0 && <p className="text-sm text-slate-500 text-center py-8">Không có phiếu phù hợp với bộ lọc.</p>}
          </div>}
          <div className="mt-3 text-xs text-slate-400">Dữ liệu tự đồng bộ mỗi 15 giây khi không thực hiện thao tác. Thứ tự số phiếu do Backend S2 quyết định, không hỗ trợ đổi thứ tự thủ công.</div>
        </Panel>
      </div>
      <div className="min-w-0 space-y-4">
        <Panel title="Điều phối phiếu" icon={<Megaphone size={18} />}>
          {!isToday&&<WorkHint tone="warning">Ngày đang xem không phải ngày hiện tại. Các thao tác phục vụ bị khóa.</WorkHint>}
          {selected ? <div className="space-y-4">
            <div className="rounded-xl bg-slate-50 p-4"><div className="text-xs font-semibold uppercase tracking-wider text-slate-500">Phiếu được chọn</div>
              <div className="text-3xl font-extrabold text-blue-700 mt-1">{selected.displayCode}</div>
              <div className="mt-1 font-semibold text-slate-800">{visitsById.get(selected.visitId)?.patientSnapshot?.fullName ?? selected.visitCode}</div>
              <div className="text-xs text-slate-500 mt-1">Lượt khám: {selected.visitCode}</div>
              <div className="mt-3"><StatusPill status={selected.status} /></div>
            </div>
            {selected.status === 'CALLED' && <div className="grid grid-cols-1 gap-2">
              <button type="button" className="btn-soft" disabled={(busy || !isToday) || !actionAccess.can("que.entry.recall")} onClick={actionAccess.protect("que.entry.recall", () => void act({ action: 'RECALL', entryId: selected.id, expectedVersion: selected.version }, 'Đã gọi lại'))} data-required-permission={String(("que.entry.recall"))}><RotateCcw size={16} /> Gọi lại bệnh nhân</button>
              <button type="button" className="btn-primary" disabled={(busy || !isToday || staff.staffId!==selected.doctorId || queueQuery.isError) || !actionAccess.can("que.entry.start-service")} onClick={actionAccess.protect("que.entry.start-service", () => void act({ action: 'START_SERVICE', entryId: selected.id, expectedVersion: selected.version }, 'Bắt đầu khám'))} data-required-permission={String(("que.entry.start-service"))}><Stethoscope size={16} /> Bắt đầu khám</button>
              <button type="button" className="btn-soft" disabled={(busy || !isToday) || !actionAccess.can("que.entry.mark-absent")} onClick={actionAccess.protect("que.entry.mark-absent", () => openModal('MARK_ABSENT', selected))} data-required-permission={String(("que.entry.mark-absent"))}><UserRoundX size={16} /> Đánh dấu vắng mặt</button>
            </div>}
            {selected.status === 'IN_SERVICE' && <div className="space-y-2">
              <Link to={`/examinations?visitId=${encodeURIComponent(selected.visitId)}`} className="btn-primary w-full justify-center"><Stethoscope size={16} /> Mở hồ sơ khám S3</Link>
              <button type="button" className="btn-soft w-full" disabled={(busy || !isToday || staff.staffId!==selected.doctorId || queueQuery.isError) || !actionAccess.can("que.entry.complete-service")} onClick={actionAccess.protect("que.entry.complete-service", () => openModal('COMPLETE_SERVICE', selected))} data-required-permission={String(("que.entry.complete-service"))}><CheckCircle2 size={16} /> Kết thúc phục vụ phòng</button>
            </div>}
            {selected.status === 'ABSENT' && <button type="button" className="btn-soft w-full" disabled={(busy || !isToday) || !actionAccess.can("que.entry.enqueue")} onClick={actionAccess.protect("que.entry.enqueue", () => openModal('ENQUEUE', selected))} data-required-permission={String(("que.entry.enqueue"))}><RotateCcw size={16} /> Người bệnh quay lại — cấp số mới</button>}
            {selected.status === 'WAITING' && <p className="text-xs text-slate-600">Phiếu đang chờ. Bấm “Gọi số tiếp theo” ở đầu trang để Backend chọn số nhỏ nhất đang chờ; không gọi tùy ý từ danh sách.</p>}
            {selected.status === 'DONE' && <Link to={`/examinations?visitId=${encodeURIComponent(selected.visitId)}`} className="btn-soft w-full justify-center"><Stethoscope size={16} /> Xem hồ sơ S3</Link>}

            {hasJourneyRequest && (
              <div className="space-y-2">
                <Link
                  to={`/journeys/ai?visitId=${encodeURIComponent(
                    selected.visitId
                  )}`}
                  className="btn-primary w-full justify-center"
                >
                  <BrainCircuit size={16} />
                  Xem hành trình AI
                </Link>

                {selected.status !== 'DONE' && (
                  <p className="text-xs text-amber-700">
                    Lượt khám chính chưa kết thúc phục vụ.
                    Bạn có thể xem hành trình nhưng chưa
                    được chạy CP-SAT.
                  </p>
                )}
              </div>
            )}

            {journeyQuery.isError && !journeyNotFound && (
              <p className="text-xs text-rose-700" role="alert">
                Không thể kiểm tra yêu cầu hành trình AI.
              </p>
            )}

            <div className="border-t pt-3 space-y-2 text-xs text-slate-500">
              <div className="flex justify-between"><span>Chờ đến lần gọi đầu</span><b>{formatMinutes(events.data?.find(e=>e.eventType==='CALLED')?elapsedMinutes(selected.checkedInAt,events.data.find(e=>e.eventType==='CALLED')!.occurredAt):null)}</b></div>
              <div className="flex justify-between"><span>Thời gian phục vụ</span><b>{formatMinutes(serviceMinutes(selected.status,selected.inServiceAt,selected.completedAt,now,isToday))}</b></div>
              <div className="flex justify-between"><span>Gọi lần</span><b>{selected.callCount}</b></div>
              <div className="flex justify-between"><span>Đã gọi lúc</span><b>{time(selected.calledAt, zone)}</b></div>
              <div className="flex justify-between"><span>Bắt đầu khám</span><b>{time(selected.inServiceAt, zone)}</b></div>
              <div className="flex justify-between"><span>Kết thúc phục vụ</span><b>{time(selected.completedAt, zone)}</b></div>
            </div>
          </div> : <p className="text-sm text-slate-500">Chưa có phiếu nào để điều phối.</p>}
        </Panel>
        <Panel title="Timeline phục vụ" icon={<History size={17} />}>
          {!selected && <p className="text-sm text-slate-500">Chọn một phiếu để xem sự kiện từ Backend.</p>}
          {selected && events.isPending && <div className="flex gap-2 items-center text-sm text-slate-500"><Loader2 size={15} className="animate-spin" /> Đang tải...</div>}
          {selected && events.error && <div role="alert" className="text-xs text-rose-700">{queueError(events.error)}</div>}
          {selected && events.data?.length === 0 && <p className="text-sm text-slate-500">Chưa có sự kiện.</p>}
          <div className="space-y-3">{events.data?.map(ev => <div className="relative border-l-2 border-sky-200 pl-4 before:absolute before:-left-[5px] before:top-1 before:h-2 before:w-2 before:rounded-full before:bg-sky-500" key={ev.id}>
            <div className="text-sm font-semibold text-slate-700">{eventNames[ev.eventType] ?? ev.eventType}</div>
            <div className="text-xs text-slate-500 mt-1"><Clock3 size={12} className="inline mr-1" />{time(ev.occurredAt, zone)}</div>
            {ev.reason && <div className="text-xs text-slate-600 mt-1">Lý do: {ev.reason}</div>}
          </div>)}</div>
        </Panel>
      </div>
    </div>
    <Modal open={Boolean(modal)} onClose={() => { if (!busy) { setModal(null); setReason(''); } }}
      title={modal?.action === 'MARK_ABSENT' ? 'Xác nhận bệnh nhân vắng mặt' : modal?.action === 'ENQUEUE' ? 'Cấp lại số hàng chờ' : 'Kết thúc phục vụ tại phòng'}>
      <div className="space-y-4 text-sm">
        {modal?.action === 'COMPLETE_SERVICE' ?
          <div className="rounded-xl bg-amber-50 p-3 text-amber-800"><AlertCircle size={16} className="inline mr-1" />Thao tác này đưa phiếu hàng chờ sang DONE và giải phóng phòng; <b>không ký hoặc đóng hồ sơ khám S3</b>. Chỉ bác sĩ được phân công mới thực hiện được.</div>
          : <label className="block font-semibold text-slate-700">Lý do (bắt buộc)
            <textarea className="field mt-2 min-h-[100px]" value={reason} maxLength={1000} onChange={e => setReason(e.target.value)} placeholder={modal?.action === 'MARK_ABSENT' ? 'Ví dụ: Gọi nhiều lần không có mặt...' : 'Ví dụ: Bệnh nhân quay lại sau khi vắng...'} />
          </label>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" disabled={busy} onClick={() => setModal(null)}>Hủy</button>
          <button type="button" className="btn-primary" disabled={(busy || !isToday || (modal?.action !== 'COMPLETE_SERVICE' && !reason.trim())) || !actionAccess.can(queueActionPermission(modal?.action))} onClick={actionAccess.protect(queueActionPermission(modal?.action), () => void confirmAction())} data-required-permission={String((queueActionPermission(modal?.action)) ?? '')}>
            {busy && <Loader2 size={15} className="animate-spin" />} Xác nhận
          </button></div>
      </div>
    </Modal>
  </>;
}
