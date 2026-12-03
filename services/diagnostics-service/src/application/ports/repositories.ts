import type {DiagnosticOrderIssuedData} from '../dto/diagnostic-order-issued.dto.js';
import type {Actor} from '../dto/actor.dto.js';
import type {ConfigurationInput, ConfigurationView, ShiftInput} from '../dto/configuration.dto.js';
import type {DraftResultInput} from '../dto/result.dto.js';
import type {ResultContent} from '../../domain/value-objects/result-content.vo.js';
import type {ServiceReference} from '../dto/directory.dto.js';
import type {TaskView} from '../dto/task.dto.js';
export interface ConfigurationRepository {
  listConfigs(actor:Actor):Promise<ConfigurationView[]>;
  saveConfig(actor:Actor,service:ServiceReference,input:ConfigurationInput):Promise<ConfigurationView>;
  listShifts(actor:Actor):Promise<unknown>;
  addShift(actor:Actor,input:ShiftInput):Promise<unknown>;
  isOnShift(actor:Actor,roomId:string,at:Date):Promise<boolean>;
  configFor(actor:Actor,serviceId:string):Promise<ConfigurationView|null>;
}
export interface DiagnosticOrderRepository {
  receiveOrder(event:DiagnosticOrderIssuedData):Promise<void>;
  listOrders(actor:Actor,filter:Record<string,unknown>):Promise<unknown>;
  orderDetail(actor:Actor,id:string):Promise<unknown>;
}
export interface DiagnosticTaskRepository {
  listTasks(actor:Actor,query:Record<string,unknown>):Promise<TaskView[]>;
  taskDetail(actor:Actor,id:string):Promise<unknown>;
  getTask(actor:Actor,id:string):Promise<TaskView>;
  accept(actor:Actor,id:string,expectedVersion:number,roomId:string):Promise<TaskView>;
  start(actor:Actor,id:string,expectedVersion:number):Promise<TaskView>;
}
export interface DiagnosticResultRepository {
  saveDraft(actor:Actor,id:string,input:DraftResultInput):Promise<unknown>;
  finalize(actor:Actor,id:string,expectedVersion:number,expectedResultVersion?:number):Promise<TaskView>;
  release(actor:Actor,id:string,expectedVersion:number):Promise<TaskView>;
  amend(actor:Actor,id:string,expectedVersion:number,reason:string,content:ResultContent):Promise<unknown>;
  doctorRead(actor:Actor,visitId:string):Promise<unknown>;
  doctorProgress?(actor:Actor,visitId:string):Promise<unknown>;
  acknowledge(actor:Actor,id:string,expectedVersion:number):Promise<unknown>;
}
export interface BillingRepository { confirmPayment(input:{facilityId:string;orderId:string;orderItemId:string;paymentId:string;confirmedAt:string}):Promise<unknown>; }
export interface AiEvidenceRepository { read(actor:Actor,date:string):Promise<unknown>; }
export interface AttachmentRepository {
  upload(actor:Actor,taskId:string,bytes:Buffer,mime:string,fileName:string):Promise<unknown>;
  download(actor:Actor,id:string):Promise<{file:{mime:string;filename:string};stream:NodeJS.ReadableStream}>;
  downloadForTask?(actor:Actor,taskId:string,id:string,versionId?:string):Promise<{file:{mime:string;filename:string};stream:NodeJS.ReadableStream}>;
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
