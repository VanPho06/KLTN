import {privateApi,publicApi} from '../../lib/gateway';
export type Facility={id:string;name:string;address?:{line?:string;ward?:string;district?:string;province?:string}|null;phone?:string|null;timeZone:string};
export type Specialty={id:string;name:string;description?:string|null};
export type Service={id:string;name:string;specialtyId:string;durationMinutes:number;serviceType:string};
export type Doctor={id:string;fullName:string;specialtyIds:string[]};
export type Slot={id:string;startAt:string;endAt:string;practitionerId:string;serviceId:string;facilityId:string};
export type Quote={serviceId:string;facilityId:string;status:string;price:number|null;currency:'VND';at:string};
export type Appointment={id:string;appointmentCode:string;patientId:string;serviceId:string;practitionerId:string;specialtyId:string;slotId:string;startAt:string;endAt:string;timeZone:string;status:string;version:number;reason:string|null;serviceSnapshot:{name:string;serviceCode:string};allowedActions?:{canCancel:boolean;canReschedule:boolean}};
export type Page<T>={items:T[];page:number;limit:number;hasMore:boolean};
const base='/access/patient';
export async function catalog<T>(path:string,params:Record<string,string|number>={}){const r=await publicApi.get<{data:Page<T>}>(base+path,{params:{page:1,limit:50,...params}});return r.data.data;}
export async function allCatalog<T>(path:string,params:Record<string,string|number>={}){const rows:T[]=[];for(let page=1;page<=20;page++){const p=await catalog<T>(path,{...params,page});rows.push(...p.items);if(!p.hasMore)return rows;}throw Error('Danh mục vượt giới hạn hiển thị. Hãy thu hẹp tìm kiếm.');}
export const quote=async(facilityId:string,serviceId:string)=>(await publicApi.get<{data:Quote}>(base+'/prices',{params:{facilityId,serviceId}})).data.data;
export const appointmentList=async(fromDate:string,toDate:string,page:number,status:string)=>(await privateApi.get<{data:Page<Appointment>}>(base+'/appointments',{params:{fromDate,toDate,page,limit:20,...(status?{status}:{})}})).data.data;
export const appointmentDetail=async(id:string)=>(await privateApi.get<{data:Appointment}>(base+'/appointments/'+encodeURIComponent(id))).data.data;
export const createAppointment=async(body:{slotId:string;serviceId:string;reason:string|null},key:string)=>(await privateApi.post<{data:{appointmentId:string;appointmentCode?:string;id?:string}}>(base+'/appointments',body,{headers:{'Idempotency-Key':key}})).data.data;
export const cancelAppointment=async(id:string,expectedVersion:number,reason:string)=>privateApi.post(base+'/appointments/'+encodeURIComponent(id)+'/cancel',{expectedVersion,reason});
export const rescheduleAppointment=async(id:string,body:{expectedVersion:number;newSlotId:string;reason:string},key:string)=>privateApi.post(base+'/appointments/'+encodeURIComponent(id)+'/reschedule',body,{headers:{'Idempotency-Key':key}});
export const today=(zone='Asia/Ho_Chi_Minh')=>new Intl.DateTimeFormat('sv-SE',{timeZone:zone}).format(new Date());
export const plusDays=(d:string,n:number)=>new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
export const localTime=(d:string,zone='Asia/Ho_Chi_Minh')=>new Intl.DateTimeFormat('vi-VN',{timeZone:zone,dateStyle:'short',timeStyle:'short'}).format(new Date(d));
export const statusLabel=(s:string)=>({CONFIRMED:'Đã xác nhận',CHECKED_IN:'Đã tiếp nhận',CANCELLED:'Đã hủy',RESCHEDULED:'Đã đổi lịch',NO_SHOW:'Vắng mặt'} as Record<string,string>)[s]??s;
