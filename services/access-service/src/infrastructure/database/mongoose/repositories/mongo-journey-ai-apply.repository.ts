/**
 * S2 owns Journey AI proposal + atomic Apply; no direct S3 or client-supplied scheduling data.
 * Booking is delegated to the EXISTING MongoAppointmentRepository.createInSession.
 */
import { createHash, randomUUID } from 'node:crypto';
import { Types, mongo, type Connection, type ClientSession } from 'mongoose';
import type { CatalogActor } from '../../../../application/ports/catalog-authorization.port.js';
import type { BookingPatient } from '../../../../application/ports/appointment.repository.js';
import type { PractitionerView } from '../../../../application/ports/doctor-schedule.repository.js';
import type { JourneyAiApplyRepository, JourneyApplyProposal, JourneyPreviewForApply } from '../../../../application/usecases/journey-ai-apply.use-case.js';
import { CatalogError, type CatalogErrorCode } from '../../../../application/errors/catalog.error.js';
import { journeyApplyBlockers, type ApplyStep, OBJECT_ID } from '../../../../domain/journey/journey-apply.policy.js';
import { CAPACITY_STATUSES } from '../../../../domain/scheduling/appointment.js';
import { JOURNEY_CONSUMER } from '@shms/clinical-events/journey';
import { MongoAppointmentRepository } from './mongo-appointment.repository.js';
import { assertPatientAppointmentAvailable } from './patient-appointment-availability.js';
import { canApplyJourneyForVisit } from '../../../../domain/journey/journey-apply-authorization.policy.js';
import { assertJourneyQueueHistoryDay } from './journey-queue-lifecycle.read.js';

const O = (id:string) => new Types.ObjectId(id);
const hex=(value:unknown):string => value instanceof Types.ObjectId ? value.toHexString() : '';
interface Proposed extends Omit<JourneyApplyProposal,'id'|'facilityId'|'primaryVisitId'|'patientId'|'planId'|'generatedAt'|'expiresAt'|'appliedAt'> {
  _id:Types.ObjectId; facilityId:Types.ObjectId; primaryVisitId:Types.ObjectId; patientId:Types.ObjectId;
  planId:Types.ObjectId; generatedAt:Date; expiresAt:Date; appliedAt:Date|null; createdBy:Types.ObjectId;
}
interface ExecutionStep {
  stepId:string;appointmentId:string;slotId:string;doctorId:string;roomId:string;specialtyId:string;serviceId:string;
  startAt:string;endAt:string;dependsOn:string[];
}
interface Execution {
  _id:Types.ObjectId;facilityId:Types.ObjectId;primaryVisitId:Types.ObjectId;patientId:Types.ObjectId;planId:Types.ObjectId;
  proposalId:Types.ObjectId;status:'APPLIED';steps:ExecutionStep[];createdAt:Date;createdBy:Types.ObjectId;
}
interface ApplyReceipt { _id:Types.ObjectId;facilityId:Types.ObjectId;actorAccountId:Types.ObjectId;idempotencyKey:string;
  requestHash:string;result:{status:'APPLIED';executionId:string;primaryVisitId:string;appointments:Array<{stepId:string;appointmentId:string;slotId:string;status:'CONFIRMED'}>};createdAt:Date; }
interface Evidence {facilityId:Types.ObjectId;visitId:Types.ObjectId;patientId:Types.ObjectId;journeyRequestId:Types.ObjectId;
  planId:Types.ObjectId;eventId:string;payloadHash:string;clinicalVersion:number;status:string;
  steps:Array<{stepId:string;specialtyId:string;serviceCode:string;serviceType:string;durationMinutes:number;dependsOn:string[]}>;}
