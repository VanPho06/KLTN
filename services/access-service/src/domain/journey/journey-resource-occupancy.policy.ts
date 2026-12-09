/**
 * D3.4e: fail-closed, side-effect-free S2 evidence policy for SINGLE-day Journey preview.
 * Real-time occupancy is NOT inferred from a planned appointment's end when a queue is still active.
 * Only slots with remaining capacity and a verified S2 schedule tuple become candidate windows.
 * A READY result is a preview proof, never authorization to book/change a slot.
 */
import { matchQueueHistory, type QueueHistoryProof } from './journey-queue-lifecycle.policy.js';
export interface OccupancyMinuteWindow { startMinute: number; endMinute: number }
export interface OccupancySchedule {
  scheduleId: string; scheduleVersion: number; specialtyId: string;
  doctorId: string; roomId: string; windows: OccupancyMinuteWindow[];
}
export interface OccupancySlot {
  id: string; scheduleId: string; scheduleVersion: number;
  specialtyId: string; doctorId: string; roomId: string | null;
  status: string; capacity: number; reservedCount: number;
  startAt: string; endAt: string; version: number;
}
export interface OccupancyQueue {
  id: string; visitId: string; doctorId: string; roomId: string;
  status: string; active: boolean; inServiceAt: string | null; completedAt: string | null;
}
export interface OccupancyVisit {
  id: string; appointmentId: string | null; status: string;
}
export interface OccupancyAppointment {
  id: string; slotId: string; doctorId: string; status: string;
  startAt: string; endAt: string;
}
export interface OccupancyInput {
  facilityId: string; serviceDate: string; capturedAt: string;
  /** S2 trusted clock, not a client-supplied value. */
  now: string;
  schedules: OccupancySchedule[];
  slots: OccupancySlot[];
  queues: OccupancyQueue[];
  queueHistories?: QueueHistoryProof[];
  visits: OccupancyVisit[];
  appointments: OccupancyAppointment[];
}
export type OccupancyResult =
  | { status: 'BLOCKED'; blockers: string[]; occupancyComplete: false;
      previewOnly: true; readyForApply: false }
  | { status: 'VERIFIED'; blockers: []; occupancyComplete: true;
      previewOnly: true; readyForApply: false;
      /** Verified FREE 30-minute slots, not broad doctor shift windows. */
      slotWindowsByScheduleId: Record<string, OccupancyMinuteWindow[]>;
      occupancy: Array<{
        resourceId: string; kind: 'DOCTOR' | 'ROOM'; facilityId: string;
        source: 'S2'; capturedAt: string; complete: true;
        busyIntervals: OccupancyMinuteWindow[];
      }> };

