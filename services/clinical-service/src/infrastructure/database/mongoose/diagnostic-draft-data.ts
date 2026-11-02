import { pendingDiagnosticOrderCount } from './diagnostic-order-data.js';
import { Types, type ClientSession, type mongo } from 'mongoose';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import type {
  DiagnosticDraftView,
  DiagnosticDraftReview,
} from '../../../application/ports/diagnostic-draft.repository.js';
import type { DiagnosticService } from '../../../application/ports/diagnostic-catalog.port.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import {
  normalizeDiagnosticItems,
  canonicalDiagnosticItems,
} from '../../../domain/diagnostic-order-draft.js';
import {
  DiagnosticOrderDraftModel,
  type DiagnosticDraftDocument,
} from './models/diagnostic-order-draft.model.js';
export function checkedDiagnosticService(
  s: DiagnosticService,
  facilityId: string,
): DiagnosticService {
  if (
    !s ||
    typeof s.id !== 'string' ||
    !/^[a-f0-9]{24}$/.test(s.id) ||
    s.facilityId !== facilityId ||
    typeof s.serviceCode !== 'string' ||
    !/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(s.serviceCode) ||
    typeof s.name !== 'string' ||
    !s.name.trim() ||
    s.name.length > 200 ||
    /[\u0000-\u001f\u007f]/.test(s.name) ||
    (s.serviceType !== 'LAB' && s.serviceType !== 'IMAGING') ||
    !Number.isSafeInteger(s.version) ||
    s.version < 0 ||
    s.version > 2147483647
  )
    throw Error('Invalid diagnostic catalogue item');
  return {
    id: s.id,
    facilityId: s.facilityId,
    serviceCode: s.serviceCode,
    name: s.name,
    serviceType: s.serviceType,
    version: s.version,
  };
}
export async function diagnosticDraftView(
  p: DiagnosticDraftDocument,
  c: ClinicalContext,
  recordId: string,
): Promise<DiagnosticDraftView> {
  try {
    for (const value of [
      p._id,
      p.facilityId,
      p.visitId,
      p.clinicalRecordId,
      p.patientId,
      p.doctorId,
    ])
      if (!(value instanceof Types.ObjectId)) throw Error('ID');
    if (
      !p.facilityId.equals(c.actor.facilityId) ||
      !p.visitId.equals(c.visit.id) ||
      !p.patientId.equals(c.visit.patientId) ||
      !p.clinicalRecordId.equals(recordId) ||
      p.status !== 'DRAFT' ||
      !Number.isSafeInteger(p.version) ||
      p.version < 0 ||
      p.version > 2147483647 ||
      !(p.createdAt instanceof Date) ||
      !(p.updatedAt instanceof Date) ||
      !Number.isFinite(p.createdAt.getTime()) ||
      !Number.isFinite(p.updatedAt.getTime()) ||
      p.updatedAt < p.createdAt ||
      !Array.isArray(p.items)
    )
      throw Error('Invalid draft');
    await new DiagnosticOrderDraftModel(p).validate();
    const inputs = p.items.map((i) => {
      if (
        !(i.serviceId instanceof Types.ObjectId) ||
        !i.serviceSnapshot ||
        i.serviceSnapshot.source !== 'S2'
      )
        throw Error('Invalid item');
      checkedDiagnosticService(
        { id: i.serviceId.toHexString(), facilityId: c.actor.facilityId, ...i.serviceSnapshot },
        c.actor.facilityId,
      );
      return {
        itemId: i.itemId,
        serviceId: i.serviceId.toHexString(),
        priority: i.priority,
        clinicalIndication: i.clinicalIndication,
        expectedCatalogVersion: i.serviceSnapshot.version,
      };
    });
    if (
      JSON.stringify(canonicalDiagnosticItems(normalizeDiagnosticItems(inputs))) !==
      JSON.stringify(canonicalDiagnosticItems(inputs))
    )
      throw Error('Noncanonical item');
    return {
      id: p._id.toHexString(),
      facilityId: p.facilityId.toHexString(),
      visitId: p.visitId.toHexString(),
      clinicalRecordId: p.clinicalRecordId.toHexString(),
      patientId: p.patientId.toHexString(),
      doctorId: p.doctorId.toHexString(),
      status: 'DRAFT',
      version: p.version,
      items: p.items.map((i) => ({
        itemId: i.itemId,
        serviceId: i.serviceId.toHexString(),
        priority: i.priority,
        clinicalIndication: i.clinicalIndication,
        serviceSnapshot: { ...i.serviceSnapshot },
      })),
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    };
  } catch {
    throw new ClinicalError('DIAGNOSTIC_DATA_INCONSISTENT', 'Bản nháp CLS không hợp lệ');
  }
}
export async function loadDiagnosticDraft(
  db: mongo.Db,
  c: ClinicalContext,
  recordId: string,
  session?: ClientSession,
) {
  const rows = await db
    .collection<DiagnosticDraftDocument>('diagnostic_order_drafts')
    .find(
      {
        facilityId: new Types.ObjectId(c.actor.facilityId),
        visitId: new Types.ObjectId(c.visit.id),
      },
      { ...(session ? { session } : {}), maxTimeMS: 2000 },
    )
    .limit(2)
    .toArray();
  if (rows.length > 1)
    throw new ClinicalError(
      'DIAGNOSTIC_DATA_INCONSISTENT',
      'Có nhiều bản nháp CLS cho cùng lượt khám',
    );
  const p = rows[0] ?? null;
  if (p) await diagnosticDraftView(p, c, recordId);
  return p;
}
export async function diagnosticDraftReview(
  db: mongo.Db,
  c: ClinicalContext,
  recordId: string,
  session?: ClientSession,
): Promise<DiagnosticDraftReview> {
  const p = await loadDiagnosticDraft(db, c, recordId, session);
  return {
    pendingOrderCount: await pendingDiagnosticOrderCount(db, c, recordId, session),
    hasPendingDraft: !!p?.items.length,
    draftId: p?._id.toHexString() ?? null,
    draftVersion: p?.version ?? null,
    itemCount: p?.items.length ?? 0,
  };
}
