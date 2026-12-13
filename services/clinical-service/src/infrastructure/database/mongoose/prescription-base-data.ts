import { Types } from 'mongoose';
import { replacementView } from './prescription-replacement-data.js';
export type PrescriptionReadScope = {actor:{facilityId:string};visit:{id:string;patientId:string}};
import type { PrescriptionDraftView } from '../../../application/ports/prescription-draft.repository.js';
import {
  normalizePrescriptionItems,
  canonicalPrescriptionItems,
} from '../../../domain/prescription-draft.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import { PrescriptionModel, type PrescriptionDocument } from './models/prescription.model.js';
export { checkedPrescribingDrug as checkedDrug } from '../../../application/validation/prescription-catalog.js';
import { checkedPrescribingDrug as checkedDrug } from '../../../application/validation/prescription-catalog.js';
export async function prescriptionView(
  r: PrescriptionDocument,
  c: PrescriptionReadScope,
  recordId: string,
): Promise<PrescriptionDraftView> {
  try {
    for (const k of [
      '_id',
      'facilityId',
      'visitId',
      'patientId',
      'clinicalRecordId',
      'doctorId',
    ] as const)
      if (!(r[k] instanceof Types.ObjectId)) throw Error('Invalid ID');
    if (
      !r.facilityId.equals(c.actor.facilityId) ||
      !r.visitId.equals(c.visit.id) ||
      !r.patientId.equals(c.visit.patientId) ||
      !r.clinicalRecordId.equals(recordId) ||
      r.status !== 'DRAFT' ||
      r.signature !== undefined ||
      r.revocation !== undefined ||
      !Number.isSafeInteger(r.version) ||
      r.version < 0 ||
      r.version > 2147483647 ||
      typeof r.demoOnly !== 'boolean' ||
      !Array.isArray(r.items) ||
      !(r.createdAt instanceof Date) ||
      !(r.updatedAt instanceof Date) ||
      !Number.isFinite(r.createdAt.getTime()) ||
      !Number.isFinite(r.updatedAt.getTime()) ||
      r.signedAt !== null ||
      r.signedBy !== null ||
      r.validUntil !== null ||
      r.revokedAt !== null ||
      r.revokeReason !== null
    )
      throw Error('Invalid prescription metadata');
    const items = r.items.map((i) => {
      if (
        !(i.drugId instanceof Types.ObjectId) ||
        !(i.dose instanceof Types.Decimal128) ||
        !(i.prescribedQuantity instanceof Types.Decimal128) ||
        !(i.dispensedQuantity instanceof Types.Decimal128) ||
        i.dispensedQuantity.toString() !== '0'
      )
        throw Error('Invalid quantity');
      const drug = checkedDrug({ id: i.drugId.toHexString(), ...i.drugSnapshot });
      if (i.unit !== drug.baseUnit || i.doseUnit !== drug.baseUnit || i.route !== drug.route)
        throw Error('Unit/route mismatch');
      return {
        itemId: i.itemId,
        drugId: drug.id,
        dose: i.dose.toString(),
        frequency: i.frequency,
        timesOfDay: i.timesOfDay,
        durationDays: i.durationDays,
        prescribedQuantity: i.prescribedQuantity.toString(),
        instruction: i.instruction,
      };
    });
    if (
      JSON.stringify(canonicalPrescriptionItems(items)) !==
      JSON.stringify(canonicalPrescriptionItems(normalizePrescriptionItems(items)))
    )
      throw Error('Noncanonical items');
    if (
      r.items.length &&
      r.demoOnly !== r.items.some((i) => i.drugSnapshot.catalogSource === 'DEMO')
    )
      throw Error('Wrong demo flag');
    const replacement = replacementView(r);
    await new PrescriptionModel(r).validate();
    return {
      ...(replacement ? { replacement } : {}),
      id: r._id.toHexString(),
      prescriptionNo: r.prescriptionNo,
      facilityId: r.facilityId.toHexString(),
      visitId: r.visitId.toHexString(),
      clinicalRecordId: r.clinicalRecordId.toHexString(),
      patientId: r.patientId.toHexString(),
      doctorId: r.doctorId.toHexString(),
      status: 'DRAFT',
      version: r.version,
      demoOnly: r.demoOnly,
      items: items.map((i, n) => ({
        ...i,
        drugSnapshot: r.items[n]!.drugSnapshot,
        doseUnit: r.items[n]!.doseUnit,
        route: r.items[n]!.route,
        unit: r.items[n]!.unit,
        dispensedQuantity: '0',
      })),
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      signedAt: null,
      signedBy: null,
      validUntil: null,
      revokedAt: null,
      revokeReason: null,
    };
  } catch {
    throw new ClinicalError(
      'PRESCRIPTION_DATA_INCONSISTENT',
      'Toa nháp không hợp lệ hoặc sai phạm vi',
    );
  }
}
