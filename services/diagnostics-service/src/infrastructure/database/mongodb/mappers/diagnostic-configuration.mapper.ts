import {ObjectId} from 'mongodb';
import {DiagnosticConfiguration} from '../../../../domain/entities/diagnostic-configuration.entity.js';
import type {ConfigurationView} from '../../../../application/dto/configuration.dto.js';
import type {DiagnosticConfigurationDocument} from '../models/diagnostic-configuration.document.js';
import {DiagnosticError} from '../../../../domain/errors.js';
function id(value:unknown):string {
  if(!(value instanceof ObjectId))throw new DiagnosticError('S4_DOCUMENT_INVALID','MongoDB ObjectId không hợp lệ',409);
  return value.toHexString();
}
export function configView(doc:DiagnosticConfigurationDocument):ConfigurationView {
  return DiagnosticConfiguration.restore({
    id:id(doc._id),serviceId:id(doc.serviceId),serviceCode:doc.serviceCode,name:doc.name,
    serviceType:doc.serviceType,roomIds:doc.roomIds.map(id),
    preparationMinutes:doc.preparationMinutes,procedureMinutes:doc.procedureMinutes,
    turnaroundMinutes:doc.turnaroundMinutes,roomCapacity:doc.roomCapacity,
    requiresPayment:doc.requiresPayment,status:doc.status,version:doc.version,
  }).toSnapshot();
}
