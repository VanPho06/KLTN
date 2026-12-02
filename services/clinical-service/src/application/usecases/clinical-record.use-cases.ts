import type { ClinicalContextPort } from '../ports/clinical-context.port.js';
import type { ClinicalRecordRepository } from '../ports/clinical-record.repository.js';
import { ClinicalError } from '../errors/clinical.error.js';
import { parseSaveDraft,parseDraftHistory } from '../validation/clinical-draft-input.js';
import { id,object,openInput } from '../validation/clinical-input.js';
import type { ClinicalRoomWorkflow } from '../ports/clinical-room-workflow.port.js';
import { canOpenDraft } from '../../domain/clinical-record.js';
export class ClinicalRecordUseCases {
  constructor(private readonly contexts:ClinicalContextPort,private readonly records:ClinicalRecordRepository,private readonly roomWorkflow?:ClinicalRoomWorkflow) {}
  private workflow(){if(!this.roomWorkflow)throw new ClinicalError('CLINICAL_UNAVAILABLE','Chưa cấu hình tạm dừng khám');return this.roomWorkflow;}
  async roomWorkflowStatus(token:string,visitId:unknown,query:unknown){object(query,[]);return this.workflow().status(token,id(visitId));}
  async roomWorkflowAction(token:string,visitId:unknown,action:'PAUSE'|'RESUME',body:unknown,query:unknown,key:unknown,correlationId:string){object(query,[]);return this.workflow().execute(token,id(visitId),action,body,key,correlationId);}
  async saveDraft(token:string,visitId:unknown,body:unknown,query:unknown,key:unknown,correlationId:string) {
    object(query,[]);const command=parseSaveDraft(body,key);
    const context=await this.contexts.resolve(token,id(visitId),'SAVE_DRAFT');
    if(!['IN_EXAMINATION','WAITING_RESULTS'].includes(context.visit.status))throw new ClinicalError('INVALID_VISIT_STATE','Chỉ lưu nháp khi đang khám hoặc chờ kết quả');
    // Repository checks a committed receipt before comparing versions, so a lost response can be replayed.
    return this.records.saveDraft(context,command,correlationId);
  }
  async draftHistory(token:string,visitId:unknown,query:unknown) {
    const parsed=parseDraftHistory(query);
    const context=await this.contexts.resolve(token,id(visitId),'READ');
    return {...await this.records.draftHistory(context,parsed),page:parsed.page,limit:parsed.limit};
  }
  async context(token:string,visitId:unknown,query:unknown) {
    object(query,[]);
    const context=await this.contexts.resolve(token,id(visitId),'READ');
    const visit = context.visit
    return {visit};
  }
  async open(token:string,visitId:unknown,body:unknown,query:unknown,correlationId:string) {
    object(query,[]);const expectedVisitVersion=openInput(body);
    const context=await this.contexts.resolve(token,id(visitId),'OPEN');
    if(!canOpenDraft(context.visit.status))throw new ClinicalError('INVALID_VISIT_STATE','Lượt khám phải IN_EXAMINATION');
    if(context.visit.version!==expectedVisitVersion)throw new ClinicalError('VERSION_CONFLICT','Lượt khám đã thay đổi; tải lại context trước khi mở phiếu');
    const result=await this.records.open(context,correlationId);
    return {...result,visit:context.visit};
  }
  async read(token:string,visitId:unknown,query:unknown) {
    object(query,[]);
    // Authorize against the current assignment every time; never trust an old record as authority.
    const context=await this.contexts.resolve(token,id(visitId),'READ');
    const record=await this.records.find(context);
    if(!record)throw new ClinicalError('RECORD_NOT_FOUND','Lượt khám chưa có phiếu; dùng chức năng mở phiếu');
    return {record,visit:context.visit};
  }
}
// SHMS Clinical Pause Resume patch: v1