const ID=/^[0-9a-f]{24}$/;
const DAY=/^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const VALID_QUEUES=new Set(['WAITING','CALLED','IN_SERVICE','DONE','ABSENT']);
const LIMIT={schedules:300,slots:3000,queues:1500,visits:1500,appointments:2500};
const validId=(v:unknown):v is string=>typeof v==='string'&&ID.test(v);
function integer(v:unknown,lo:number,hi:number):v is number {
  return typeof v==='number'&&Number.isSafeInteger(v)&&v>=lo&&v<=hi;
}
function stamp(v:unknown):number {
  if(typeof v!=='string'|| !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(v))return NaN;
  return Date.parse(v);
}
function compact(rows:OccupancyMinuteWindow[]):OccupancyMinuteWindow[]{
  const sorted=[...rows].sort((a,b)=>a.startMinute-b.startMinute||a.endMinute-b.endMinute);
  const result:OccupancyMinuteWindow[]=[];
  for(const row of sorted){
    const previous=result[result.length-1];
    if(previous&&row.startMinute<=previous.endMinute)previous.endMinute=Math.max(previous.endMinute,row.endMinute);
    else result.push({...row});
  }
  return result;
}
function unique<T>(rows:T[],key:(row:T)=>string):boolean{
  return new Set(rows.map(key)).size===rows.length;
}
function validInterval(w:OccupancyMinuteWindow):boolean{
  return integer(w?.startMinute,0,1439)&&integer(w?.endMinute,1,1440)&&w.startMinute<w.endMinute;
}
function occupiedWindow(start:number,end:number,dayStart:number):OccupancyMinuteWindow|null{
  // Over-approximate fractional actual times to the FULL minute for conservative safety.
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return null;
  const lo=Math.max(0,Math.floor((start-dayStart)/60000));
  const hi=Math.min(1440,Math.ceil((end-dayStart)/60000));
  return lo<hi?{startMinute:lo,endMinute:hi}:null;
}
function slotWindow(start:number,end:number,dayStart:number):OccupancyMinuteWindow|null{
  if(!Number.isFinite(start)||!Number.isFinite(end)||start<dayStart||end>dayStart+86400000||end-start!==30*60000)return null;
  const lo=(start-dayStart)/60000,hi=(end-dayStart)/60000;
  return integer(lo,0,1439)&&integer(hi,1,1440)?{startMinute:lo,endMinute:hi}:null;
}
/** Must be called ONLY after the repository reads all in-scope S2 rows in one Mongo snapshot. */
export function buildJourneyResourceOccupancy(input:OccupancyInput):OccupancyResult{
  const issues=new Set<string>();
  const add=(s:string)=>issues.add(s);
  if(!validId(input.facilityId)||!DAY.test(input.serviceDate))add('S2_SCOPE_INVALID');
  const start=Date.parse(`${input.serviceDate}T00:00:00+07:00`);
  if(!Number.isFinite(start)||new Date(start+7*3600*1000).toISOString().slice(0,10)!==input.serviceDate)
    add('S2_DATE_INVALID');
  const current=stamp(input.now),captured=stamp(input.capturedAt);
  if(!Number.isFinite(current)||!Number.isFinite(captured)||captured>current||current-captured>120000)
    add('STALE_S2_OCCUPANCY');
  if(Number.isFinite(current)&&Number.isFinite(start) && (current<start||current>=start+86400000))
    add('JOURNEY_SERVICE_DATE_NOT_TODAY');
  if(!input.schedules.length||input.schedules.length>LIMIT.schedules||
     input.slots.length>LIMIT.slots||input.queues.length>LIMIT.queues||
     input.visits.length>LIMIT.visits||input.appointments.length>LIMIT.appointments)
    add('S2_OCCUPANCY_SCOPE_LIMIT');
  if(!unique(input.schedules,x=>x.scheduleId)||!unique(input.slots,x=>x.id)||
     !unique(input.queues,x=>x.id)||!unique(input.visits,x=>x.id)||
     !unique(input.appointments,x=>x.id))add('S2_OCCUPANCY_DUPLICATE');
  const slots=new Map(input.slots.map(s=>[s.id,s]));
  const visitByAppointment=new Map<string,OccupancyVisit>();
  const queueByVisit=new Map<string,OccupancyQueue>();
  const queuesByVisit=new Map<string,OccupancyQueue[]>();
  const relevantDoctors=new Set(input.schedules.map(s=>s.doctorId));
  const relevantRooms=new Set(input.schedules.map(s=>s.roomId));
  const busy=new Map<string,OccupancyMinuteWindow[]>();
  const put=(kind:'DOCTOR'|'ROOM',id:string,w:OccupancyMinuteWindow)=>{
    if((kind==='DOCTOR'&&!relevantDoctors.has(id))||(kind==='ROOM'&&!relevantRooms.has(id)))return;
    const key=`${kind}:${id}`;busy.set(key,[...(busy.get(key)??[]),w]);
  };
  for(const s of input.schedules) {
    if(![s.scheduleId,s.doctorId,s.roomId,s.specialtyId].every(validId)||
       !integer(s.scheduleVersion,0,2147483646)||!Array.isArray(s.windows)||
       !s.windows.length||!s.windows.every(validInterval))add('S2_CANDIDATE_SCHEDULE_INVALID');
  }
  for(const v of input.visits) {
    if(!validId(v.id)||!(v.appointmentId===null||validId(v.appointmentId)))add('S2_VISIT_LINK_INVALID');
    if(v.appointmentId){
      if(visitByAppointment.has(v.appointmentId))add('S2_DUPLICATE_APPOINTMENT_VISIT');
      visitByAppointment.set(v.appointmentId,v);
    }
  }
  for(const q of input.queues){
    if(![q.id,q.visitId,q.doctorId,q.roomId].every(validId)||!VALID_QUEUES.has(q.status)){
      add('S2_QUEUE_INVALID');continue;
    }
    const history=queuesByVisit.get(q.visitId)??[];
    history.push(q);queuesByVisit.set(q.visitId,history);
    if(q.status==='DONE') {
      const a=stamp(q.inServiceAt),b=stamp(q.completedAt);
      const w=occupiedWindow(a,b,start);
      if(!w||b>current||q.active) {add('S2_QUEUE_END_INVALID');continue;}
      put('DOCTOR',q.doctorId,w);put('ROOM',q.roomId,w);
    } else if(q.status==='IN_SERVICE'||q.status==='CALLED'||q.status==='WAITING'){
      if(!q.active){add('S2_ACTIVE_QUEUE_FLAG_MISMATCH');continue;}
      // Even WAITING/CALLED may start at any time; a planned booking end does NOT prove the live end.
      if(relevantDoctors.has(q.doctorId)||relevantRooms.has(q.roomId))add('ACTIVE_QUEUE_UNKNOWN_RESOURCE_END');
    } else if(q.active) add('S2_QUEUE_FLAGS_INVALID');
  }
  for(const [visitId,history] of queuesByVisit){
    if(history.length===1){queueByVisit.set(visitId,history[0]!);continue;}
    if(history.filter(q=>q.active).length>1)add('S2_MULTIPLE_ACTIVE_QUEUES_PER_VISIT');
    const matches=(input.queueHistories??[]).filter(p=>p.visitId===visitId);
    const proof=matches.length===1?matches[0]:undefined;
    const errors=matchQueueHistory(proof,visitId,history.map(q=>q.id));
    for(const error of errors)add(error);
    if(!errors.length&&proof){const latest=history.find(q=>q.id===proof.latestQueueId);if(latest)queueByVisit.set(visitId,latest);}
  }
  for(const a of input.appointments){
    const slot=slots.get(a.slotId);
    const from=stamp(a.startAt),to=stamp(a.endAt);
    if(!validId(a.id)||!validId(a.slotId)||!validId(a.doctorId)||
       !['CONFIRMED','CHECKED_IN'].includes(a.status)||!slot||
       slot.doctorId!==a.doctorId||stamp(slot.startAt)!==from||stamp(slot.endAt)!==to||
       !slot.roomId||!validId(slot.roomId)) {add('S2_APPOINTMENT_SLOT_MISMATCH');continue;}
    if(slot.reservedCount<1||slot.status==='OPEN')add('S2_APPOINTMENT_CAPACITY_MISMATCH');
    const linked=visitByAppointment.get(a.id);
    if(a.status==='CHECKED_IN'&&!linked) {add('CHECKED_IN_VISIT_MISSING');continue;}
    if(a.status==='CHECKED_IN'&&linked){
      const q=queueByVisit.get(linked.id);
      if(linked.status==='CLINICALLY_COMPLETED'||linked.status==='CLOSED'){
        if(!q||q.status!=='DONE'||q.active){add('COMPLETED_VISIT_QUEUE_MISMATCH');continue;}
        // Appointment has already been fulfilled; the corresponding FULL slot is still NOT freed.
        continue;
      }
    }
    const w=occupiedWindow(from,to,start);
    if(!w){add('S2_APPOINTMENT_INTERVAL_INVALID');continue;}
    put('DOCTOR',a.doctorId,w);put('ROOM',slot.roomId,w);
  }
  const available:Record<string,OccupancyMinuteWindow[]>={};
  for(const s of input.schedules){
    const windows:OccupancyMinuteWindow[]=[];
    for(const slot of input.slots){
      if(slot.scheduleId!==s.scheduleId)continue;
      // A stale/mismatched slot must not be silently skipped for an otherwise matching schedule.
      if(slot.scheduleVersion!==s.scheduleVersion||slot.doctorId!==s.doctorId||
         slot.roomId!==s.roomId||slot.specialtyId!==s.specialtyId||
         !integer(slot.capacity,1,20)||!integer(slot.reservedCount,0,20)||
         slot.reservedCount>slot.capacity||!integer(slot.version,0,2147483646)){
        add(`S2_SLOT_TUPLE_INVALID:${s.scheduleId}`);continue;
      }
      if(slot.status!=='OPEN'||slot.reservedCount!==0||slot.capacity!==1)continue;
      const from=stamp(slot.startAt),to=stamp(slot.endAt);
      const w=slotWindow(from,to,start);
      if(!w){add(`S2_SLOT_TIME_INVALID:${s.scheduleId}`);continue;}
      if(from<current)continue;
      if(!s.windows.some(x=>w.startMinute>=x.startMinute&&w.endMinute<=x.endMinute)){
        add(`S2_SLOT_OUTSIDE_SCHEDULE:${s.scheduleId}`);continue;
      }
      windows.push(w);
    }
    // A verified empty schedule is unavailable, not corrupt evidence. The preview compiler must still find a bundle for every step.
    // Do NOT merge adjacent slots: each candidate window must preserve its 30-minute boundary.
    available[s.scheduleId]=windows.sort((a,b)=>a.startMinute-b.startMinute||a.endMinute-b.endMinute);
  }
  if(issues.size)return {status:'BLOCKED',blockers:[...issues].sort(),occupancyComplete:false,previewOnly:true,readyForApply:false};
  const occupancy:Extract<OccupancyResult,{status:'VERIFIED'}>['occupancy']=[];
  for(const id of [...relevantDoctors].sort())occupancy.push({resourceId:id,kind:'DOCTOR',facilityId:input.facilityId,source:'S2',capturedAt:input.capturedAt,complete:true,busyIntervals:compact(busy.get(`DOCTOR:${id}`)??[])});
  for(const id of [...relevantRooms].sort())occupancy.push({resourceId:id,kind:'ROOM',facilityId:input.facilityId,source:'S2',capturedAt:input.capturedAt,complete:true,busyIntervals:compact(busy.get(`ROOM:${id}`)??[])});
  return {status:'VERIFIED',blockers:[],occupancyComplete:true,previewOnly:true,readyForApply:false,
    slotWindowsByScheduleId:available,occupancy};
}
