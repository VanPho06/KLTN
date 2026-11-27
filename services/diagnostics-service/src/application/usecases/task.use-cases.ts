import type {Actor} from '../dto/actor.dto.js';
import {identifier,integer,object,keys} from '../../domain/policies.js';
import {DiagnosticTask} from '../../domain/entities/diagnostic-task.entity.js';
import {DiagnosticConfiguration} from '../../domain/entities/diagnostic-configuration.entity.js';
import {fail} from '../../domain/errors.js';
import type {ConfigurationRepository,DiagnosticTaskRepository} from '../ports/repositories.js';
export class DiagnosticTaskUseCases{
  constructor(private readonly repo:DiagnosticTaskRepository,private readonly configs:ConfigurationRepository){}
  list(actor:Actor,q:Record<string,unknown>){return this.repo.listTasks(actor,q);}
  detail(actor:Actor,id:unknown){return this.repo.taskDetail(actor,identifier(id,'taskId'));}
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
