import type { CatalogAuthorizationPort } from '../ports/catalog-authorization.port.js';
import type { QueueRepository } from '../ports/queue.repository.js';
import type { QueueAction } from '../../domain/queue/queue-entry.js';
import { QUEUE_PERMISSIONS } from '../../domain/queue/queue-entry.js';
import { parseQueueCommand, parseQueueQuery } from '../validation/queue-input.js';
import { mutationId } from '../validation/catalog-mutation.js';
import { strictObject } from '../validation/doctor-schedule-input.js';
import { CatalogError } from '../errors/catalog.error.js';
import { ownDoctorId, assertAssignedDoctor } from './front-desk-scope.js';
export class QueueUseCases {
  constructor(private readonly authorization:CatalogAuthorizationPort,private readonly repository:QueueRepository){}
  async mutate(token:string,action:QueueAction,id:unknown,body:unknown,key:unknown,correlationId:string){
    const actor=await this.authorization.authorize(token,QUEUE_PERMISSIONS[action]);
    ownDoctorId(actor);
    if((action==='PAUSE_FOR_RESULTS'||action==='RESUME_AFTER_RESULTS')&&actor.jobType!=='DOCTOR')throw new CatalogError('FORBIDDEN','Chỉ bác sĩ được phân công');
    return this.repository.execute(actor,parseQueueCommand(action,id,body,key),correlationId);
  }
  async authorizeClinicalWorkflow(token:string,action:'PAUSE_FOR_RESULTS'|'RESUME_AFTER_RESULTS'){
    const actor=await this.authorization.authorize(token,QUEUE_PERMISSIONS[action]);
    if(actor.jobType!=='DOCTOR')throw new CatalogError('FORBIDDEN','Chỉ bác sĩ được phân công');
    return {staffId:actor.staffId,facilityId:actor.facilityId,accountId:actor.accountId};
  }
  async overview(token:string,query:unknown){
    const actor=await this.authorization.authorize(token,'que.entry.read');
    const body=strictObject(query,['serviceDate']);
    const day=parseQueueQuery(body,true).serviceDate!;
    const doctorId=ownDoctorId(actor);
    return {scope:doctorId?'OWN' as const:'FACILITY' as const,staffId:actor.staffId,serviceDate:day,rooms:await this.repository.overview(actor.facilityId,day,doctorId)};
  }
  async detail(token:string,id:unknown,query:unknown){
    const actor=await this.authorization.authorize(token,'que.entry.read');strictObject(query,[]);
    const e=await this.repository.detail(actor.facilityId,mutationId(id));
    if(!e)throw new CatalogError('QUEUE_ENTRY_NOT_FOUND','Không tìm thấy phiếu trong cơ sở');
    assertAssignedDoctor(actor,e.doctorId); return e;
  }
  async list(token:string,kind:'room'|'visit'|'events',id:unknown,query:unknown){
    const actor=await this.authorization.authorize(token,'que.entry.read'),target=mutationId(id),q=parseQueueQuery(query,kind==='room');
    const doctorId=ownDoctorId(actor); if(doctorId)q.doctorId=doctorId;
    if(kind==='events' && q.doctorId) {
      const e=await this.repository.detail(actor.facilityId,target);
      if(!e)throw new CatalogError('QUEUE_ENTRY_NOT_FOUND','Không tìm thấy phiếu');
      assertAssignedDoctor(actor,e.doctorId);
    }
    const r=kind==='room'?await this.repository.listRoom(actor.facilityId,target,q):kind==='visit'?await this.repository.listVisit(actor.facilityId,target,q):await this.repository.events(actor.facilityId,target,q);
    return {...r,page:q.page,limit:q.limit};
  }
}
// SHMS Clinical Pause Resume patch: v1