const hash=(visitId:string,proposalId:string) => createHash('sha256').update(JSON.stringify([visitId,proposalId])).digest('hex');
const fail=(code:string,msg:string):never=>{
  // Reuse existing S2 error contract; keep the Journey-specific blocker in message.
  const kind:CatalogErrorCode = code==='JOURNEY_PROPOSAL_NOT_FOUND' ? 'CATALOG_NOT_FOUND' :
    code==='PATIENT_NOT_ELIGIBLE' ? 'PATIENT_NOT_ELIGIBLE' :
    code==='CATALOG_STORAGE_NOT_READY' ? 'CATALOG_STORAGE_NOT_READY' :
    code==='S1_DOCTOR_NOT_VERIFIED' ? 'INVALID_REFERENCE' :
    code==='INVALID_INPUT'||code==='INVALID_AI_RESULT' ? 'INVALID_INPUT' : 'VERSION_CONFLICT';
  throw new CatalogError(kind,`${code}: ${msg}`);
};
const dateFor=(day:string,minute:number):Date=>new Date(Date.parse(`${day}T00:00:00+07:00`)+minute*60000);
function pView(p:Proposed):JourneyApplyProposal {
  return {id:p._id.toHexString(),facilityId:p.facilityId.toHexString(),primaryVisitId:p.primaryVisitId.toHexString(),
    patientId:p.patientId.toHexString(),planId:p.planId.toHexString(),clinicalVersion:p.clinicalVersion,
    evidenceEventId:p.evidenceEventId,serviceDate:p.serviceDate,scenarioId:p.scenarioId,status:p.status,
    generatedAt:p.generatedAt.toISOString(),expiresAt:p.expiresAt.toISOString(),appliedAt:p.appliedAt?.toISOString()??null,
    steps:p.steps};
}
export class MongoJourneyAiApplyRepository implements JourneyAiApplyRepository {
  constructor(private readonly connection:Connection,
    private readonly bookings:Pick<MongoAppointmentRepository,'createInSession'>) {}
  private db() {const db=this.connection.db;if(!db||db.databaseName!=='shms_access')throw new Error('JOURNEY_APPLY_DATABASE_UNAVAILABLE');return db;}
  async ensureIndexes() {
    const db=this.db();
    await db.collection('journey_ai_proposals').createIndex({facilityId:1,primaryVisitId:1,generatedAt:-1});
    await db.collection('journey_ai_proposals').createIndex({facilityId:1,status:1,expiresAt:1});
    await db.collection('journey_executions').createIndex({facilityId:1,primaryVisitId:1},{unique:true});
    await db.collection('journey_ai_apply_requests').createIndex({facilityId:1,actorAccountId:1,idempotencyKey:1},{unique:true});
  }
  async assertIndexes() {
    const db=this.db();
    for(const [collection,key] of [
      ['journey_executions',{facilityId:1,primaryVisitId:1}],
      ['journey_ai_apply_requests',{facilityId:1,actorAccountId:1,idempotencyKey:1}],
    ] as const){
      const indexes=await db.collection(collection).indexes();
      if(!indexes.some(x=>x.unique===true&&JSON.stringify(x.key)===JSON.stringify(key)))
        throw new Error(`JOURNEY_APPLY_INDEX_MISSING:${collection}; run db:journey:apply:indexes`);
    }
  }
  private async evidence(actor:CatalogActor,visitId:string,session?:ClientSession):Promise<Evidence> {
    const db=this.db(), F=O(actor.facilityId),V=O(visitId);
    const opts=session?{session}:{};
    const ev=await db.collection<Evidence>('journey_clinical_evidence').findOne({facilityId:F,visitId:V},opts);
    if(!ev||ev.status!=='RECEIVED_PENDING_CATALOG_VERIFICATION'||
       !OBJECT_ID.test(hex(ev.planId))||!Array.isArray(ev.steps))
      return fail('JOURNEY_CLINICAL_CHANGED','Clinical Evidence S2 chưa sẵn sàng hoặc không hợp lệ');
    const inbox=await db.collection('inbox_events').findOne({facilityId:F,eventId:ev.eventId,consumerName:JOURNEY_CONSUMER,status:'PROCESSED'},opts);
    if(!inbox) return fail('JOURNEY_CLINICAL_CHANGED','S2 chưa xử lý thành công sự kiện S3');
    return ev;
  }
  async prepare(actor:CatalogActor,preview:JourneyPreviewForApply):Promise<JourneyApplyProposal> {
    const db=this.db(), facilityId=O(actor.facilityId), visitId=O(preview.visitId), now=new Date();
    if(preview.facilityId!==actor.facilityId||!OBJECT_ID.test(preview.visitId)||
       !['OPTIMAL','FEASIBLE'].includes(preview.status)||!Array.isArray(preview.schedule)||
       !/^\d{4}-\d{2}-\d{2}$/.test(preview.serviceDate))
      return fail('INVALID_INPUT','AI Preview không hợp lệ');
    if(await db.collection('journey_executions').findOne({facilityId,primaryVisitId:visitId},{projection:{_id:1}}))
      return fail('JOURNEY_ALREADY_APPLIED','Hành trình đã được xác nhận, không tạo đề xuất mới');
    const req=await db.collection('patient_journey_requests').findOne({facilityId,visitId});
    const visit=await db.collection('visits').findOne({_id:visitId,facilityId});
    if(!req||!visit||req.status!=='REQUESTED'||!['CLINICALLY_COMPLETED','CLOSED'].includes(String(visit.status))||
      hex(visit.patientId)!==hex(req.patientId))return fail('INVALID_VISIT_STATE','Visit/Journey Request không hợp lệ');
    const ev=await this.evidence(actor,preview.visitId);
    if(!ev.patientId.equals(visit.patientId)||!ev.journeyRequestId.equals(req._id)||ev.steps.length!==preview.schedule.length)
      return fail('JOURNEY_CLINICAL_CHANGED','Kế hoạch S3 không khớp Journey Request');
    const used=new Set<string>(); const steps:ApplyStep[]=[];
    for(const raw of preview.schedule){
      if(!raw||typeof raw!=='object'||Array.isArray(raw))return fail('INVALID_AI_RESULT','AI trả bước không hợp lệ');
      const r=raw as Record<string,unknown>;
      const step=ev.steps.find(s=>s.stepId===r.stepId);
      if(!step||used.has(step.stepId)||step.serviceCode!==r.serviceCode||
        !Number.isSafeInteger(r.startMinute)||!Number.isSafeInteger(r.endMinute))
        return fail('INVALID_AI_RESULT','AI trả bước không thuộc kế hoạch được duyệt');
      used.add(step.stepId);
      if(!Array.isArray(r.resourceIds)||![3,4].includes(r.resourceIds.length)||r.resourceIds.some(x=>typeof x!=='string'))
        return fail('INVALID_AI_RESULT','AI phải chọn đúng doctor, room, schedule và ràng buộc bệnh nhân');
      const resourceIds=r.resourceIds as string[];
      if(resourceIds.length===4&&resourceIds.filter(x=>x===`P:${preview.visitId}`).length!==1)
        return fail('INVALID_AI_RESULT','AI trả ràng buộc bệnh nhân không khớp Visit');
      const ids=resourceIds.filter(x=>!x.startsWith('P:'));
      if(ids.length!==3)return fail('INVALID_AI_RESULT','AI trả tài nguyên không hợp lệ');
      const doctor=ids.find(x=>x.startsWith('D:'))?.slice(2)??'';
      const room=ids.find(x=>x.startsWith('R:'))?.slice(2)??'';
      const schedule=ids.find(x=>x.startsWith('W:'))?.slice(2)??'';
      if(![doctor,room,schedule].every(x=>OBJECT_ID.test(x))||
        new Set(ids.map(x=>x.slice(0,1))).size!==3)return fail('INVALID_AI_RESULT','Thiếu định danh tài nguyên AI');
      const start=dateFor(preview.serviceDate,r.startMinute as number),end=dateFor(preview.serviceDate,r.endMinute as number);
      const choices=await db.collection('appointment_slots').find({facilityId,scheduleId:O(schedule),practitionerId:O(doctor),roomId:O(room),
        specialtyId:O(step.specialtyId),mode:'IN_PERSON',startAt:start,endAt:end,capacity:1,reservedCount:0,status:'OPEN'}).limit(2).toArray();
      if(choices.length!==1||start<=now)return fail('AI_SLOT_CHANGED','Không xác định được chính xác slot còn trống của AI');
      const s=choices[0]!;
      const services=await db.collection('service_catalogs').find({facilityId,serviceCode:step.serviceCode,
        specialtyId:O(step.specialtyId),serviceType:'EXAM',status:'ACTIVE',durationMinutes:step.durationMinutes}).limit(2).toArray();
      if(services.length!==1)return fail('JOURNEY_SERVICE_CHANGED','Dịch vụ khám đã thay đổi hoặc không duy nhất');
      const service=services[0]!;
      if(!(s._id instanceof Types.ObjectId)||!(service._id instanceof Types.ObjectId)||!Number.isSafeInteger(s.version)||
        !Number.isSafeInteger(s.scheduleVersion)||end.getTime()-start.getTime()!==step.durationMinutes*60000)
        return fail('INVALID_AI_RESULT','Phiên bản slot, thời lượng hoặc dịch vụ sai');
      steps.push({stepId:step.stepId,serviceCode:step.serviceCode,serviceId:hex(service._id),specialtyId:step.specialtyId,
        slotId:hex(s._id),slotVersion:Number(s.version),scheduleId:schedule,scheduleVersion:Number(s.scheduleVersion),
        doctorId:doctor,roomId:room,startAt:start.toISOString(),endAt:end.toISOString(),durationMinutes:step.durationMinutes,
        dependsOn:[...step.dependsOn],bookingKey:randomUUID()});
    }
    const errors=journeyApplyBlockers(steps,now.getTime(),preview.serviceDate);
    if(errors.length)return fail('INVALID_AI_RESULT',`AI_JOURNEY_APPLY_BLOCKED:${errors.join(',')}`);
    // Check current patient time BEFORE persisting a proposal; Apply repeats inside the transaction.
    for(const step of steps)await assertPatientAppointmentAvailable(db,facilityId,visit.patientId,new Date(step.startAt),new Date(step.endAt),new Date());
    const p:Proposed={_id:new Types.ObjectId(),facilityId,primaryVisitId:visitId,patientId:visit.patientId,
      planId:ev.planId,clinicalVersion:ev.clinicalVersion,evidenceEventId:ev.eventId,
      serviceDate:preview.serviceDate,scenarioId:preview.scenarioId,status:'PROPOSED',steps,
      generatedAt:now,expiresAt:new Date(now.getTime()+300_000),appliedAt:null,createdBy:O(actor.accountId)};
    await db.collection<Proposed>('journey_ai_proposals').insertOne(p);
    return pView(p);
  }
  async latest(actor:CatalogActor,visitId:string):Promise<JourneyApplyProposal|null> {
    const p=await this.db().collection<Proposed>('journey_ai_proposals').findOne({facilityId:O(actor.facilityId),
      primaryVisitId:O(visitId)},{sort:{generatedAt:-1,_id:-1}});
    if(!p)return null;
    const result=pView(p);
    if(result.status==='PROPOSED'&&Date.parse(result.expiresAt)<=Date.now())result.status='EXPIRED';
    return result;
  }
  async load(actor:CatalogActor,visitId:string,proposalId:string):Promise<JourneyApplyProposal> {
    const p=await this.db().collection<Proposed>('journey_ai_proposals')
      .findOne({_id:O(proposalId),facilityId:O(actor.facilityId),primaryVisitId:O(visitId)});
    if(!p)return fail('JOURNEY_PROPOSAL_NOT_FOUND','Không tìm thấy đề xuất trong cơ sở');
    return pView(p);
  }
  async assertApplyScope(actor:CatalogActor,visitId:string,session?:ClientSession):Promise<void> {
    const db=this.db();
    const visit=await db.collection('visits').findOne({_id:O(visitId),facilityId:O(actor.facilityId)},
      { ...(session?{session}:{}),projection:{facilityId:1,'assignment.doctorId':1,mode:1} });
    if(!canApplyJourneyForVisit(actor,visit?{facilityId:hex(visit.facilityId),doctorId:hex(visit.assignment?.doctorId),mode:String(visit.mode)}:null))
      throw new CatalogError('FORBIDDEN','Chỉ bác sĩ được phân công hoặc lễ tân cùng cơ sở được xác nhận hành trình');
  }
  async replay(actor:CatalogActor,key:string,visitId:string,proposalId:string):Promise<{data:unknown;replayed:boolean}|null> {
    await this.assertApplyScope(actor,visitId);
    const receipt=await this.db().collection<ApplyReceipt>('journey_ai_apply_requests').findOne({facilityId:O(actor.facilityId),
      actorAccountId:O(actor.accountId),idempotencyKey:key});
    if(!receipt)return null;
    if(receipt.requestHash!==hash(visitId,proposalId))return fail('IDEMPOTENCY_CONFLICT','Idempotency-Key đã dùng cho đề xuất khác');
    return {data:receipt.result,replayed:true};
  }
  private async guard(session:ClientSession,facilityId:Types.ObjectId) {
    const db=this.db();const g=await db.collection('catalog_write_guards').updateOne({_id:facilityId},
      {$set:{changeToken:randomUUID(),updatedAt:new Date()}},{session});
    if(g.matchedCount!==1)return fail('CATALOG_STORAGE_NOT_READY','Thiếu facility write guard');
  }
  private async validateTransaction(actor:CatalogActor,p:Proposed,session:ClientSession,now:Date) {
    const db=this.db(), F=O(actor.facilityId), V=p.primaryVisitId;
    if(p.status!=='PROPOSED'||p.expiresAt<=now)return fail('VERSION_CONFLICT','Proposal đã hết hạn');
    const existing=await db.collection('journey_executions').findOne({facilityId:F,primaryVisitId:V},{session,projection:{_id:1}});
    if(existing)return fail('JOURNEY_ALREADY_APPLIED','Journey đã được Apply');
    const visit=await db.collection('visits').findOne({_id:V,facilityId:F},{session});
    const request=await db.collection('patient_journey_requests').findOne({facilityId:F,visitId:V},{session});
    if(!visit||!request||!['CLINICALLY_COMPLETED','CLOSED'].includes(String(visit.status))||
      !visit.patientId.equals(p.patientId)||!request.patientId.equals(p.patientId)||request.status!=='REQUESTED'||
      request.serviceDate!==p.serviceDate||visit.serviceDate!==p.serviceDate||!visit.clinicalCompletion)
      return fail('JOURNEY_VISIT_CHANGED','Lượt khám chính hoặc nhu cầu khám đã thay đổi');
    const ev=await this.evidence(actor,V.toHexString(),session);
    if(!ev.planId.equals(p.planId)||ev.eventId!==p.evidenceEventId||ev.clinicalVersion!==p.clinicalVersion||
      !ev.patientId.equals(p.patientId)||!ev.journeyRequestId.equals(request._id)||ev.steps.length!==p.steps.length)
      return fail('JOURNEY_CLINICAL_CHANGED','Bằng chứng S3 đã thay đổi');
    const errors=journeyApplyBlockers(p.steps,now.getTime(),p.serviceDate);
    if(errors.length)return fail('AI_PROPOSAL_STALE',errors.join(','));
    await assertJourneyQueueHistoryDay(db,F,p.serviceDate,now,session);
    for(const step of p.steps){
      const approved=ev.steps.find(x=>x.stepId===step.stepId && x.specialtyId===step.specialtyId &&
        x.serviceCode===step.serviceCode && x.durationMinutes===step.durationMinutes &&
        JSON.stringify(x.dependsOn)===JSON.stringify(step.dependsOn));
      if(!approved||!request.requestedSpecialtyIds.some((x:Types.ObjectId)=>x.toHexString()===step.specialtyId)||
        request.primarySpecialtyId.toHexString()===step.specialtyId)
        return fail('JOURNEY_CLINICAL_CHANGED','Bước khám không còn được phê duyệt');
      const s=await db.collection('appointment_slots').findOne({_id:O(step.slotId),facilityId:F},{session});
      if(!s||s.version!==step.slotVersion||s.scheduleVersion!==step.scheduleVersion||
        hex(s.scheduleId)!==step.scheduleId||hex(s.practitionerId)!==step.doctorId||
        hex(s.roomId)!==step.roomId||hex(s.specialtyId)!==step.specialtyId||s.status!=='OPEN'||
        s.reservedCount!==0||s.capacity!==1||s.mode!=='IN_PERSON'||
        +s.startAt!==Date.parse(step.startAt)||+s.endAt!==Date.parse(step.endAt))
        return fail('AI_SLOT_CHANGED','Slot đã thay đổi sau khi AI đề xuất');
      await assertPatientAppointmentAvailable(db,F,p.patientId,new Date(step.startAt),new Date(step.endAt),now,session);
      // Check active queue before creating a new future commitment; unknown queue end is unsafe.
      const activeQueue=await db.collection('queue_entries').findOne({facilityId:F,serviceDate:p.serviceDate,active:true,
        $or:[{doctorId:O(step.doctorId)},{roomId:O(step.roomId)}]}, {session,projection:{_id:1}});
      if(activeQueue)return fail('ACTIVE_QUEUE_UNCERTAIN','Bác sĩ/phòng còn Queue đang hoạt động; cần tính lại');
      // The existing booking repository checks slot capacity/patient conflicts. Check cross-slot
      // physical occupancy too (different schedules could share a room/doctor).
      const collidingSlot=await db.collection('appointment_slots').findOne({facilityId:F,roomId:O(step.roomId),
        _id:{$ne:O(step.slotId)},startAt:{$lt:new Date(step.endAt)},endAt:{$gt:new Date(step.startAt)},
        reservedCount:{$gt:0}}, {session,projection:{_id:1}});
      if(collidingSlot)return fail('ROOM_BOOKING_CONFLICT','Phòng đã có chỗ đặt trong slot khác');
      const collidingDoctor=await db.collection('appointments').findOne({facilityId:F,practitionerId:O(step.doctorId),
        status:{$in:[...CAPACITY_STATUSES]},startAt:{$lt:new Date(step.endAt)},endAt:{$gt:new Date(step.startAt)}},
      {session,projection:{_id:1}});
      if(collidingDoctor)return fail('DOCTOR_BOOKING_CONFLICT','Bác sĩ đã có lịch trong slot khác');
    }
  }
  async apply(actor:CatalogActor,proposal:JourneyApplyProposal,key:string,patient:BookingPatient,
    doctors:Map<string,PractitionerView>,correlationId:string):Promise<{data:unknown;replayed:boolean}> {
    const db=this.db(),F=O(actor.facilityId),V=O(proposal.primaryVisitId);
    if(patient.patientId!==proposal.patientId)return fail('PATIENT_NOT_ELIGIBLE','Patient ID không khớp');
    try {
      return await this.connection.transaction(async (session):Promise<{data:unknown;replayed:boolean}>=>{
        await this.guard(session,F);
        // Recheck assignment and facility in the same guarded transaction, even for replay.
        await this.assertApplyScope(actor,proposal.primaryVisitId,session);
        const receipt=await db.collection<ApplyReceipt>('journey_ai_apply_requests').findOne({facilityId:F,
          actorAccountId:O(actor.accountId),idempotencyKey:key},{session});
        if(receipt){if(receipt.requestHash!==hash(proposal.primaryVisitId,proposal.id))
          return fail('IDEMPOTENCY_CONFLICT','Idempotency-Key bị dùng lại');
          return {data:receipt.result,replayed:true};}
        const p=await db.collection<Proposed>('journey_ai_proposals').findOne({_id:O(proposal.id),facilityId:F,primaryVisitId:V},{session});
        if(!p)return fail('JOURNEY_PROPOSAL_NOT_FOUND','Không tìm thấy proposal');
        const now=new Date();
        await this.validateTransaction(actor,p,session,now);
        const appointments:Array<{stepId:string;appointmentId:string;slotId:string;status:'CONFIRMED'}>=[];
        const executionSteps:ExecutionStep[]=[];
        for(const step of p.steps){
          const doctor=doctors.get(`${step.doctorId}:${step.specialtyId}`);
          if(!doctor)return fail('S1_DOCTOR_NOT_VERIFIED','Bác sĩ chưa được S1 xác minh');
          const b=await this.bookings.createInSession(actor,{
            patientId:p.patientId.toHexString(),slotId:step.slotId,serviceId:step.serviceId,
            reason:`AI_JOURNEY:${proposal.primaryVisitId}:${step.stepId}`,idempotencyKey:step.bookingKey,
          },patient,doctor,correlationId,session,'AI_JOURNEY');
          appointments.push({stepId:step.stepId,appointmentId:b.booking.appointmentId,slotId:step.slotId,status:'CONFIRMED'});
          executionSteps.push({stepId:step.stepId,appointmentId:b.booking.appointmentId,slotId:step.slotId,doctorId:step.doctorId,
            roomId:step.roomId,specialtyId:step.specialtyId,serviceId:step.serviceId,startAt:step.startAt,
            endAt:step.endAt,dependsOn:[...step.dependsOn]});
        }
        const executionId=new Types.ObjectId();
        const execution:Execution={_id:executionId,facilityId:F,primaryVisitId:V,patientId:p.patientId,
          planId:p.planId,proposalId:p._id,status:'APPLIED',steps:executionSteps,createdAt:now,createdBy:O(actor.accountId)};
        await db.collection<Execution>('journey_executions').insertOne(execution,{session});
        // Close only this Journey Request after ALL bookings exist in the same transaction.
        // A second patient can then enter today's one-pending-Visit pilot without being blocked
        // by this already-applied request. Its immutable original request still remains auditable.
        const requestChange=await db.collection('patient_journey_requests').updateOne(
          {facilityId:F,visitId:V,status:'REQUESTED'},
          {$set:{status:'APPLIED',updatedAt:now},$inc:{version:1}},{session});
        if(requestChange.modifiedCount!==1)return fail('JOURNEY_REQUEST_CHANGED','Journey Request đã được xử lý');
        const changed=await db.collection<Proposed>('journey_ai_proposals').updateOne({_id:p._id,facilityId:F,status:'PROPOSED'},
          {$set:{status:'APPLIED',appliedAt:now}},{session});
        if(changed.modifiedCount!==1)return fail('VERSION_CONFLICT','Proposal thay đổi khi áp dụng');
        const result={status:'APPLIED' as const,executionId:executionId.toHexString(),
          primaryVisitId:proposal.primaryVisitId,appointments};
        await db.collection<ApplyReceipt>('journey_ai_apply_requests').insertOne({_id:new Types.ObjectId(),facilityId:F,
          actorAccountId:O(actor.accountId),idempotencyKey:key,requestHash:hash(proposal.primaryVisitId,proposal.id),result,createdAt:now},{session});
        await db.collection('audit_events').insertOne({_id:new Types.ObjectId(),facilityId:F,actorId:O(actor.accountId),
          actorRoleSnapshot:'STAFF',action:'JOURNEY_AI_APPLIED',targetType:'JOURNEY_EXECUTIONS',targetId:executionId.toHexString(),
          outcome:'SUCCESS',reason:null,correlationId,occurredAt:now,createdAt:now,
          metadata:{primaryVisitId:proposal.primaryVisitId,proposalId:proposal.id,appointmentCount:appointments.length,actorJobType:actor.jobType,source:'AI_JOURNEY',permission:'apt.journey.apply'}},{session});
        return {data:result,replayed:false};
      },{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
    }catch(e:unknown){
      if(e instanceof mongo.MongoServerError&&e.code===11000){
        const replay=await this.replay(actor,key,proposal.primaryVisitId,proposal.id);if(replay)return replay;
        return fail('JOURNEY_ALREADY_APPLIED','Journey/Idempotency bị ghi trùng; tải trạng thái hiện tại');
      }
      throw e;
    }
  }
  async execution(actor:CatalogActor,visitId:string) {
    const db=this.db(),F=O(actor.facilityId);
    const e=await db.collection<Execution>('journey_executions').findOne({facilityId:F,primaryVisitId:O(visitId)});
    if(!e)return {status:'NOT_APPLIED',primaryVisitId:visitId,steps:[]};
    const steps=[];
    for(const s of e.steps){
      const a=await db.collection('appointments').findOne({_id:O(s.appointmentId),facilityId:F},{projection:{status:1,slotId:1}});
      const v=await db.collection('visits').findOne({facilityId:F,appointmentId:O(s.appointmentId)},{projection:{_id:1,status:1,reception:1}});
      const q=v?await db.collection('queue_entries').findOne({facilityId:F,visitId:v._id},
        {sort:{createdAt:-1},projection:{status:1}}):null;
      const appointmentStatus=a?.status??'MISSING';
      const attention:string[]=[];
      if(!a)attention.push('APPOINTMENT_MISSING');
      if(['CANCELLED','NO_SHOW','RESCHEDULED'].includes(appointmentStatus))attention.push(`APPOINTMENT_${appointmentStatus}`);
      if(a&&hex(a.slotId)!==s.slotId)attention.push('SLOT_CHANGED');
      if(v?.status==='CANCELLED')attention.push('VISIT_CANCELLED');
      const checkedInAt=v?.reception?.checkedInAt instanceof Date&&Number.isFinite(v.reception.checkedInAt.getTime())?v.reception.checkedInAt.toISOString():null;
      steps.push({...s,appointmentStatus,visitId:hex(v?._id),visitStatus:v?.status??null,queueStatus:q?.status??null,checkedInAt,attention});
    }
    const completed=steps.length>0&&steps.every(s=>!s.attention.length&&['CLINICALLY_COMPLETED','CLOSED'].includes(s.visitStatus??''));
    return {id:e._id.toHexString(),status:completed?'COMPLETED':'APPLIED',primaryVisitId:visitId,
      planId:e.planId.toHexString(),createdAt:e.createdAt.toISOString(),observedAt:new Date().toISOString(),steps};
  }
}
