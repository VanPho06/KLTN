import { Types } from 'mongoose';
import type {
  PrescriptionDocument,
  PrescriptionReplacementDocument,
} from './models/prescription.model.js';
import type { PrescriptionReplacementView } from '../../../application/ports/prescription-draft.repository.js';
import { prescriptionText } from '../../../domain/prescription-draft.js';
export function canonicalReplacement(m: PrescriptionReplacementDocument): unknown[] {
  return [
    m.schemaVersion,
    m.sourcePrescriptionId.toHexString(),
    m.sourcePrescriptionVersion,
    m.sourceRevocationHash,
    m.operationId.toHexString(),
    m.actorAccountId.toHexString(),
    m.actorStaffId.toHexString(),
    m.recordVersionAtCreate,
    m.visitVersionAtCreate,
    m.reason,
  ];
}
export function replacementView(r: PrescriptionDocument): PrescriptionReplacementView | undefined {
  const m = r.replacement;
  if (m === undefined) return undefined;
  if (!m || m.schemaVersion !== 1) throw Error('Invalid replacement');
  for (const f of [
    'sourcePrescriptionId',
    'operationId',
    'actorAccountId',
    'actorStaffId',
  ] as const)
    if (!(m[f] instanceof Types.ObjectId)) throw Error('Invalid replacement ID');
  if (
    m.sourcePrescriptionId.equals(r._id) ||
    !m.actorStaffId.equals(r.doctorId) ||
    !/^[a-f0-9]{64}$/.test(m.sourceRevocationHash) ||
    prescriptionText(m.reason, 1000) !== m.reason
  )
    throw Error('Invalid replacement metadata');
  for (const n of [m.sourcePrescriptionVersion, m.recordVersionAtCreate, m.visitVersionAtCreate])
    if (!Number.isSafeInteger(n) || n < 0 || n > 2147483647)
      throw Error('Invalid replacement version');
  if (m.sourcePrescriptionVersion < 2 || m.recordVersionAtCreate >= 2147483647)
    throw Error('Invalid source version');
  return {
    ...m,
    sourcePrescriptionId: m.sourcePrescriptionId.toHexString(),
    operationId: m.operationId.toHexString(),
    actorAccountId: m.actorAccountId.toHexString(),
    actorStaffId: m.actorStaffId.toHexString(),
  };
}
