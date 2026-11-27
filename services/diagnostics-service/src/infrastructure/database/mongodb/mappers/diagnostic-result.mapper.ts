import {ObjectId} from 'mongodb';
import {DiagnosticResult} from '../../../../domain/entities/diagnostic-result.entity.js';
import type {DiagnosticResultDocument} from '../models/diagnostic-result.document.js';
import { DiagnosticError } from '../../../../domain/errors.js';
/** Reconstitute the Domain Entity from the current BSON aggregate for rule checks. */
export function resultEntity(doc:DiagnosticResultDocument):DiagnosticResult {
  if(!(doc._id instanceof ObjectId)||!(doc.taskId instanceof ObjectId))
    throw new DiagnosticError('S4_DOCUMENT_INVALID','DiagnosticResult BSON ID không hợp lệ',409);
  return DiagnosticResult.restore({
    id:doc._id.toHexString(),taskId:doc.taskId.toHexString(),
    status:doc.status,version:doc.version,
    criticalFlag:doc.criticalFlag,doctorAcknowledgedAt:doc.doctorAcknowledgedAt,
  });
}
