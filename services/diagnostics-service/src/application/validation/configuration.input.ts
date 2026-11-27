import { fail } from '../../domain/errors.js';
import { DiagnosticDuration } from '../../domain/value-objects/diagnostic-duration.vo.js';
import { DiagnosticRoomShift } from '../../domain/entities/diagnostic-room-shift.entity.js';
import {parseObjectId} from '../../domain/value-objects/object-id.vo.js';
import {plainObject,allowedKeys,boundedInteger,isoUtcTimestamp} from '../../domain/value-objects/validation.vo.js';
import type {ConfigurationInput,ShiftInput} from '../dto/configuration.dto.js';
export function configInput(raw:unknown):ConfigurationInput {
  const b=plainObject(raw);
  allowedKeys(b,['expectedVersion','roomIds','preparationMinutes','procedureMinutes','turnaroundMinutes','roomCapacity','requiresPayment','status']);
  if(!Array.isArray(b.roomIds)||b.roomIds.length===0||b.roomIds.length>30)
    fail('INVALID_INPUT','Phải chọn 1–30 phòng',400);
  const roomIds=b.roomIds.map(v=>parseObjectId(v,'roomId'));
  if(new Set(roomIds).size!==roomIds.length)fail('INVALID_INPUT','Phòng không được trùng',400);
  if(typeof b.requiresPayment!=='boolean')fail('INVALID_INPUT','requiresPayment phải boolean',400);
  if(b.status!=='ACTIVE'&&b.status!=='INACTIVE')fail('INVALID_INPUT','status không hợp lệ',400);
  const expectedVersion=b.expectedVersion===undefined?undefined:boundedInteger(b.expectedVersion,'expectedVersion');
  const duration=DiagnosticDuration.create({
    preparationMinutes:b.preparationMinutes as number,
    procedureMinutes:b.procedureMinutes as number,
    turnaroundMinutes:b.turnaroundMinutes as number,
  }).toSnapshot();
  return {...duration,...(expectedVersion===undefined?{}:{expectedVersion}),roomIds,
    roomCapacity:boundedInteger(b.roomCapacity,'roomCapacity',1,30),
    requiresPayment:b.requiresPayment,status:b.status};
}
export function shiftInput(raw:unknown):ShiftInput {
  const b=plainObject(raw);allowedKeys(b,['roomId','staffId','role','startAt','endAt']);
  if(b.role!=='DOCTOR'&&b.role!=='TECHNICIAN')fail('INVALID_INPUT','Ca trực phải DOCTOR/TECHNICIAN',400);
  const startAt=isoUtcTimestamp(b.startAt,'startAt'),endAt=isoUtcTimestamp(b.endAt,'endAt');
  const roomId=parseObjectId(b.roomId,'roomId'),staffId=parseObjectId(b.staffId,'staffId');
  DiagnosticRoomShift.create({roomId,staffId,role:b.role,startAt:new Date(startAt),endAt:new Date(endAt)});
  return {roomId,staffId,role:b.role,startAt,endAt};
}
