import type {Task,ResultContent,ConfigInput,ShiftInput} from './diagnostics-api';
export const validId=(v:string)=>/^[a-f0-9]{24}$/i.test(v);
const control=/[\u0000-\u001f\u007f]/;
export const textOK=(v:string,max:number,required=true)=>v.length<=max&&!control.test(v)&&(!required||!!v.trim());
export const integerOK=(v:number,min:number,max:number)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
export const configOK=(v:ConfigInput)=>v.roomIds.length>0&&v.roomIds.length<=30&&v.roomIds.every(validId)&&new Set(v.roomIds).size===v.roomIds.length&&integerOK(v.preparationMinutes,0,240)&&integerOK(v.procedureMinutes,1,1440)&&integerOK(v.turnaroundMinutes,0,10080)&&integerOK(v.roomCapacity,1,30);
export function shiftOK(v:ShiftInput){const duration=Date.parse(v.endAt)-Date.parse(v.startAt);return validId(v.roomId)&&validId(v.staffId)&&duration>0&&duration<=31*86400000;}
export const contentOK=(v:ResultContent)=>textOK(v.conclusion,10000)&&textOK(v.notes,10000,false)&&v.items.length<=500&&v.items.every(i=>textOK(i.code,80)&&textOK(i.name,200)&&textOK(i.value,300)&&textOK(i.unit,50,false)&&textOK(i.referenceRange,100,false)&&['NORMAL','HIGH','LOW','CRITICAL','UNKNOWN'].includes(i.flag));
export const assigned=(t:Task,staffId:string|null)=>!!staffId&&t.assignedTo===staffId;
export const canStart=(t:Task,staffId:string|null)=>t.status==='ACCEPTED'&&assigned(t,staffId)&&(!t.requiresPayment||t.paymentStatus==='VERIFIED');
export const canDraft=(t:Task,staffId:string|null)=>t.status==='IN_PROGRESS'&&assigned(t,staffId);
export const validFile=(f:{type:string;size:number;name:string})=>['application/pdf','image/png','image/jpeg'].includes(f.type)&&f.size>0&&f.size<=8*1024*1024&&textOK(f.name,120);
export const emptyContent=():ResultContent=>({conclusion:'',notes:'',items:[]});
export function localIso(value:string){const d=new Date(value);return Number.isFinite(d.getTime())?d.toISOString():'';}
