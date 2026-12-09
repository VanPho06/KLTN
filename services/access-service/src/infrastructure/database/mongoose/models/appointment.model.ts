import { Schema, model, type Types } from 'mongoose';
import { catalogSchemaOptions, versionField } from './catalog-schema-options.js';
import { APPOINTMENT_STATUSES, CAPACITY_STATUSES, type AppointmentStatus } from '../../../../domain/scheduling/appointment.js';
export interface AppointmentRecord {
  facilityId: Types.ObjectId; appointmentCode: string;
  patientId: Types.ObjectId; slotId: Types.ObjectId; practitionerId: Types.ObjectId; specialtyId: Types.ObjectId; serviceId: Types.ObjectId;
  startAt: Date; endAt: Date; mode: 'IN_PERSON' | 'ONLINE'; timeZone: string;
  status: AppointmentStatus; source: 'RECEPTIONIST' | 'PATIENT' | 'AI_JOURNEY'; reason: string | null;
  patientSnapshot: { patientCode: string; fullName: string; version: number };
  serviceSnapshot: { serviceCode: string; name: string; durationMinutes: number; version: number };
  createdBy: Types.ObjectId; cancelledBy: Types.ObjectId | null;
  cancelledAt: Date | null; cancelReason: string | null; checkedInAt: Date | null; rescheduledFromId: Types.ObjectId | null;
  rescheduledToId: Types.ObjectId | null; rescheduledAt: Date | null;
  rescheduleReason: string | null; rescheduledBy: Types.ObjectId | null;
  noShowAt?: Date | null; noShowBy?: Types.ObjectId | null; noShowReason?: string | null;
  version: number; createdAt: Date; updatedAt: Date;
}
const patientSnapshot = new Schema({
  patientCode: { type: String, required: true, maxlength: 100 },
  fullName: { type: String, required: true, maxlength: 200 }, version: versionField(),
}, { _id: false, strict: 'throw' });
const serviceSnapshot = new Schema({
  serviceCode: { type: String, required: true, maxlength: 40 }, name: { type: String, required: true, maxlength: 200 },
  durationMinutes: { type: Number, required: true, min: 1, max: 1440, validate: Number.isInteger }, version: versionField(),
}, { _id: false, strict: 'throw' });
const schema = new Schema<AppointmentRecord>({
  facilityId: { type: Schema.Types.ObjectId, required: true }, appointmentCode: { type: String, required: true, maxlength: 100 },
  patientId: { type: Schema.Types.ObjectId, required: true }, slotId: { type: Schema.Types.ObjectId, required: true },
  practitionerId: { type: Schema.Types.ObjectId, required: true }, specialtyId: { type: Schema.Types.ObjectId, required: true }, serviceId: { type: Schema.Types.ObjectId, required: true },
  startAt: { type: Date, required: true }, endAt: { type: Date, required: true }, mode: { type: String, required: true, enum: ['IN_PERSON', 'ONLINE'] },
  timeZone: { type: String, required: true }, status: { type: String, required: true, enum: APPOINTMENT_STATUSES },
  source: { type: String, required: true, enum: ['RECEPTIONIST','PATIENT','AI_JOURNEY'] }, reason: { type: String, default: null, maxlength: 2000 },
  patientSnapshot: { type: patientSnapshot, required: true }, serviceSnapshot: { type: serviceSnapshot, required: true },
  createdBy: { type: Schema.Types.ObjectId, required: true }, cancelledBy: { type: Schema.Types.ObjectId, default: null },
  cancelledAt: { type: Date, default: null }, cancelReason: { type: String, default: null, maxlength: 1000 },
  checkedInAt: { type: Date, default: null }, rescheduledFromId: { type: Schema.Types.ObjectId, default: null }, version: versionField(),
  rescheduledToId: { type: Schema.Types.ObjectId, default: null }, rescheduledAt: { type: Date, default: null },
  rescheduleReason: { type: String, default: null, maxlength: 1000 }, rescheduledBy: { type: Schema.Types.ObjectId, default: null },
  noShowAt: { type: Date, default: null }, noShowBy: { type: Schema.Types.ObjectId, default: null },
  noShowReason: { type: String, default: null, maxlength: 1000 },
}, catalogSchemaOptions('appointments'));
schema.pre('validate', function () {
  if (this.status !== 'NO_SHOW' && (this.noShowAt || this.noShowBy || this.noShowReason)) this.invalidate('noShowAt', 'Chỉ lịch NO_SHOW mang thông tin vắng mặt');
  if(this.status === 'CHECKED_IN' && !this.checkedInAt) this.invalidate('checkedInAt','Lịch CHECKED_IN cần thời điểm tiếp nhận');
  if(this.status === 'CONFIRMED' && this.checkedInAt) this.invalidate('checkedInAt','Lịch CONFIRMED chưa được tiếp nhận');
  if (this.status === 'RESCHEDULED' && (!this.rescheduledToId || !this.rescheduledAt || !this.rescheduledBy || !this.rescheduleReason?.trim())) this.invalidate('rescheduledToId', 'Đổi lịch cần lịch đích, thời điểm, người thực hiện và lý do');
  if (this.status !== 'RESCHEDULED' && (this.rescheduledToId || this.rescheduledAt || this.rescheduledBy || this.rescheduleReason)) this.invalidate('rescheduledToId', 'Chỉ lịch RESCHEDULED mang thông tin chuyển sang lịch mới');
  if (this.rescheduledFromId?.equals(this._id) || this.rescheduledToId?.equals(this._id)) this.invalidate('rescheduledFromId', 'Không tự liên kết lịch hẹn với chính nó');
  if (!(this.startAt < this.endAt)) this.invalidate('endAt', 'endAt phải lớn hơn startAt');
  if (this.status === 'CANCELLED' && (!this.cancelledAt || !this.cancelledBy || !this.cancelReason?.trim())) this.invalidate('cancelReason', 'Hủy lịch cần thời điểm, người thực hiện và lý do');
  if (this.status === 'CONFIRMED' && (this.cancelledAt || this.cancelledBy || this.cancelReason)) this.invalidate('cancelledAt', 'Lịch CONFIRMED không mang thông tin đã hủy');
});
schema.index({ facilityId: 1, appointmentCode: 1 }, { unique: true });
schema.index({ facilityId: 1, patientId: 1, slotId: 1 }, { unique: true, partialFilterExpression: { status: { $in: [...CAPACITY_STATUSES] } } });
schema.index({ facilityId: 1, patientId: 1, startAt: -1 });
schema.index({ facilityId: 1, practitionerId: 1, startAt: 1, status: 1 });
schema.index({ facilityId: 1, slotId: 1, status: 1 });
schema.index({ facilityId: 1, startAt: 1, _id: 1 });
schema.index({ facilityId: 1, serviceId: 1, status: 1 });
schema.index({ facilityId: 1, rescheduledFromId: 1 }, { unique: true, partialFilterExpression: { rescheduledFromId: { $type: 'objectId' } } });
export const AppointmentModel = model<AppointmentRecord>('AccessAppointment', schema);
