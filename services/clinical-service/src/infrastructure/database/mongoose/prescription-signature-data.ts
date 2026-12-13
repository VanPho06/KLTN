import { createHash } from 'node:crypto';
import { canonicalReplacement } from './prescription-replacement-data.js';
import { MAX_PRESCRIPTIONS_PER_VISIT } from '../../../domain/prescription-replacement.js';
import { Types, type Connection, type ClientSession } from 'mongoose';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import type {
  SignedPrescriptionView,
  RevokedPrescriptionView,
} from '../../../application/ports/prescription-signing.repository.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import { canonicalDiagnoses, storedDiagnoses } from '../../../domain/clinical-diagnosis.js';
import { MAX_ACTIVE_ALERTS, isOpenAlert } from '../../../domain/patient-alert.js';
import { prescriptionText } from '../../../domain/prescription-draft.js';
import { PrescriptionModel, type PrescriptionDocument } from './models/prescription.model.js';
import { prescriptionView,type PrescriptionReadScope } from './prescription-base-data.js';
import { canonicalAlert, alertView, validateAlert } from './patient-alert-data.js';
type Db = NonNullable<Connection['db']>;
export function hashSignedPrescription(r: PrescriptionDocument): string {
  const s = r.signature;
  if (!s || !r.signedAt || !r.signedBy) throw Error('Missing prescription signature');
  return createHash('sha256')
    .update(
      JSON.stringify([
        s.schemaVersion === 2 ? 'shms:prescription-signature:v2' : 'shms:prescription-signature:v1',
        r._id.toHexString(),
        r.facilityId.toHexString(),
        r.visitId.toHexString(),
        r.clinicalRecordId.toHexString(),
        r.patientId.toHexString(),
        r.doctorId.toHexString(),
        r.prescriptionNo,
        r.version,
        r.demoOnly,
        r.createdAt.toISOString(),
        r.updatedAt.toISOString(),
        r.signedAt.toISOString(),
        r.signedBy.toHexString(),
        r.items.map((i) => [
          i.itemId,
          i.drugId.toHexString(),
          i.dose.toString(),
          i.doseUnit,
          i.frequency,
          i.timesOfDay,
          i.durationDays,
          i.prescribedQuantity.toString(),
          i.dispensedQuantity.toString(),
          i.unit,
          i.route,
          i.instruction,
          [
            i.drugSnapshot.drugCode,
            i.drugSnapshot.displayName,
            i.drugSnapshot.strength,
            i.drugSnapshot.dosageForm,
            i.drugSnapshot.route,
            i.drugSnapshot.baseUnit,
            i.drugSnapshot.catalogVersion,
            i.drugSnapshot.catalogSource,
          ],
        ]),
        s.schemaVersion,
        s.recordVersionAtSign,
        s.visitVersionAtSign,
        s.actorAccountId.toHexString(),
        s.patientSnapshot.patientCode,
        s.patientSnapshot.fullName,
        canonicalDiagnoses(s.diagnoses),
        s.alertRevision,
        s.alertSnapshot.map(canonicalAlert),
        ...(s.schemaVersion === 2 && r.replacement ? [canonicalReplacement(r.replacement)] : []),
      ]),
    )
    .digest('hex');
}
export async function signedPrescriptionView(
  r: PrescriptionDocument,
  c: PrescriptionReadScope,
  recordId: string,
): Promise<SignedPrescriptionView> {
  try {
    const s = r.signature;
    if (
      r.status !== 'SIGNED' ||
      r.revocation !== undefined ||
      !s ||
      s.schemaVersion !== (r.replacement ? 2 : 1) ||
      !(r.signedAt instanceof Date) ||
      !Number.isFinite(+r.signedAt) ||
      !(r.signedBy instanceof Types.ObjectId) ||
      !r.signedBy.equals(r.doctorId) ||
      !(s.actorAccountId instanceof Types.ObjectId) ||
      r.version < 1 ||
      r.signedAt.getTime() !== r.updatedAt.getTime() ||
      r.signedAt < r.createdAt ||
      r.validUntil !== null ||
      r.revokedAt !== null ||
      r.revokeReason !== null
    )
      throw Error('Invalid signature metadata');
    for (const v of [s.recordVersionAtSign, s.visitVersionAtSign, s.alertRevision])
      if (!Number.isSafeInteger(v) || v < 0 || v > 2147483647) throw Error('Invalid revision');
    if (s.recordVersionAtSign >= 2147483647) throw Error('Record version overflow');
    if (r.replacement && s.recordVersionAtSign < r.replacement.recordVersionAtCreate + 1)
      throw Error('Signature predates replacement');
    if (
      !s.patientSnapshot ||
      prescriptionText(s.patientSnapshot.patientCode, 100) !== s.patientSnapshot.patientCode ||
      prescriptionText(s.patientSnapshot.fullName, 300) !== s.patientSnapshot.fullName
    )
      throw Error('Patient snapshot');
    const diagnoses = storedDiagnoses(s.diagnoses);
    if (!diagnoses.length) throw Error('No primary diagnosis');
    if (!Array.isArray(s.alertSnapshot) || s.alertSnapshot.length > MAX_ACTIVE_ALERTS)
      throw Error('Alert snapshot');
    const seen = new Set<string>();
    for (const a of s.alertSnapshot) {
      await validateAlert(a, { facilityId: r.facilityId, patientId: r.patientId });
      const id = a._id.toHexString();
      if (!isOpenAlert(a.status) || seen.has(id) || a.updatedAt > r.signedAt)
        throw Error('Invalid alert');
      seen.add(id);
    }
    const { signature: unused, ...common } = r;
    const base = await prescriptionView(
      { ...common, status: 'DRAFT', signedAt: null, signedBy: null },
      c,
      recordId,
    );
    if (!base.items.length) throw Error('Empty signed prescription');
    if (!/^[a-f0-9]{64}$/.test(s.contentHash) || hashSignedPrescription(r) !== s.contentHash)
      throw Error('Hash mismatch');
    await new PrescriptionModel(r).validate();
    return {
      ...base,
      status: 'SIGNED',
      signedAt: r.signedAt.toISOString(),
      signedBy: r.signedBy.toHexString(),
      signature: {
        schemaVersion: s.schemaVersion,
        recordVersionAtSign: s.recordVersionAtSign,
        visitVersionAtSign: s.visitVersionAtSign,
        actorAccountId: s.actorAccountId.toHexString(),
        patientSnapshot: { ...s.patientSnapshot },
        diagnoses,
        alertRevision: s.alertRevision,
        alertSnapshot: s.alertSnapshot.map(alertView),
        contentHash: s.contentHash,
      },
    };
  } catch {
    throw new ClinicalError(
      'PRESCRIPTION_DATA_INCONSISTENT',
      'Toa đã ký không hợp lệ hoặc hash không khớp',
    );
  }
}
/** Oldest to newest. Exactly one root; each ancestor must be revoked. */
export async function loadVisitPrescriptions(
  db: Db,
  c: ClinicalContext,
  recordId: string,
  session?: ClientSession,
): Promise<PrescriptionDocument[]> {
  const rows = await db
    .collection<PrescriptionDocument>('prescriptions')
    .find(
      {
        facilityId: new Types.ObjectId(c.actor.facilityId),
        visitId: new Types.ObjectId(c.visit.id),
      },
      { ...(session ? { session } : {}), maxTimeMS: 2000 },
    )
    .limit(MAX_PRESCRIPTIONS_PER_VISIT + 1)
    .toArray();
  if (!rows.length) return [];
  try {
    if (rows.length > MAX_PRESCRIPTIONS_PER_VISIT) throw Error('Chain exceeds supported limit');
    const ids = new Set<string>(),
      children = new Map<string, PrescriptionDocument>(),
      roots: PrescriptionDocument[] = [];
    for (const r of rows) {
      if (r.status === 'DRAFT') await prescriptionView(r, c, recordId);
      else if (r.status === 'SIGNED') await signedPrescriptionView(r, c, recordId);
      else if (r.status === 'REVOKED') await revokedPrescriptionView(r, c, recordId);
      else throw Error('Unsupported status');
      const id = r._id.toHexString();
      if (ids.has(id)) throw Error('Duplicate prescription');
      ids.add(id);
      if (!r.replacement) roots.push(r);
      else {
        const parent = r.replacement.sourcePrescriptionId.toHexString();
        if (children.has(parent)) throw Error('Branched chain');
        children.set(parent, r);
      }
    }
    if (roots.length !== 1) throw Error('Exactly one root required');
    const chain: PrescriptionDocument[] = [],
      visited = new Set<string>();
    let r: PrescriptionDocument | undefined = roots[0];
    while (r) {
      const id = r._id.toHexString();
      if (visited.has(id)) throw Error('Cyclic chain');
      visited.add(id);
      chain.push(r);
      const next = children.get(id);
      if (next) {
        const link = next.replacement!;
        if (
          r.status !== 'REVOKED' ||
          !r.revocation ||
          !r.revokedAt ||
          link.sourcePrescriptionVersion !== r.version ||
          link.sourceRevocationHash !== r.revocation.contentHash ||
          !next.doctorId.equals(r.doctorId) ||
          next.createdAt < r.revokedAt ||
          link.recordVersionAtCreate < r.revocation.recordVersionAtRevoke + 1
        )
          throw Error('Source mismatch');
      }
      r = next;
    }
    if (chain.length !== rows.length) throw Error('Orphan or disconnected chain');
    return chain;
  } catch {
    throw new ClinicalError(
      'PRESCRIPTION_DATA_INCONSISTENT',
      'Chuỗi toa không hợp lệ; cần đối soát dữ liệu',
    );
  }
}
/** The tail can be revoked and awaiting a replacement. */
export async function loadVisitPrescription(
  db: Db,
  c: ClinicalContext,
  recordId: string,
  session?: ClientSession,
) {
  return (await loadVisitPrescriptions(db, c, recordId, session)).at(-1) ?? null;
}
export async function loadPrescriptionById(
  db: Db,
  c: ClinicalContext,
  recordId: string,
  id: string,
  session?: ClientSession,
) {
  return (
    (await loadVisitPrescriptions(db, c, recordId, session)).find(
      (r) => r._id.toHexString() === id,
    ) ?? null
  );
}

