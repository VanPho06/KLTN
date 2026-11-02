import type {
  PrescribingDrug,
  PrescribingDrugCatalog,
} from '../../application/ports/prescribing-drug-catalog.port.js';
import { ClinicalError } from '../../application/errors/clinical.error.js';
// Fictional products only. These IDs are not real S5 records or medication recommendations.
const drugs: readonly PrescribingDrug[] = ['A', 'B', 'C'].map((letter, i) => ({
  id: `8c310000000000000000000${i + 1}`,
  drugCode: `DEMO-${letter}`,
  displayName: `[DEMO] Sản phẩm mô phỏng ${letter}`,
  strength: 'DEMO_ONLY',
  dosageForm: 'DEMO_FORM',
  route: 'DEMO_ROUTE',
  baseUnit: 'DEMO_UNIT',
  catalogVersion: 0,
  catalogSource: 'DEMO' as const,
}));
export class DemoPrescribingDrugCatalog implements PrescribingDrugCatalog {
  async search(_facilityId: string, q: string, limit: number) {
    const needle = q.toLocaleLowerCase('vi');
    return drugs
      .filter((d) => `${d.drugCode} ${d.displayName}`.toLocaleLowerCase('vi').includes(needle))
      .slice(0, limit)
      .map((d) => ({ ...d }));
  }
  async resolve(_facilityId: string, ids: readonly string[]) {
    return drugs.filter((d) => ids.includes(d.id)).map((d) => ({ ...d }));
  }
}
export class DisabledPrescribingDrugCatalog implements PrescribingDrugCatalog {
  async search(_facilityId: string, _q: string, _limit: number): Promise<PrescribingDrug[]> {
    throw new ClinicalError('DRUG_CATALOG_UNAVAILABLE', 'Danh mục kê toa chưa được cấu hình');
  }
  async resolve(_facilityId: string, _ids: readonly string[]): Promise<PrescribingDrug[]> {
    throw new ClinicalError('DRUG_CATALOG_UNAVAILABLE', 'Danh mục kê toa chưa được cấu hình');
  }
}
