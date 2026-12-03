import type {ObjectId,Document} from 'mongodb';
import type {DiagnosticOrderIssuedData} from '../../../../application/dto/diagnostic-order-issued.dto.js';
export interface DiagnosticOrderDocument extends Document {
  _id:ObjectId;facilityId:ObjectId;orderCode:string;visitId:ObjectId;
  patientId:ObjectId;doctorId:ObjectId;requestedBy:ObjectId;
  items:DiagnosticOrderIssuedData['payload']['items'];
  clinicalRecordId:ObjectId;status:'SUBMITTED'|'PARTIALLY_COMPLETED'|'COMPLETED'|'CANCELLED';
  snapshot:DiagnosticOrderIssuedData['payload'];contentHash:string;
  version:number;submittedAt:Date;createdAt:Date;updatedAt:Date;
}
