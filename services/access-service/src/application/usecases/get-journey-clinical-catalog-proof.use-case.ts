
import { createHash } from 'node:crypto';

import type {
  CatalogAuthorizationPort,
} from '../ports/catalog-authorization.port.js';

import type {
  JourneyClinicalCatalogPort,
} from '../ports/journey-clinical-catalog.port.js';

import {
  auditJourneyClinicalCatalog,
} from '../../domain/journey/journey-clinical-catalog.policy.js';

import {
  parseJourneyVisitId,
} from './journey-request.use-cases.js';

export class GetJourneyClinicalCatalogProofUseCase {
  constructor(
    private readonly authorization: CatalogAuthorizationPort,
    private readonly repository: JourneyClinicalCatalogPort,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async execute(
    token: string,
    rawVisitId: unknown,
  ) {
    const actor = await this.authorization.authorize(
      token,
      'vis.visit.read',
    );

    const visitId = parseJourneyVisitId(rawVisitId);

    const snapshot = await this.repository.read(
      actor.facilityId,
      visitId,
    );

    const now = this.clock();

    const blockers = auditJourneyClinicalCatalog(
      snapshot,
      actor.facilityId,
      visitId,
    );

    const evidence = snapshot.evidence;

    if (
      evidence &&
      (
        Date.parse(evidence.confirmedAt) >
          now.getTime() + 120_000 ||
        Date.parse(evidence.receivedAt) >
          now.getTime() + 120_000
      )
    ) {
      blockers.push('EVIDENCE_TIMESTAMP_FROM_FUTURE');
    }

    if (blockers.length || !evidence) {
      return {
        status: 'BLOCKED' as const,
        blockers: [...new Set(blockers)].sort(),
        previewOnly: true as const,
        readyForApply: false as const,
      };
    }

    const canonical = {
      facilityId: actor.facilityId,
      visitId,
      facility: snapshot.facility,
      inbox: snapshot.inbox,
      evidence,
      request: snapshot.request,
      visit: snapshot.visit,
      services: [...snapshot.services].sort(
        (a, b) => a.serviceCode.localeCompare(b.serviceCode),
      ),
      specialties: [...snapshot.specialties].sort(
        (a, b) => a.id.localeCompare(b.id),
      ),
      departments: [...snapshot.departments].sort(
        (a, b) => a.id.localeCompare(b.id),
      ),
    };

    const catalogProofHash = createHash('sha256')
      .update(JSON.stringify(canonical))
      .digest('hex');

    return {
      status: 'VERIFIED' as const,
      blockers: [] as string[],
      catalogProofHash,
      planId: evidence.planId,
      stepCount: evidence.steps.length,
      clinicalPlan: {
        visitId,
        facilityId: actor.facilityId,
        clinicalVersion: evidence.clinicalVersion,
        source: 'S3' as const,
        status: 'APPROVED' as const,
        confirmedAt: evidence.confirmedAt,
        observedAt: now.toISOString(),
        steps: evidence.steps.map(step => ({
          ...step,
          dependsOn: [...step.dependsOn],
        })),
      },
      previewOnly: true as const,
      readyForApply: false as const,
    };
  }
}
