import type {DiagnosticType} from '../../domain/value-objects/diagnostic-status.vo.js';
/** A verified, transport-neutral integration command. HMAC decoding happens in Infrastructure. */
export interface DiagnosticOrderIssuedData {
  eventId:string;
  payload:{
    facilityId:string;orderId:string;orderNo:string;visitId:string;patientId:string;
    doctorId:string;clinicalRecordId:string;issuedAt:string;contentHash:string;
    items:Array<{itemId:string;serviceId:string;priority:'ROUTINE'|'URGENT';clinicalIndication:string;
      serviceSnapshot:{serviceCode:string;name:string;serviceType:DiagnosticType;version:number;source:'S2'}}>
  };
}
