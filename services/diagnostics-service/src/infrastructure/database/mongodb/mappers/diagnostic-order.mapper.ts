import {DiagnosticOrder} from '../../../../domain/entities/diagnostic-order.entity.js';
import {ObjectId} from 'mongodb';
import type {DiagnosticOrderIssuedData} from '../../../../application/dto/diagnostic-order-issued.dto.js';
import type {DiagnosticOrderDocument} from '../models/diagnostic-order.document.js';
import {DiagnosticError} from '../../../../domain/errors.js';
function id(v:unknown):string{
  if(!(v instanceof ObjectId))throw new DiagnosticError('S4_DOCUMENT_INVALID','MongoDB ID không hợp lệ',409);
  return v.toHexString();
}
export function orderView(doc:DiagnosticOrderDocument){
  return {id:id(doc._id),orderCode:doc.orderCode,visitId:id(doc.visitId),
    patientId:id(doc.patientId),doctorId:id(doc.doctorId),status:doc.status,
    submittedAt:doc.submittedAt,version:doc.version};
}
export function createOrderDocument(payload:DiagnosticOrderIssuedData['payload'], at:Date):DiagnosticOrderDocument{
  DiagnosticOrder.restore({id:payload.orderId,facilityId:payload.facilityId,visitId:payload.visitId,
    patientId:payload.patientId,doctorId:payload.doctorId,status:'SUBMITTED',
    items:payload.items.map(i=>({itemId:i.itemId,serviceId:i.serviceId,serviceCode:i.serviceSnapshot.serviceCode,serviceType:i.serviceSnapshot.serviceType}))});
  return {_id:new ObjectId(payload.orderId),facilityId:new ObjectId(payload.facilityId),orderCode:payload.orderNo,
    visitId:new ObjectId(payload.visitId),patientId:new ObjectId(payload.patientId),
    doctorId:new ObjectId(payload.doctorId),requestedBy:new ObjectId(payload.doctorId),
    items:payload.items,clinicalRecordId:new ObjectId(payload.clinicalRecordId),
    status:'SUBMITTED',snapshot:payload,contentHash:payload.contentHash,
    version:0,submittedAt:new Date(payload.issuedAt),createdAt:at,updatedAt:at};
}
