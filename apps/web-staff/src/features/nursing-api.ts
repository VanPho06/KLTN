import axios from 'axios';
import { authenticatedGateway } from '../lib/auth.api';
export type VitalKey = 'heartRate' | 'systolic' | 'diastolic' | 'temperature' | 'spo2' | 'respiratoryRate' | 'height' | 'weight';
export const VITALS: {key:VitalKey;label:string;unit:string;min:number;max:number}[] = [
  {key:'heartRate',label:'Nhịp tim',unit:'lần/phút',min:20,max:250},
  {key:'systolic',label:'Huyết áp tâm thu',unit:'mmHg',min:40,max:300},
  {key:'diastolic',label:'Huyết áp tâm trương',unit:'mmHg',min:20,max:200},
  {key:'temperature',label:'Nhiệt độ',unit:'°C',min:30,max:45},
  {key:'spo2',label:'SpO₂',unit:'%',min:40,max:100},
  {key:'respiratoryRate',label:'Nhịp thở',unit:'lần/phút',min:4,max:70},
  {key:'height',label:'Chiều cao',unit:'cm',min:30,max:250},
  {key:'weight',label:'Cân nặng',unit:'kg',min:1,max:400},
];
export interface NursingContent {
  chiefComplaint:string;
  medicalHistory:string;
  notes:string;
  warningNotes:string;
  vitals: Record<VitalKey, number|null>;
  measuredAt:string|null;
}
export const emptyNursingContent = ():NursingContent => ({
  chiefComplaint:'', medicalHistory:'', notes:'', warningNotes:'',
  vitals:{heartRate:null,systolic:null,diastolic:null,temperature:null,spo2:null,respiratoryRate:null,height:null,weight:null},
  measuredAt:null,
});
export interface NursingIntake {
  id:string;visitId:string;version:number;status:'IN_PROGRESS'|'COMPLETED';content:NursingContent;
  recordedBy:string;completedAt:string|null;updatedAt:string;createdAt:string;
}
export interface NursingVisit {
  id:string;visitCode:string;status:string;patientSnapshot:{fullName:string;patientCode:string};serviceDate:string;
}
const url=(id:string)=>`/clinical/visits/${encodeURIComponent(id)}/nursing-intake`;
const pendingKeys=new Map<string,string>();
export const clearNursingRetryKeys=()=>pendingKeys.clear();
export const nursingApi = {
  async read(visitId:string) {
    const r=await authenticatedGateway.get<{data:{visit:NursingVisit;intake:NursingIntake|null}}>(url(visitId));
    return r.data.data;
  },
  async review(visitId:string) {
    const r=await authenticatedGateway.get<{data:{intake:NursingIntake|null}}>(url(visitId)+'/doctor');
    return r.data.data.intake;
  },
  async save(visitId:string, expectedVersion:number, status:NursingIntake['status'],content:NursingContent,key:string) {
    const fingerprint=JSON.stringify([visitId,expectedVersion,status,content]);
    const stableKey=pendingKeys.get(fingerprint)??key;
    pendingKeys.set(fingerprint,stableKey);
    try {
      const r=await authenticatedGateway.put<{data:NursingIntake;replayed:boolean}>(url(visitId), {expectedVersion,status,content}, {headers:{'Idempotency-Key':stableKey}});
      pendingKeys.delete(fingerprint);
      return r.data.data;
    } catch(error) {
      // Preserve on uncertain network failure. For explicit 4xx, re-evaluate the version.
      if (typeof error==='object' && error!==null && 'response' in error) pendingKeys.delete(fingerprint);
      throw error;
    }
  },
};

export function nursingError(error:unknown):string {
  if(axios.isAxiosError(error)){
    const d=error.response?.data as {error?:{message?:string;code?:string}}|undefined;
    if(error.response?.status===403)return 'Tài khoản chưa có quyền điều dưỡng phù hợp (cln.nursing.read/write) hoặc không phải NURSE active.';
    if(error.response?.status===404)return 'Không tìm thấy lượt khám tại cơ sở được phép.';
    if(d?.error?.code==='VERSION_CONFLICT')return 'Phiếu đã được cập nhật ở nơi khác. Vui lòng tải lại trước khi lưu.';
    return d?.error?.message??'Không gọi được API tiếp nhận điều dưỡng.';
  }
  return error instanceof Error?error.message:'Có lỗi xảy ra';
}
