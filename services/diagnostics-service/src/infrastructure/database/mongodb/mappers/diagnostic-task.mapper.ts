import {ObjectId} from 'mongodb';
import { DiagnosticTask, type DiagnosticTaskSnapshot } from '../../../../domain/entities/diagnostic-task.entity.js';
import type {TaskView} from '../../../../application/dto/task.dto.js';
import type {DiagnosticTaskDocument} from '../models/diagnostic-task.document.js';
import type {DiagnosticOrderIssuedData} from '../../../../application/dto/diagnostic-order-issued.dto.js';
import type {DiagnosticConfigurationDocument} from '../models/diagnostic-configuration.document.js';
import { DiagnosticError } from '../../../../domain/errors.js';
function id(v:unknown, field:string):string {
  if(!(v instanceof ObjectId))throw new DiagnosticError('S4_DOCUMENT_INVALID',`BSON ${field} không hợp lệ`,409);
  return v.toHexString();
}
function optionalId(v:unknown,field:string):string|null{return v==null?null:id(v,field);}
export function taskView(doc:DiagnosticTaskDocument):TaskView {
  const snapshot:DiagnosticTaskSnapshot={
    id:id(doc._id,'_id'),orderId:id(doc.orderId,'orderId'),orderItemId:doc.orderItemId,
    visitId:id(doc.visitId,'visitId'),patientId:id(doc.patientId,'patientId'),
    doctorId:id(doc.doctorId,'doctorId'),serviceId:id(doc.serviceId,'serviceId'),
    serviceSnapshot:{...doc.serviceSnapshot},
    status:doc.status,paymentStatus:doc.paymentStatus,requiresPayment:doc.requiresPayment,
    roomId:optionalId(doc.roomId,'roomId'),assignedTo:optionalId(doc.assignedTo,'assignedTo'),
    version:doc.version,configurationVersion:doc.configurationVersion,priority:doc.priority,
    preparationMinutes:doc.preparationMinutes,procedureMinutes:doc.procedureMinutes,
    turnaroundMinutes:doc.turnaroundMinutes,acceptedAt:doc.acceptedAt,startedAt:doc.startedAt,
    performedAt:doc.performedAt,releasedAt:doc.releasedAt,
  };
  return DiagnosticTask.restore(snapshot).toSnapshot();
}
export interface TaskCreationContext {
  facilityId:ObjectId;orderId:ObjectId;visitId:ObjectId;patientId:ObjectId;
  doctorId:ObjectId;createdAt:Date;
}
export function createTaskDocument(
  item:DiagnosticOrderIssuedData['payload']['items'][number],
  ctx:TaskCreationContext, config:DiagnosticConfigurationDocument|null,
):DiagnosticTaskDocument {
  return {
    _id:new ObjectId(),facilityId:ctx.facilityId,orderId:ctx.orderId,orderItemId:item.itemId,
    visitId:ctx.visitId,patientId:ctx.patientId,doctorId:ctx.doctorId,
    serviceId:new ObjectId(item.serviceId),serviceSnapshot:item.serviceSnapshot,
    priority:item.priority,clinicalIndication:item.clinicalIndication,
    roomId:null,assignedTo:null,status:'REQUESTED',
    paymentStatus:config?.requiresPayment===false?'NOT_REQUIRED':'PENDING',
    requiresPayment:config?.requiresPayment!==false,
    configurationVersion:config?.version??null,
    preparationMinutes:config?.preparationMinutes??null,
    procedureMinutes:config?.procedureMinutes??null,
    turnaroundMinutes:config?.turnaroundMinutes??null,
    acceptedAt:null,startedAt:null,performedAt:null,releasedAt:null,
    version:0,createdAt:ctx.createdAt,updatedAt:ctx.createdAt,
  };
}
