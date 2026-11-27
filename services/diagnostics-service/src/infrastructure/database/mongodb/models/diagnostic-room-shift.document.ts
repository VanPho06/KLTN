import type {ObjectId,Document} from 'mongodb';
import type {DiagnosticStaffRole} from '../../../../domain/value-objects/diagnostic-status.vo.js';
export interface DiagnosticRoomShiftDocument extends Document {
  _id:ObjectId;facilityId:ObjectId;roomId:ObjectId;staffId:ObjectId;
  role:DiagnosticStaffRole;startAt:Date;endAt:Date;version:number;
  createdAt:Date;updatedAt:Date;
}
