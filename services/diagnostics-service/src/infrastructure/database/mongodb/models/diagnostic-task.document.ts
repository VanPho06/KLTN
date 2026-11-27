import type {ObjectId,Document} from 'mongodb';
import type {DiagnosticTaskSnapshot} from '../../../../domain/entities/diagnostic-task.entity.js';
export interface DiagnosticTaskDocument extends Document {
  _id:ObjectId;facilityId:ObjectId;orderId:ObjectId;orderItemId:string;
  visitId:ObjectId;patientId:ObjectId;doctorId:ObjectId;serviceId:ObjectId;
  serviceSnapshot:DiagnosticTaskSnapshot['serviceSnapshot'] & {version?:number;source?:'S2'};
  priority:DiagnosticTaskSnapshot['priority'];clinicalIndication:string;
  roomId:ObjectId|null;assignedTo:ObjectId|null;
  status:DiagnosticTaskSnapshot['status'];paymentStatus:DiagnosticTaskSnapshot['paymentStatus'];
  requiresPayment:boolean;configurationVersion:number|null;
  preparationMinutes:number|null;procedureMinutes:number|null;turnaroundMinutes:number|null;
  acceptedAt:Date|null;startedAt:Date|null;performedAt:Date|null;releasedAt:Date|null;
  version:number;createdAt:Date;updatedAt:Date;
}
