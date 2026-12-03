import type {Actor} from '../dto/actor.dto.js';
import {identifier,integer,object,keys,text} from '../../domain/policies.js';
import {reportContent,draftResultInput} from '../validation/result.input.js';
import { DiagnosticTask } from '../../domain/entities/diagnostic-task.entity.js';
import {fail} from '../../domain/errors.js';
import type {DiagnosticResultRepository,DiagnosticTaskRepository} from '../ports/repositories.js';
export class DiagnosticResultUseCases{
  constructor(private readonly repo:DiagnosticResultRepository,private readonly tasks:DiagnosticTaskRepository){}
  async draft(actor:Actor,id:unknown,raw:unknown){
    const taskId=identifier(id,'taskId'),input=draftResultInput(raw),task=await this.tasks.getTask(actor,taskId);
    DiagnosticTask.restore(task).assertTransition(input.expectedVersion,'IN_PROGRESS',actor.staffId);
    return this.repo.saveDraft(actor,taskId,input);
  }
  async finalize(actor:Actor,id:unknown,raw:unknown){
    const b=object(raw);keys(b,['expectedVersion','expectedResultVersion']);const taskId=identifier(id,'taskId'),version=integer(b.expectedVersion,'expectedVersion');
    DiagnosticTask.restore(await this.tasks.getTask(actor,taskId)).assertTransition(version,'IN_PROGRESS',actor.staffId);
    return b.expectedResultVersion===undefined?this.repo.finalize(actor,taskId,version):this.repo.finalize(actor,taskId,version,integer(b.expectedResultVersion,'expectedResultVersion'));
  }
  async release(actor:Actor,id:unknown,raw:unknown){
    const b=object(raw);keys(b,['expectedVersion']);const taskId=identifier(id,'taskId'),version=integer(b.expectedVersion,'expectedVersion');
    DiagnosticTask.restore(await this.tasks.getTask(actor,taskId)).assertTransition(version,'RESULT_READY');
    return this.repo.release(actor,taskId,version);
  }
  async amend(actor:Actor,id:unknown,raw:unknown){
    const b=object(raw);keys(b,['expectedVersion','reason','content']);const taskId=identifier(id,'taskId');
    const version=integer(b.expectedVersion,'expectedVersion');const reason=text(b.reason,'reason',500),content=reportContent(b.content);
    DiagnosticTask.restore(await this.tasks.getTask(actor,taskId)).assertReleased();
    return this.repo.amend(actor,taskId,version,reason,content);
  }
  async doctorProgress(actor:Actor,visitId:unknown,query:unknown){const q=object(query);keys(q,[]);if(!this.repo.doctorProgress)throw Error('Progress not available');return this.repo.doctorProgress(actor,identifier(visitId,'visitId'));}
  doctorRead(actor:Actor,visitId:unknown){return this.repo.doctorRead(actor,identifier(visitId,'visitId'));}
  acknowledge(actor:Actor,id:unknown,raw:unknown){const b=object(raw);keys(b,['expectedVersion']);return this.repo.acknowledge(actor,identifier(id,'resultId'),integer(b.expectedVersion,'expectedVersion'));}
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
