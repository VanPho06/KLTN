import { Types, type ClientSession, type mongo } from 'mongoose';
import { parseDiagnosticSnapshot, diagnosticContentHash } from '@shms/diagnostic-events';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import type { DiagnosticOrderView } from '../../../application/ports/diagnostic-issue.repository.js';
import {
  DiagnosticOrderModel,
  type DiagnosticOrderDocument,
} from './models/diagnostic-order.model.js';
export async function diagnosticOrderView(
  o: DiagnosticOrderDocument,
  c: ClinicalContext,
): Promise<DiagnosticOrderView> {
  try {
    const s = parseDiagnosticSnapshot(o.snapshot);
    for (const v of [
      o._id,
      o.facilityId,
      o.visitId,
      o.patientId,
      o.clinicalRecordId,
      o.sourceDraftId,
    ])
      if (!(v instanceof Types.ObjectId)) throw Error('id');
    if (
      !o._id.equals(s.orderId) ||
      !o.facilityId.equals(c.actor.facilityId) ||
      !o.facilityId.equals(s.facilityId) ||
      !o.visitId.equals(c.visit.id) ||
      !o.visitId.equals(s.visitId) ||
      !o.patientId.equals(c.visit.patientId) ||
      !o.patientId.equals(s.patientId) ||
      !o.clinicalRecordId.equals(s.clinicalRecordId) ||
      !o.sourceDraftId.equals(s.sourceDraftId) ||
      o.sourceDraftVersion !== s.sourceDraftVersion ||
      o.status !== 'ISSUED' ||
      o.version !== 0 ||
      o.contentHash !== diagnosticContentHash(s) ||
      !(o.issuedAt instanceof Date) ||
      !(o.createdAt instanceof Date) ||
      o.issuedAt.toISOString() !== s.issuedAt ||
      o.createdAt.getTime() !== o.issuedAt.getTime() ||
      typeof o.reason !== 'string' ||
      !o.reason.trim() ||
      o.reason.length > 1000 ||
      /[\u0000-\u001f\u007f]/.test(o.reason)
    )
      throw Error('inconsistent');
    await new DiagnosticOrderModel(o).validate();
    return {
      ...s,
      status: 'ISSUED',
      version: 0,
      eventId: o.eventId,
      contentHash: o.contentHash,
      reason: o.reason,
    };
  } catch {
    throw new ClinicalError('DIAGNOSTIC_DATA_INCONSISTENT', 'Chỉ định phát hành không hợp lệ');
  }
}
export async function pendingDiagnosticOrderCount(
  db: mongo.Db,
  c: ClinicalContext,
  recordId: string,
  session?: ClientSession,
) {
  const filter = {
    facilityId: new Types.ObjectId(c.actor.facilityId),
    visitId: new Types.ObjectId(c.visit.id),
  };
  // In S3.16 issued orders are unresolved. Later result/cancellation workflows must change this deliberately.
  const rows = await db
    .collection<DiagnosticOrderDocument>('diagnostic_orders')
    .find(filter, { ...(session ? { session } : {}), maxTimeMS: 2000 })
    .limit(501)
    .toArray();
  if (rows.length > 500)
    throw new ClinicalError(
      'DIAGNOSTIC_DATA_INCONSISTENT',
      'Vượt giới hạn chỉ định cần đối chiếu',
    );
  for (const o of rows) {
    const v = await diagnosticOrderView(o, c);
    if (v.clinicalRecordId !== recordId)
      throw new ClinicalError('DIAGNOSTIC_DATA_INCONSISTENT', 'Chỉ định sai phiếu khám');
  }
  return rows.length;
}
