import { Schema, Types, model, type InferSchemaType } from 'mongoose';
import { ROOM_STATUSES, ROOM_TYPES, RoomStatus, RoomType } from '../../../../domain/catalog/catalog.constants.js';
import { catalogSchemaOptions, versionField } from './catalog-schema-options.js';
export interface RoomRecord {
  facilityId: Types.ObjectId; 
  roomCode: string; 
  name: string;
  departmentId: Types.ObjectId | null; 
  roomType: RoomType; 
  status: RoomStatus;
  version: number; 
  createdAt: Date; 
  updatedAt: Date;
}
const roomSchema = new Schema({
  facilityId: { type: Schema.Types.ObjectId, required: true },
  roomCode: { type: String, required: true, trim: true },
  name: { type: String, required: true, trim: true, minlength: 1, maxlength: 150 },
  departmentId: { type: Schema.Types.ObjectId, default: null },
  roomType: { type: String, enum: ROOM_TYPES, required: true },
  status: { type: String, enum: ROOM_STATUSES, required: true, default: 'ACTIVE' },
  version: versionField(),
}, catalogSchemaOptions('rooms'));
roomSchema.index({ facilityId: 1, roomCode: 1 }, { unique: true });
roomSchema.index({ facilityId: 1, roomType: 1, status: 1 });

export const RoomModel = model<RoomRecord>('AccessRoom', roomSchema);