// Construct only in memory for validating/replaying the original signed snapshot.
// Never write this reconstructed object back to MongoDB.
export function originalSignedPrescription(r: PrescriptionDocument): PrescriptionDocument {
  if (r.status !== 'REVOKED') return r;
  if (!r.revocation || !r.signedAt)
    throw new ClinicalError('PRESCRIPTION_DATA_INCONSISTENT', 'Thiếu dữ liệu hủy');
  const { revocation, ...rest } = r;
  return {
    ...rest,
    status: 'SIGNED',
    version: revocation.signedPrescriptionVersion,
    updatedAt: r.signedAt,
    revokedAt: null,
    revokeReason: null,
  };
}
export function hashPrescriptionRevocation(r: PrescriptionDocument): string {
  const v = r.revocation;
  if (!v || !r.signature || !r.revokedAt) throw Error('Missing revocation');
  return createHash('sha256')
    .update(
      JSON.stringify([
        'shms:prescription-revocation:v1',
        r._id.toHexString(),
        r.signature.contentHash,
        r.status,
        r.version,
        r.updatedAt.toISOString(),
        r.revokedAt.toISOString(),
        r.revokeReason,
        v.schemaVersion,
        v.operationId.toHexString(),
        v.actorAccountId.toHexString(),
        v.actorStaffId.toHexString(),
        v.recordVersionAtRevoke,
        v.visitVersionAtRevoke,
        v.signedPrescriptionVersion,
      ]),
    )
    .digest('hex');
}
export async function revokedPrescriptionView(
  r: PrescriptionDocument,
  c: PrescriptionReadScope,
  recordId: string,
): Promise<RevokedPrescriptionView> {
  try {
    const v = r.revocation;
    if (
      r.status !== 'REVOKED' ||
      !v ||
      v.schemaVersion !== 1 ||
      !(r.revokedAt instanceof Date) ||
      !Number.isFinite(+r.revokedAt) ||
      !(r.updatedAt instanceof Date) ||
      +r.updatedAt !== +r.revokedAt ||
      !(r.signedAt instanceof Date) ||
      r.revokedAt < r.signedAt ||
      !(v.operationId instanceof Types.ObjectId) ||
      !(v.actorAccountId instanceof Types.ObjectId) ||
      !(v.actorStaffId instanceof Types.ObjectId) ||
      !v.actorStaffId.equals(r.signedBy!) ||
      !Number.isSafeInteger(r.version) ||
      r.version !== v.signedPrescriptionVersion + 1 ||
      prescriptionText(r.revokeReason, 1000) !== r.revokeReason
    )
      throw Error('Revocation metadata');
    for (const n of [v.recordVersionAtRevoke, v.visitVersionAtRevoke, v.signedPrescriptionVersion])
      if (!Number.isSafeInteger(n) || n < 0 || n > 2147483647) throw Error('Revocation revision');
    if (
      v.signedPrescriptionVersion < 1 ||
      v.signedPrescriptionVersion >= 2147483647 ||
      v.recordVersionAtRevoke >= 2147483647
    )
      throw Error('Revocation overflow');
    const signed = await signedPrescriptionView(originalSignedPrescription(r), c, recordId);
    if (
      v.recordVersionAtRevoke < signed.signature.recordVersionAtSign + 1 ||
      !/^[a-f0-9]{64}$/.test(v.contentHash) ||
      hashPrescriptionRevocation(r) !== v.contentHash
    )
      throw Error('Revocation hash');
    await new PrescriptionModel(r).validate();
    return {
      ...signed,
      status: 'REVOKED',
      version: r.version,
      updatedAt: r.updatedAt.toISOString(),
      revokedAt: r.revokedAt.toISOString(),
      revokeReason: r.revokeReason!,
      revocation: {
        schemaVersion: 1,
        operationId: v.operationId.toHexString(),
        actorAccountId: v.actorAccountId.toHexString(),
        actorStaffId: v.actorStaffId.toHexString(),
        recordVersionAtRevoke: v.recordVersionAtRevoke,
        visitVersionAtRevoke: v.visitVersionAtRevoke,
        signedPrescriptionVersion: v.signedPrescriptionVersion,
        contentHash: v.contentHash,
      },
    };
  } catch {
    throw new ClinicalError(
      'PRESCRIPTION_DATA_INCONSISTENT',
      'Dữ liệu toa đã hủy hoặc bản ký gốc không hợp lệ',
    );
  }
}
