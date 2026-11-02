export interface ClinicalDiagnosticService {
  id: string;
  facilityId: string;
  serviceCode: string;
  name: string;
  serviceType: 'LAB' | 'IMAGING';
  version: number;
}
export interface ClinicalDiagnosticQuery {
  q: string;
  limit: number;
  serviceType?: 'LAB' | 'IMAGING';
}
export interface ClinicalDiagnosticCatalogReader {
  search(
    facilityId: string,
    query: ClinicalDiagnosticQuery,
  ): Promise<{ items: ClinicalDiagnosticService[]; hasMore: boolean }>;
  resolve(facilityId: string, ids: readonly string[]): Promise<ClinicalDiagnosticService[]>;
}
