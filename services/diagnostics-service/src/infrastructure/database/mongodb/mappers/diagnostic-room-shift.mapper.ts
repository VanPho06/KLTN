import {ObjectId} from 'mongodb';
import {DiagnosticRoomShift} from '../../../../domain/entities/diagnostic-room-shift.entity.js';
import type {DiagnosticRoomShiftDocument} from '../models/diagnostic-room-shift.document.js';
import {DiagnosticError} from '../../../../domain/errors.js';
export function roomShiftEntity(doc:DiagnosticRoomShiftDocument):DiagnosticRoomShift {
  if(!(doc.roomId instanceof ObjectId)||!(doc.staffId instanceof ObjectId))
    throw new DiagnosticError('S4_DOCUMENT_INVALID','RoomShift BSON ID không hợp lệ',409);
  return DiagnosticRoomShift.create({
    roomId:doc.roomId.toHexString(),staffId:doc.staffId.toHexString(),role:doc.role,
    startAt:doc.startAt,endAt:doc.endAt,
  });
}
