import type {Actor} from '../dto/actor.dto.js';
import {identifier,integer,object,keys} from '../../domain/policies.js';
import {DiagnosticTask} from '../../domain/entities/diagnostic-task.entity.js';
import {DiagnosticConfiguration} from '../../domain/entities/diagnostic-configuration.entity.js';
import {fail} from '../../domain/errors.js';
import {taskWorkReadiness} from '../../domain/diagnostic-work-readiness.policy.js';
import type {ConfigurationRepository,DiagnosticTaskRepository} from '../ports/repositories.js';
export class DiagnosticTaskUseCases{
  constructor(private readonly repo:DiagnosticTaskRepository,private readonly configs:ConfigurationRepository){}
  list(actor:Actor,q:Record<string,unknown>){return this.repo.listTasks(actor,q);}
  detail(actor:Actor,id:unknown){return this.repo.taskDetail(actor,identifier(id,'taskId'));}
  async workReadiness(actor:Actor,id:unknown,query:unknown){
    const b=object(query);keys(b,[]);
    const task=await this.repo.getTask(actor,identifier(id,'taskId'));
    const cfg=await this.configs.configFor(actor,task.serviceId),at=new Date();
    const activeConfig=cfg?.status==='ACTIVE';const eligibleRoomIds:string[]=[];
    if(activeConfig&&cfg){
      DiagnosticConfiguration.restore(cfg);
      if(cfg.roomIds.length>100)fail('INVALID_CONFIGURATION','Danh sách phòng vượt giới hạn',409);
      for(const roomId of new Set(cfg.roomIds))if(await this.configs.isOnShift(actor,roomId,at))eligibleRoomIds.push(roomId);
    }
    const result=taskWorkReadiness({status:task.status,assignedTo:task.assignedTo,staffId:actor.staffId,roomId:task.roomId,requiresPayment:task.requiresPayment,paymentStatus:task.paymentStatus,activeConfig,eligibleRoomIds,onAssignedShift:task.roomId!==null&&eligibleRoomIds.includes(task.roomId)});
    return {...result,taskId:task.id,taskVersion:task.version,staffId:actor.staffId,eligibleRoomIds,checkedAt:at.toISOString(),scope:'ADVISORY_ONLY' as const};
  }
  async visitReadiness(actor:Actor,id:unknown,query:unknown){
    const b=object(query);keys(b,[]);const visitId=identifier(id,'visitId');
    const tasks=await this.repo.listTasks(actor,{visitId});
    if(tasks.some(t=>t.visitId!==visitId))fail('INVALID_CONFIGURATION','Tác vụ không khớp lượt khám',409);
    const pending=tasks.filter(t=>!['RELEASED','CANCELLED'].includes(t.status)).length;
    const unpaid=tasks.filter(t=>t.status!=='CANCELLED'&&t.requiresPayment&&t.paymentStatus!=='VERIFIED').length;
    return {visitId,taskCount:tasks.length,pending,unpaid,released:tasks.filter(t=>t.status==='RELEASED').length,cancelled:tasks.filter(t=>t.status==='CANCELLED').length,truncated:tasks.length>=500,scope:'S4_LOCAL_ONLY',sourceEnumeration:'NOT_ATTESTED',checkedAt:new Date().toISOString()};
  }
  async accept(actor:Actor,id:unknown,raw:unknown){
    const b=object(raw);keys(b,['expectedVersion','roomId']);
    const taskId=identifier(id,'taskId'),roomId=identifier(b.roomId,'roomId'),expected=integer(b.expectedVersion,'expectedVersion');
    const task=await this.repo.getTask(actor,taskId);DiagnosticTask.restore(task).assertTransition(expected,'REQUESTED');
    const cfg=await this.configs.configFor(actor,task.serviceId);
    if(!cfg)fail('ROOM_NOT_CONFIGURED','Phòng chưa được cấu hình cho dịch vụ',409);
    DiagnosticConfiguration.restore(cfg).assertCanUseRoom(roomId);
    if(!await this.configs.isOnShift(actor,roomId,new Date())) fail('NOT_ON_ROOM_SHIFT','Nhân viên không trực phòng này',403);
    return this.repo.accept(actor,taskId,expected,roomId);
  }
  async start(actor:Actor,id:unknown,raw:unknown){
    const b=object(raw);keys(b,['expectedVersion']);
    const taskId=identifier(id,'taskId'),expected=integer(b.expectedVersion,'expectedVersion');
    const task=await this.repo.getTask(actor,taskId);const entity=DiagnosticTask.restore(task);entity.assertTransition(expected,'ACCEPTED',actor.staffId);entity.assertPaymentVerified();
    if(!task.roomId||!await this.configs.isOnShift(actor,task.roomId,new Date()))fail('NOT_ON_ROOM_SHIFT','Không còn ca trực hợp lệ',403);
    return this.repo.start(actor,taskId,expected);
  }
}
