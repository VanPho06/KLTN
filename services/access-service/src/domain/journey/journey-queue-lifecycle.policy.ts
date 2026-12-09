/** SHMS_AI_JOURNEY_QUEUE_LIFECYCLE_V1. Pure, S2-owned evidence; no database writes. */
export interface LifecycleQueue {
  id:string; visitId:string; facilityId:string; patientId:string; doctorId:string; roomId:string;
  serviceDate:string; timeZone:string; queueId:string; ticketNumber:number; version:number;
  status:string; active:boolean; serving:boolean; checkedInAt:number; calledAt:number|null;
  inServiceAt:number|null; completedAt:number|null; absentAt:number|null;
}
export interface LifecycleVisit {
  id:string; facilityId:string; patientId:string; doctorId:string; roomId:string;
  serviceDate:string; timeZone:string; mode:string; status:string; version:number; checkedInAt:number;
  signedAt:number|null; completionSignedAt:number|null; completionDoctorId:string; completionEventId:string;
}
export interface LifecycleEvent { queueId:string; type:string; at:number; metadata:Record<string,unknown>; }
export interface QueueHistoryProof { visitId:string; queueIds:string[]; latestQueueId:string|null; blockers:string[]; }
const ID=/^[a-f0-9]{24}$/;
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const version=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=2147483646;
const complete=(s:string)=>['CLINICALLY_COMPLETED','CLOSED'].includes(s);
const activeStatus=(s:string)=>['WAITING','CALLED','IN_SERVICE'].includes(s);
export const QUEUE_HISTORY_EVENT_TYPES=['ENQUEUED','PAUSED_FOR_RESULTS','MARKED_ABSENT','COMPLETED','COMPLETED_BY_CLINICAL_SIGNATURE'] as const;
/** Multi-ticket proof only. Legacy single-ticket occupancy remains unchanged. */
export function verifyQueueLifecycle(rows:readonly LifecycleQueue[], v:LifecycleVisit|undefined, events:readonly LifecycleEvent[], now:number):QueueHistoryProof {
  const issues=new Set<string>(); const add=(s:string)=>issues.add(s);
  const ordered=[...rows].sort((a,b)=>a.checkedInAt-b.checkedInAt||a.ticketNumber-b.ticketNumber||a.id.localeCompare(b.id));
  const ids=ordered.map(q=>q.id), first=ordered[0], last=ordered[ordered.length-1];
  const finish=():QueueHistoryProof=>({visitId:first?.visitId??v?.id??'',queueIds:[...ids].sort(),latestQueueId:issues.size?null:last?.id??null,blockers:[...issues].sort()});
  if(!v||!first||!last||rows.length<2||rows.length>100||new Set(ids).size!==rows.length||!finite(now)) {add('S2_QUEUE_HISTORY_INVALID');return finish();}
  const begin=Date.parse(`${v.serviceDate}T00:00:00+07:00`), end=begin+86400000;
  if(![v.id,v.facilityId,v.patientId,v.doctorId,v.roomId].every(x=>ID.test(x))||v.mode!=='IN_PERSON'||v.timeZone!=='Asia/Ho_Chi_Minh'||!version(v.version)||!finite(v.checkedInAt)||!finite(begin)||v.checkedInAt<begin||v.checkedInAt>=end||v.checkedInAt>now) add('S2_QUEUE_HISTORY_BINDING_INVALID');
  if(rows.filter(q=>q.active||q.serving).length>1) add('S2_MULTIPLE_ACTIVE_QUEUES_PER_VISIT');
  const byQueue=new Map<string,LifecycleEvent[]>();
  for(const e of events){if(!ids.includes(e.queueId)||!finite(e.at)||e.at>now||!e.metadata||typeof e.metadata!=='object'){add('S2_QUEUE_HISTORY_EVENT_INVALID');continue;}const list=byQueue.get(e.queueId)??[];list.push(e);byQueue.set(e.queueId,list);}
  const one=(q:LifecycleQueue,type:string)=>{const found=(byQueue.get(q.id)??[]).filter(e=>e.type===type);if(found.length>1)add('S2_QUEUE_HISTORY_EVENT_INVALID');return found.length===1?found[0]:undefined;};
  const vv=(e:LifecycleEvent|undefined):number=>version(e?.metadata.visitVersionAfter)?e.metadata.visitVersionAfter:NaN;
  const terminal=(q:LifecycleQueue,type:string,visitStatus:string)=>{const e=one(q,type);return e&&e.metadata.afterVersion===q.version&&e.metadata.visitStatusAfter===visitStatus&&version(e.metadata.beforeVersion)&&Number(e.metadata.beforeVersion)<=q.version&&q.version-Number(e.metadata.beforeVersion)<=1&&finite(vv(e))&&vv(e)<=v.version?e:undefined;};
  for(let i=0;i<ordered.length;i++){
    const q=ordered[i]!, prev=ordered[i-1];
    if(!ID.test(q.id)||q.visitId!==v.id||q.facilityId!==v.facilityId||q.patientId!==v.patientId||q.doctorId!==v.doctorId||q.roomId!==v.roomId||q.serviceDate!==v.serviceDate||q.timeZone!==v.timeZone||q.queueId!==`ROOM:${q.roomId}`||!version(q.version)||!Number.isSafeInteger(q.ticketNumber)||q.ticketNumber<1) add('S2_QUEUE_HISTORY_BINDING_INVALID');
    if(!['WAITING','CALLED','IN_SERVICE','DONE','ABSENT'].includes(q.status)||q.active!==activeStatus(q.status)||q.serving!==['CALLED','IN_SERVICE'].includes(q.status)) add('S2_QUEUE_HISTORY_STATE_INVALID');
    if(!finite(q.checkedInAt)||q.checkedInAt<v.checkedInAt||q.checkedInAt<begin||q.checkedInAt>=end||q.checkedInAt>now) add('S2_QUEUE_HISTORY_TIME_INVALID');
    const called=q.calledAt,started=q.inServiceAt,ended=q.completedAt,absent=q.absentAt;
    if(['CALLED','IN_SERVICE','DONE','ABSENT'].includes(q.status)&&(!finite(called)||called<q.checkedInAt||called>now))add('S2_QUEUE_HISTORY_TIME_INVALID');
    if(['IN_SERVICE','DONE'].includes(q.status)&&(!finite(started)||!finite(called)||started<called||started>now))add('S2_QUEUE_HISTORY_TIME_INVALID');
    if(q.status==='DONE'&&(!finite(ended)||!finite(started)||ended<=started||ended>now||absent!==null))add('S2_QUEUE_HISTORY_TIME_INVALID');
    if(q.status==='ABSENT'&&(!finite(absent)||!finite(called)||absent<called||absent>now||started!==null||ended!==null))add('S2_QUEUE_HISTORY_TIME_INVALID');
    if(activeStatus(q.status)&&(ended!==null||absent!==null||(['WAITING','CALLED'].includes(q.status)&&started!==null)))add('S2_QUEUE_HISTORY_TIME_INVALID');
    const enq=one(q,'ENQUEUED');
    if(!enq||enq.at!==q.checkedInAt||enq.metadata.previousEntryId!==(prev?.id??null)||!finite(vv(enq))||vv(enq)>v.version||(!prev&&enq.metadata.resumeAfterResults===true))add('S2_QUEUE_HISTORY_LINK_INVALID');
    if(prev){
      if(q.ticketNumber<=prev.ticketNumber||q.checkedInAt<prev.checkedInAt||!enq) add('S2_QUEUE_HISTORY_LINK_INVALID');
      if(prev.status==='DONE'){
        const pause=terminal(prev,'PAUSED_FOR_RESULTS','WAITING_RESULTS');
        if(!pause||pause.metadata.completionScope!=='ROOM_SERVICE'||!finite(prev.completedAt)||pause.at<prev.completedAt||pause.at>q.checkedInAt||enq?.metadata.resumeAfterResults!==true||vv(enq)!==vv(pause)+1) add('S2_QUEUE_HISTORY_PAUSE_EVIDENCE_MISSING');
        if(finite(prev.completedAt)&&prev.completedAt>q.checkedInAt) add('S2_QUEUE_HISTORY_OVERLAP');
      }else if(prev.status==='ABSENT'){
        const marked=terminal(prev,'MARKED_ABSENT','CHECKED_IN');
        if(!marked||marked.at!==prev.absentAt||marked.at>q.checkedInAt||enq?.metadata.resumeAfterResults===true||vv(enq)!==vv(marked)+1) add('S2_QUEUE_HISTORY_ABSENCE_EVIDENCE_MISSING');
        if(finite(prev.absentAt)&&prev.absentAt>q.checkedInAt)add('S2_QUEUE_HISTORY_OVERLAP');
      }else add('S2_QUEUE_HISTORY_STATE_INVALID');
      if(prev.active||prev.serving)add('S2_QUEUE_HISTORY_STATE_INVALID');
    }
  }
  if(complete(v.status)){
    const signature=terminal(last,'COMPLETED_BY_CLINICAL_SIGNATURE','CLINICALLY_COMPLETED');
    const manual=terminal(last,'COMPLETED','IN_EXAMINATION');
    const signed=v.signedAt;
    if(last.status!=='DONE'||last.active||last.serving||!finite(signed)||signed!==v.completionSignedAt||v.completionDoctorId!==v.doctorId||!v.completionEventId||signed>now||!finite(last.completedAt)||last.completedAt>signed||one(last,'PAUSED_FOR_RESULTS'))add('S2_QUEUE_HISTORY_COMPLETION_INVALID');
    // S2 also allows room service completion BEFORE signing; in that branch no signature queue event is emitted.
    if(signature){if(signature.at!==signed||signature.at!==last.completedAt||signature.metadata.eventId!==v.completionEventId||signature.metadata.signedBy!==v.doctorId||signature.metadata.completionScope!=='CLINICAL_SIGNATURE')add('S2_QUEUE_HISTORY_COMPLETION_INVALID');}
    else if(!manual||manual.at!==last.completedAt||manual.metadata.completionScope!=='ROOM_SERVICE'||vv(manual)>=v.version)add('S2_QUEUE_HISTORY_COMPLETION_INVALID');
  }else if(v.status==='WAITING_RESULTS'){
    const pause=terminal(last,'PAUSED_FOR_RESULTS','WAITING_RESULTS');
    if(last.status!=='DONE'||!pause||pause.metadata.completionScope!=='ROOM_SERVICE'||!finite(last.completedAt)||pause.at<last.completedAt||vv(pause)!==v.version)add('S2_QUEUE_HISTORY_PAUSE_EVIDENCE_MISSING');
  }else if(v.status==='CHECKED_IN'){
    const marked=terminal(last,'MARKED_ABSENT','CHECKED_IN');if(last.status!=='ABSENT'||!marked||marked.at!==last.absentAt||vv(marked)!==v.version)add('S2_QUEUE_HISTORY_STATE_INVALID');
  }else if(v.status==='WAITING'){
    if(!['WAITING','CALLED'].includes(last.status))add('S2_QUEUE_HISTORY_STATE_INVALID');
  }else if(v.status==='IN_EXAMINATION'){
    if(last.status!=='IN_SERVICE'&&!(last.status==='DONE'&&terminal(last,'COMPLETED','IN_EXAMINATION')))add('S2_QUEUE_HISTORY_STATE_INVALID');
  }else add('S2_QUEUE_HISTORY_STATE_INVALID');
  return finish();
}
/** Occupancy accepts only proof bound to the exact set of rows in the same snapshot. */
export function matchQueueHistory(proof:QueueHistoryProof|undefined,visitId:string,queueIds:readonly string[]):string[] {
  if(!proof||proof.visitId!==visitId||JSON.stringify(proof.queueIds)!==JSON.stringify([...queueIds].sort()))return ['S2_QUEUE_HISTORY_EVIDENCE_MISSING'];
  if(proof.blockers.length)return proof.blockers;
  return proof.latestQueueId&&queueIds.includes(proof.latestQueueId)?[]:['S2_QUEUE_HISTORY_INVALID'];
}
