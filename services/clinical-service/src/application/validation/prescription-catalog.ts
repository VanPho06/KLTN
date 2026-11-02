import { prescriptionText } from '../../domain/prescription-draft.js';
import { ClinicalError } from '../errors/clinical.error.js';
import type { PrescribingDrug } from '../ports/prescribing-drug-catalog.port.js';
import type { PrescriptionItemView } from '../ports/prescription-draft.repository.js';
export function checkedPrescribingDrug(d: PrescribingDrug): PrescribingDrug {
  if (
    !d ||
    typeof d.id !== 'string' ||
    !/^[a-f0-9]{24}$/.test(d.id) ||
    !['DEMO', 'S5'].includes(d.catalogSource) ||
    !Number.isSafeInteger(d.catalogVersion) ||
    d.catalogVersion < 0 ||
    d.catalogVersion > 2147483647
  )
    throw Error('Invalid catalog item');
  for (const [key, max] of [
    ['drugCode', 100],
    ['displayName', 300],
    ['strength', 100],
    ['dosageForm', 100],
    ['route', 100],
    ['baseUnit', 100],
  ] as const)
    if (prescriptionText(d[key], max) !== d[key]) throw Error('Invalid catalog value');
  return {
    id: d.id,
    drugCode: d.drugCode,
    displayName: d.displayName,
    strength: d.strength,
    dosageForm: d.dosageForm,
    route: d.route,
    baseUnit: d.baseUnit,
    catalogVersion: d.catalogVersion,
    catalogSource: d.catalogSource,
  };
}
function tuple(d: PrescribingDrug): unknown[] {
  return [
    d.id,
    d.drugCode,
    d.displayName,
    d.strength,
    d.dosageForm,
    d.route,
    d.baseUnit,
    d.catalogVersion,
    d.catalogSource,
  ];
}
export function comparePrescriptionCatalog(
  items: readonly PrescriptionItemView[],
  drugs: readonly PrescribingDrug[],
) {
  try {
    if (!Array.isArray(drugs)) throw Error('Array required');
    const map = new Map(
      drugs.map((d) => {
        const v = checkedPrescribingDrug(d);
        return [v.id, v] as const;
      }),
    );
    if (map.size !== drugs.length || drugs.some((d) => !items.some((i) => i.drugId === d.id)))
      throw Error('Unexpected catalog IDs');
    const missingDrugIds: string[] = [],
      changedDrugIds: string[] = [];
    for (const item of items) {
      const current = map.get(item.drugId);
      if (!current) missingDrugIds.push(item.drugId);
      else if (
        JSON.stringify(tuple(current)) !==
        JSON.stringify(tuple(checkedPrescribingDrug({ id: item.drugId, ...item.drugSnapshot })))
      )
        changedDrugIds.push(item.drugId);
    }
    return { checked: true, missingDrugIds, changedDrugIds };
  } catch {
    throw new ClinicalError('DRUG_CATALOG_UNAVAILABLE', 'Dữ liệu danh mục không đúng hợp đồng');
  }
}
