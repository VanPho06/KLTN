import axios from 'axios';
import { authenticatedGateway as gateway } from '../lib/auth.api';
export type TaskStatus='REQUESTED'|'ACCEPTED'|'IN_PROGRESS'|'RESULT_READY'|'RELEASED'|'CANCELLED';
export type Flag='NORMAL'|'HIGH'|'LOW'|'CRITICAL'|'UNKNOWN';
export interface ResultItem {code:string;name:string;value:string;unit:string;referenceRange:string;flag:Flag}
export interface ResultContent {conclusion:string;notes:string;items:ResultItem[]}
export interface Task {id:string;orderId:string;orderItemId:string;visitId:string;patientId:string;doctorId:string;serviceId:string;serviceSnapshot:{serviceType:'LAB'|'IMAGING';name:string;serviceCode:string};status:TaskStatus;paymentStatus:'PENDING'|'VERIFIED'|'NOT_REQUIRED';requiresPayment:boolean;roomId:string|null;assignedTo:string|null;version:number;priority:string;acceptedAt:string|null;startedAt:string|null;performedAt:string|null;releasedAt:string|null}
export interface ResultVersion {id:string;versionNumber:number;resultType:string;content:ResultContent;attachmentIds:string[];contentHash:string;releasedAt:string|null;amendmentReason:string|null}
export interface TaskDetail {task:Task;result:{id:string;status:string;version:number;criticalFlag:boolean;contentDraft:ResultContent|null;attachmentIds:string[];latestVersionId:string|null;doctorAcknowledgedAt:string|null}|null;versions:ResultVersion[]}
export interface Order {id:string;orderCode:string;visitId:string;patientId:string;doctorId:string;status:string;submittedAt:string;version:number}
export interface ConfigInput {expectedVersion?:number;roomIds:string[];preparationMinutes:number;procedureMinutes:number;turnaroundMinutes:number;roomCapacity:number;requiresPayment:boolean;status:'ACTIVE'|'INACTIVE'}
export interface Config extends ConfigInput {id:string;serviceId:string;serviceCode:string;name:string;serviceType:'LAB'|'IMAGING';version:number}
export interface ShiftInput {roomId:string;staffId:string;role:'DOCTOR'|'TECHNICIAN';startAt:string;endAt:string}
export interface Shift extends ShiftInput {id:string;version:number}
export interface DoctorProgress {taskId:string;orderId:string;orderItemId:string;serviceName:string;serviceCode:string;status:TaskStatus;requiresPayment:boolean;paymentStatus:Task['paymentStatus'];acceptedAt:string|null;startedAt:string|null;releasedAt:string|null;cancellationReason?:string|null;}
export interface DoctorResult {resultId:string;taskId:string;orderId:string;status:string;criticalFlag:boolean;doctorAcknowledgedAt:string|null;versionNumber:number;resultVersion:number;content:ResultContent;releasedAt:string;attachmentIds:string[]}
export interface Attachment {attachmentId:string;filename:string;mime:string;size:number}
const base='/diagnostics';
const id=(s:string)=>encodeURIComponent(s);
async function read<T>(p:string,params?:Record<string,string|number>){return (await gateway.get<{data:T}>(base+p,{params})).data.data;}
async function post<T>(p:string,b:object){return (await gateway.post<{data:T}>(base+p,b)).data.data;}
async function put<T>(p:string,b:object){return (await gateway.put<{data:T}>(base+p,b)).data.data;}
export interface TaskWorkReadiness {taskId:string;taskVersion:number;staffId:string;eligibleRoomIds:string[];canAcceptPreview:boolean;canStartPreview:boolean;acceptBlockers:string[];startBlockers:string[];checkedAt:string;scope:'ADVISORY_ONLY'}
export const diagnosticsApi={
 cancelItem:async(visitId:string,orderId:string,itemId:string,reason?:string)=>(await gateway.post<{data:{cancellationId:string;status:string;settlementStatus:string;requiredRefundAmount?:number;completedRefundAmount?:number;message?:string}}>('/clinical/visits/'+id(visitId)+'/diagnostic-orders/'+id(orderId)+'/items/'+id(itemId)+'/cancel',reason===undefined?{}:{reason})).data.data,
 tasks:(params:Record<string,string|number>={})=>read<Task[]>('/tasks',params),
 task:(taskId:string)=>read<TaskDetail>('/tasks/'+id(taskId)),
 workReadiness:(taskId:string)=>read<TaskWorkReadiness>('/tasks/'+id(taskId)+'/work-readiness'),
 orders:(params:Record<string,string|number>={})=>read<{items:Order[];page:number;limit:number;hasMore:boolean}>('/orders',params),
 order:(orderId:string)=>read<{order:Order;tasks:Task[];snapshot:{items:{itemId:string;serviceId:string;priority:string;clinicalIndication:string}[]}}>('/orders/'+id(orderId)),
 configs:()=>read<Config[]>('/catalog/configs'),shifts:()=>read<Shift[]>('/catalog/shifts'),
 configure:(serviceId:string,b:ConfigInput)=>put<Config>('/catalog/configs/'+id(serviceId),b),
 shift:(b:ShiftInput)=>post<{id:string}>('/catalog/shifts',b),
 accept:(t:Task,roomId:string)=>post<Task>('/tasks/'+id(t.id)+'/accept',{expectedVersion:t.version,roomId}),
 start:(t:Task)=>post<Task>('/tasks/'+id(t.id)+'/start',{expectedVersion:t.version}),
 draft:(t:Task,content:ResultContent,criticalFlag:boolean,attachmentIds:string[],expectedResultVersion?:number|null)=>put<{resultId:string;resultVersion:number;content:ResultContent;criticalFlag:boolean;attachmentIds:string[]}>('/tasks/'+id(t.id)+'/result/draft',{expectedVersion:t.version,...(expectedResultVersion!==undefined?{expectedResultVersion}:{}),content,criticalFlag,attachmentIds}),
 finalize:(t:Task,expectedResultVersion?:number)=>post<Task>('/tasks/'+id(t.id)+'/result/finalize',{expectedVersion:t.version,...(expectedResultVersion!==undefined?{expectedResultVersion}:{})}),
 release:(t:Task)=>post<Task>('/tasks/'+id(t.id)+'/result/release',{expectedVersion:t.version}),
 amend:(t:Task,resultVersion:number,reason:string,content:ResultContent)=>post<{versionNumber:number;resultVersionId:string}>('/tasks/'+id(t.id)+'/result/amend',{expectedVersion:resultVersion,reason,content}),
 doctorProgress:(visitId:string)=>read<DoctorProgress[]>('/visits/'+id(visitId)+'/progress'),
 doctorResults:(visitId:string)=>read<DoctorResult[]>('/visits/'+id(visitId)+'/results'),
 acknowledge:(r:DoctorResult)=>post<{acknowledgedAt:string}>('/results/'+id(r.resultId)+'/acknowledge',{expectedVersion:r.resultVersion}),
 upload:async(taskId:string,file:File)=> (await gateway.post<{data:Attachment}>(base+'/tasks/'+id(taskId)+'/attachments',file,{headers:{'Content-Type':file.type,'X-File-Name':encodeURIComponent(file.name).slice(0,120)}})).data.data,
 download:async(assetId:string)=>{const response=await gateway.get<Blob>(base+'/attachments/'+id(assetId),{responseType:'blob'});const blob=response.data;const ext=({'application/pdf':'.pdf','image/png':'.png','image/jpeg':'.jpg'} as Record<string,string>)[blob.type];if(!ext)throw new Error('Định dạng tệp không hợp lệ');const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='CLS-'+assetId+ext;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);},
};
export function diagnosticError(e:unknown){if(axios.isAxiosError(e)){const d=e.response?.data as {error?:{code?:string;message?:string}}|undefined;return e.response?`${d?.error?.code??e.response.status}: ${d?.error?.message??'Yêu cầu thất bại. Hãy tải lại dữ liệu.'}`:'Không nhận được phản hồi. Kiểm tra dữ liệu mới nhất trước khi thực hiện lại.';}return e instanceof Error?e.message:'Không thể hoàn thành yêu cầu';}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
