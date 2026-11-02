import type { ClinicalContext } from './clinical-context.port.js';
export interface DiagnosticService {
  id: string;
  facilityId: string;
  serviceCode: string;
  name: string;
  serviceType: 'LAB' | 'IMAGING';
  version: number;
}
export interface DiagnosticCatalogQuery {
  q: string;
  limit: number;
  serviceType?: 'LAB' | 'IMAGING';
}
export interface DiagnosticCatalogPort {
  search(
    token: string,
    context: ClinicalContext,
    query: DiagnosticCatalogQuery,
  ): Promise<{ items: DiagnosticService[]; hasMore: boolean }>;
  resolve(
    token: string,
    context: ClinicalContext,
    ids: readonly string[],
    intent?: 'DIAGNOSTIC_WRITE' | 'DIAGNOSTIC_ISSUE',
  ): Promise<DiagnosticService[]>;
}
