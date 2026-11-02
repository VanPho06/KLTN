export interface PrescribingDrug {
  id: string;
  drugCode: string;
  displayName: string;
  strength: string;
  dosageForm: string;
  route: string;
  baseUnit: string;
  catalogVersion: number;
  catalogSource: 'DEMO' | 'S5';
}
export interface PrescribingDrugCatalog {
  search(facilityId: string, q: string, limit: number): Promise<PrescribingDrug[]>;
  resolve(facilityId: string, ids: readonly string[]): Promise<PrescribingDrug[]>;
}
