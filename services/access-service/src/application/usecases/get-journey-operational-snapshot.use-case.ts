import { createHash } from 'node:crypto';
import type { CatalogAuthorizationPort } from '../ports/catalog-authorization.port.js';
import type { JourneySnapshotRepository } from '../ports/journey-snapshot.repository.js';
import { parseJourneyVisitId } from './journey-request.use-cases.js';
import { subtractBlockedWindows, journeyWeekday } from '../../domain/journey/journey-snapshot.policy.js';

/** D2 is an S2-only observational snapshot, NOT an actionable AI scheduling proposal. */
export class GetJourneyOperationalSnapshotUseCase {
  constructor(
    private readonly authorization: CatalogAuthorizationPort,
    private readonly repository: JourneySnapshotRepository,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async execute(token: string, rawVisitId: unknown) {
    const actor = await this.authorization.authorize(token, 'vis.visit.read');
    const visitId = parseJourneyVisitId(rawVisitId);
    const state = await this.repository.readS2State(actor.facilityId, visitId);
    const dayOfWeek = journeyWeekday(state.request.serviceDate);
    const roomMap = new Map(state.rooms.map(r=>[r.id,r]));
    const specialtyMap = new Map(state.specialties.map(s=>[s.id,s]));
    const roomQueue = new Map<string,{waiting:number;called:number;inService:number}>();
    for (const q of state.queues) {
      if (!q.active) continue;
      const item=roomQueue.get(q.roomId)??{waiting:0,called:0,inService:0};
      if(q.status==='WAITING')item.waiting++;
      if(q.status==='CALLED')item.called++;
      if(q.status==='IN_SERVICE')item.inService++;
      roomQueue.set(q.roomId,item);
    }
    const steps = state.request.specialtyIds.map(id=>({
      specialtyId:id,specialtyName:specialtyMap.get(id)?.name??'',
      kind:id===state.request.primarySpecialtyId?'PRIMARY' as const:'ADDITIONAL' as const,
      // Candidates only, NOT orders and NOT confirmed tasks.
      serviceChoices:state.services.filter(s=>s.specialtyId===id && s.status==='ACTIVE')
        .map(s=>({serviceId:s.id,durationMinutes:s.durationMinutes,version:s.version}))
        .sort((a,b)=>a.serviceId.localeCompare(b.serviceId)),
    }));
    const resources = state.schedules.flatMap(s=>{
      const room=s.roomId?roomMap.get(s.roomId):null;
      const specialty=specialtyMap.get(s.specialtyId);
      if (!room || !specialty || room.status!=='ACTIVE' || room.roomType!=='CONSULTATION' ||
          (room.departmentId && room.departmentId!==specialty.departmentId) ||
          s.timeZone!==state.timeZone) return [];
      const windows=s.weeklyWindows.filter(w=>w.dayOfWeek===dayOfWeek && w.mode==='IN_PERSON' &&
        Number.isSafeInteger(w.startMinute) && Number.isSafeInteger(w.endMinute) && w.startMinute>=0 && w.endMinute<=1440 && w.startMinute<w.endMinute)
        .map(w=>({startMinute:w.startMinute,endMinute:w.endMinute}));
      const blocked=s.exceptions.filter(e=>e.date===state.request.serviceDate && e.type==='BLOCK');
      const available=subtractBlockedWindows(windows,blocked);
      if (!available.length) return [];
      return [{scheduleId:s.id,scheduleVersion:s.version,doctorId:s.practitionerId,
        roomId:room.id,roomVersion:room.version,specialtyId:s.specialtyId,
        windows:available,queue:roomQueue.get(room.id)??{waiting:0,called:0,inService:0},
        practitionerValidated:false, candidateOnly:true}];
    }).sort((a,b)=>a.specialtyId.localeCompare(b.specialtyId)||a.doctorId.localeCompare(b.doctorId)||a.scheduleId.localeCompare(b.scheduleId));
    const dateParts=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(this.clock());
    const field=(key:string)=>dateParts.find(p=>p.type===key)?.value??'';
    const today=`${field('year')}-${field('month')}-${field('day')}`;
    const blockers = [
      'STEP_SERVICES_AND_DURATIONS_NOT_CONFIRMED',
      'CLINICAL_PRECEDENCE_NOT_CONFIRMED',
      'S1_PRACTITIONER_ELIGIBILITY_NOT_VERIFIED',
      'S3_CLINICAL_PROGRESS_NOT_INTEGRATED',
      'D4_QUEUE_ADMISSION_NOT_IMPLEMENTED',
    ];
    if(!state.request.clinicalOrdersApproved)blockers.push('CLINICAL_CONFIRMATION_REQUIRED');
    if(state.timeZone!=='Asia/Ho_Chi_Minh')blockers.push('TIMEZONE_NOT_SUPPORTED_FOR_PILOT');
    if(state.request.serviceDate!==today)blockers.push('VISIT_NOT_TODAY');
    if(!['WAITING','IN_EXAMINATION','WAITING_RESULTS'].includes(state.visit.status))blockers.push('VISIT_NOT_ELIGIBLE');
    if(!state.queues.some(q=>q.visitId===visitId))blockers.push('PRIMARY_QUEUE_NOT_FOUND');
    for(const step of steps)
      if(!resources.some(r=>r.specialtyId===step.specialtyId))blockers.push(`NO_S2_SCHEDULE_ROOM_CANDIDATE:${step.specialtyId}`);
    const material={request:state.request,visit:state.visit,
      queues:[...state.queues].sort((a,b)=>a.id.localeCompare(b.id)),
      steps,resources,rooms:[...state.rooms].sort((a,b)=>a.id.localeCompare(b.id)),
      services:[...state.services].sort((a,b)=>a.id.localeCompare(b.id))};
    return {
      schemaVersion:'shms.ai.journey-operational-snapshot.v2-s2-only',
      generatedAt:this.clock().toISOString(),facilityId:actor.facilityId,serviceDate:state.request.serviceDate,
      timeZone:state.timeZone,sourceHash:createHash('sha256').update(JSON.stringify(material)).digest('hex'),
      request:{requestId:state.request.id,visitId,status:state.request.status,primarySpecialtyId:state.request.primarySpecialtyId,
        requestedSpecialtyCount:state.request.specialtyIds.length,clinicalOrdersApproved:state.request.clinicalOrdersApproved},
      primaryVisit:{visitId,status:state.visit.status,version:state.visit.version,checkedInAt:state.visit.checkedInAt,
        assignedDoctorId:state.visit.doctorId,assignedRoomId:state.visit.roomId,
        estimatedPrimaryServiceMinutes:state.visit.durationMinutes,
        queueEntries:state.queues.filter(q=>q.visitId===visitId).map(q=>({queueEntryId:q.id,status:q.status,
          ticketNumber:q.ticketNumber,roomId:q.roomId,doctorId:q.doctorId,version:q.version}))},
      steps,resources,
      summary:{totalQueuesInFacilityDay:state.queues.length,candidateResources:resources.length,
        additionalSpecialties:steps.filter(s=>s.kind==='ADDITIONAL').length},
      policy:{queueDiscipline:'FIFO',aiDoesNotChangeQueueOrder:true,aiDoesNotCreateVisits:true,
        aiDoesNotCreateAppointments:true,noAutoClinicalOrders:true},
      readiness:{readyForLiveOptimization:false,readyForApply:false,blockers},
    };
  }
}
