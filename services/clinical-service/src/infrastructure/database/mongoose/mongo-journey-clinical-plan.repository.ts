import {hasCancellationFence} from '../../visit-cancellation.js';
import { createHash, randomUUID } from 'node:crypto';
import { parseJourneyClinicalEvent, JOURNEY_EVENT_TYPE } from '@shms/clinical-events/journey';
import { Types, type Connection } from 'mongoose';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import type {
  JourneyClinicalPlanRepository, ApproveJourneyClinicalPlanCommand,
} from '../../../application/ports/journey-clinical-plan.repository.js';
import type { ApprovedJourneyPlan, ApprovedJourneyExamStep } from '../../../domain/clinical-journey-plan.js';

interface StoredJourneyPlan {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  visitId: Types.ObjectId;
  patientId: Types.ObjectId;
  approvedBy: Types.ObjectId;
  requestHash: string;
  idempotencyKey: string;
  visitVersionAtApproval: number;
  clinicalVersion: 1;
  status: 'APPROVED';
  steps: ApprovedJourneyExamStep[];
  approvedAt: Date;
}

export class MongoJourneyClinicalPlanRepository implements JourneyClinicalPlanRepository {
  constructor(private readonly connection: Connection,
              private readonly clock:()=>Date=()=>new Date()) {}
  private collection() {
    const db=this.connection.db;
    if (!db || db.databaseName!=='shms_clinical')
      throw new ClinicalError('CLINICAL_UNAVAILABLE','S3 storage chưa sẵn sàng');
    return db.collection<StoredJourneyPlan>('journey_clinical_plans');
  }
  private filter(c:ClinicalContext) {
    return {facilityId:new Types.ObjectId(c.actor.facilityId),visitId:new Types.ObjectId(c.visit.id)};
  }
  private view(doc:StoredJourneyPlan,c:ClinicalContext):ApprovedJourneyPlan {
    if (doc.patientId.toHexString()!==c.visit.patientId || doc.facilityId.toHexString()!==c.actor.facilityId ||
        doc.visitId.toHexString()!==c.visit.id || doc.status!=='APPROVED' || doc.clinicalVersion!==1 ||
        !Array.isArray(doc.steps))
      throw new ClinicalError('RECORD_DATA_INCONSISTENT','Sai phạm vi bằng chứng hành trình S3');
    return {visitId:c.visit.id,facilityId:c.actor.facilityId,clinicalVersion:doc.clinicalVersion,
      source:'S3',status:'APPROVED',confirmedAt:doc.approvedAt.toISOString(),
      observedAt:this.clock().toISOString(),steps:doc.steps.map(s=>({...s,dependsOn:[...s.dependsOn]}))};
  }
  async find(c:ClinicalContext):Promise<ApprovedJourneyPlan|null> {
    const doc=await this.collection().findOne(this.filter(c));
    return doc ? this.view(doc,c):null;
  }
  async approve(c:ClinicalContext,command:ApproveJourneyClinicalPlanCommand) {
    const filter=this.filter(c), col=this.collection();
    const requestHash=createHash('sha256').update(JSON.stringify([
      'shms:journey-clinical-plan:v1',c.visit.id,command.expectedVisitVersion,command.steps,
    ])).digest('hex');
    const replay=(old:StoredJourneyPlan) => {
      if (old.requestHash!==requestHash || old.idempotencyKey!==command.idempotencyKey)
        throw new ClinicalError('IDEMPOTENCY_CONFLICT','Kế hoạch đã xác nhận; không sửa ngầm');
      return {plan:this.view(old,c),replayed:true};
    };
    const db=this.connection.db;
    if (!db || db.databaseName!=='shms_clinical')
      throw new ClinicalError('CLINICAL_UNAVAILABLE','S3 storage chưa sẵn sàng');
    try {
      return await this.connection.transaction(async session=>{
        if(await hasCancellationFence(db,session,c.actor.facilityId,c.visit.id))throw Error('VISIT_CANCELLED');
        const old=await col.findOne(filter,{session});
        if(old)return replay(old);
        const now=this.clock(),eventId=randomUUID();
        const doc:StoredJourneyPlan={_id:new Types.ObjectId(),...filter,
          patientId:new Types.ObjectId(c.visit.patientId),approvedBy:new Types.ObjectId(c.actor.staffId),
          idempotencyKey:command.idempotencyKey,requestHash,
          visitVersionAtApproval:command.expectedVisitVersion,clinicalVersion:1,
          status:'APPROVED',steps:command.steps.map(s=>({...s,dependsOn:[...s.dependsOn]})),approvedAt:now};
        const payload={facilityId:c.actor.facilityId,visitId:c.visit.id,patientId:c.visit.patientId,
          planId:doc._id.toHexString(),clinicalVersion:1 as const,approvedBy:c.actor.staffId,
          confirmedAt:now.toISOString(),steps:doc.steps};
        const event=parseJourneyClinicalEvent({eventId,eventType:JOURNEY_EVENT_TYPE,
          schemaVersion:'v1',producerService:'clinical-service',aggregateType:'JOURNEY_CLINICAL_PLAN',
          aggregateId:payload.planId,correlationId:`journey:${payload.planId}`,
          occurredAt:payload.confirmedAt,payload});
        await col.insertOne(doc,{session});
        await db.collection('outbox_events').insertOne({
          _id:new Types.ObjectId(),facilityId:filter.facilityId,eventId,
          eventType:JOURNEY_EVENT_TYPE,producerService:'clinical-service',schemaVersion:'v1',
          aggregateType:'JOURNEY_CLINICAL_PLAN',aggregateId:payload.planId,
          correlationId:event.correlationId,occurredAt:now,payload:event.payload,
          status:'PENDING',attempts:0,nextAttemptAt:now,publishedAt:null,lastError:null,
          createdAt:now,updatedAt:now,version:0,
        },{session});
        return {plan:this.view(doc,c),replayed:false};
      },{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000});
    }catch(e:unknown){
      if(e && typeof e==='object' && 'code' in e && e.code===11000){
        const previous=await col.findOne(filter);
        if(previous)return replay(previous);
      }
      throw e;
    }
  }
}
