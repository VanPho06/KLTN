import type { CatalogActor } from './catalog-authorization.port.js';

/** D3.4b: one verified (doctor, specialty) tuple. No patient PII. */
export interface JourneyPractitionerProof {
  practitionerId: string;
  specialtyIds: string[];
  staffVersion: number;
}

/** Implemented by the EXISTING HttpPractitionerDirectory, not a new HTTP client. */
export interface JourneyPractitionerProofPort {
  checkJourney(
    token: string,
    actor: CatalogActor,
    practitionerId: string,
    specialtyId: string,
  ): Promise<JourneyPractitionerProof>;
}
