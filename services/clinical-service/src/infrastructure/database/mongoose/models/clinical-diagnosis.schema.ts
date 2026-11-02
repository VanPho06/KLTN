import { Schema } from 'mongoose';
import { storedDiagnoses, type ClinicalDiagnosis } from '../../../../domain/clinical-diagnosis.js';
export const clinicalDiagnosisSchema = new Schema<ClinicalDiagnosis>(
  {
    itemId: { type: String, required: true },
    code: { type: String, default: null },
    text: { type: String, required: true, maxlength: 500 },
    type: { type: String, required: true, enum: ['PRIMARY', 'SECONDARY'] },
  },
  { _id: false, strict: 'throw' },
);
export function validDiagnosisDocuments(rows: ClinicalDiagnosis[]): boolean {
  try {
    if (!Array.isArray(rows)) return false;
    storedDiagnoses(
      rows.map((d) => ({ itemId: d.itemId, code: d.code, text: d.text, type: d.type })),
    );
    return true;
  } catch {
    return false;
  }
}
