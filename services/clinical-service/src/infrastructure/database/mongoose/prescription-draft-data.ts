import type { Connection, ClientSession } from 'mongoose';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import type { PendingPrescriptionReview } from '../../../application/ports/prescription-draft.repository.js';
import { loadVisitPrescription } from './prescription-signature-data.js';
export { prescriptionView, checkedDrug } from './prescription-base-data.js';
type Db = NonNullable<Connection['db']>;
export async function loadPrescriptionDraft(
  db: Db,
  c: ClinicalContext,
  recordId: string,
  session?: ClientSession,
) {
  const r = await loadVisitPrescription(db, c, recordId, session);
  return r?.status === 'DRAFT' ? r : null;
}
export async function pendingPrescriptionReview(
  db: Db,
  c: ClinicalContext,
  recordId: string,
  session?: ClientSession,
): Promise<PendingPrescriptionReview> {
  const r = await loadVisitPrescription(db, c, recordId, session),
    draft = r?.status === 'DRAFT' ? r : null;
  return {
    hasPendingDraft: !!draft?.items.length,
    prescriptionId: draft?._id.toHexString() ?? null,
    prescriptionVersion: draft?.version ?? null,
    itemCount: draft?.items.length ?? 0,
    signedPrescriptionId: r?.status === 'SIGNED' ? r._id.toHexString() : null,
    revokedPrescriptionId: r?.status === 'REVOKED' ? r._id.toHexString() : null,
  };
}
