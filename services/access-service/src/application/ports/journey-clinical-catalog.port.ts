
import type {
  JourneyCatalogSnapshot,
} from '../../domain/journey/journey-clinical-catalog.types.js';

export interface JourneyClinicalCatalogPort {
  read(
    facilityId: string,
    visitId: string,
  ): Promise<JourneyCatalogSnapshot>;
}
