import {privateApi} from '../../lib/gateway';
export type Page<T>={items:T[];page:number;limit:number;hasMore:boolean};
export type Visit={id:string;visitCode:string;serviceDate:string;serviceName:string;doctorName:string|null;specialtyName:string|null;status:string;checkedInAt:string;clinicallyCompletedAt:string|null;closedAt:string|null;cancelledAt:string|null};
export type Diagnosis={code:string|null;text:string;type:string};
export type RecordSummary={id:string;visitId:string;signedAt:string;versionNumber:number;status:string;diagnoses:Diagnosis[]};
export type RecordDetail=RecordSummary&{patient:{patientCode:string;fullName:string};assessment:string;plan:string;followUp:string};
export type Rx={id:string;visitId:string;prescriptionNo:string;status:string;signedAt:string;demoOnly:boolean;revokedAt:string|null;replaces:string|null};
export type Drug={displayName:string;strength:string;dosageForm:string;dose:string;doseUnit:string;route:string;frequency:string;timesOfDay:string[];durationDays:number;prescribedQuantity:string;unit:string;instruction:string};
export type RxDetail=Rx&{patient:{patientCode:string;fullName:string};diagnoses:Diagnosis[];items:Drug[]};
export type DiagnosticTask={id:string;visitId:string;orderCode:string;serviceName:string;serviceType:string;status:string;paymentStatus:string;createdAt:string|null;releasedAt:string|null};
export type Attachment={id:string;filename:string;mime:string;size:number};
export type ResultItem={code:string;name:string;value:string;unit:string;referenceRange:string;flag:string};
export type DiagnosticDetail=DiagnosticTask&{patient?:{patientCode:string;fullName:string};result:null|{status:string;versionNumber:number;releasedAt:string;conclusion:string;items:ResultItem[];attachments:Attachment[]}};
export type Invoice={id:string;visitId:string;invoiceNo:string;status:string;issuedAt:string;grossTotal:number;discountTotal:number;adjustmentTotal:number;netTotal:number;collectedAmount:number;refundedAmount:number;balanceDue:number;currency:string};
export type InvoiceDetail=Invoice&{items:{description:string;quantity:number;unitPrice:number;amount:number;sourceType:string}[]};
export type Payment={id:string;paymentNo:string;receiptNo:string|null;amount:number;currency:string;method:string;confirmedAt:string;status:string};
export type Refund={id:string;refundNo:string;amount:number;currency:string;status:string;createdAt:string;completedAt:string|null;refundMethod:string|null};
export type Receipt={invoice:Invoice;payment:Payment;patient:{patientCode:string;fullName:string}};
const safe=(id:string)=>{if(!/^[a-f0-9]{24}$/.test(id))throw Error('Mã dữ liệu không hợp lệ.');return id;};
const get=async<T,>(path:string,params?:Record<string,unknown>)=>(await privateApi.get<{data:T}>(path,{params})).data.data;
const page=(p:number,v?:string)=>({page:p,limit:20,...(v?{visitId:safe(v)}:{})});
export const historyApi={
 visits:(p:number)=>get<Page<Visit>>('/access/patient/visits',page(p)),visit:(id:string)=>get<Visit>('/access/patient/visits/'+safe(id)),
 records:(p:number,v?:string)=>get<Page<RecordSummary>>('/clinical/patient/records',page(p,v)),record:(id:string)=>get<RecordDetail>('/clinical/patient/records/'+safe(id)),
 prescriptions:(p:number,v?:string)=>get<Page<Rx>>('/clinical/patient/prescriptions',page(p,v)),prescription:(id:string)=>get<RxDetail>('/clinical/patient/prescriptions/'+safe(id)),
 tasks:(p:number,v?:string)=>get<Page<DiagnosticTask>>('/diagnostics/patient/tasks',page(p,v)),task:(id:string)=>get<DiagnosticDetail>('/diagnostics/patient/tasks/'+safe(id)),
 invoices:(p:number,v?:string)=>get<Page<Invoice>>('/billing/patient/invoices',page(p,v)),invoice:(id:string)=>get<InvoiceDetail>('/billing/patient/invoices/'+safe(id)),
 payments:(id:string,p:number)=>get<Page<Payment>>('/billing/patient/invoices/'+safe(id)+'/payments',page(p)),refunds:(id:string,p:number)=>get<Page<Refund>>('/billing/patient/invoices/'+safe(id)+'/refunds',page(p)),receipt:(id:string)=>get<Receipt>('/billing/patient/receipts/'+safe(id)),
 async attachment(taskId:string,a:Attachment){const response=await privateApi.get<Blob>('/diagnostics/patient/tasks/'+safe(taskId)+'/attachments/'+safe(a.id),{responseType:'blob'});if(!['application/pdf','image/jpeg','image/png'].includes(response.data.type)||response.data.size!==a.size||response.data.size>8*1024*1024)throw Error('Tệp trả về không hợp lệ. Tải lại kết quả.');return response.data;}
};
