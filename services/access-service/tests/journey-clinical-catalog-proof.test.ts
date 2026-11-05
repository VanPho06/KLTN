
import test from 'node:test';
import assert from 'node:assert/strict';

import type {
  JourneyCatalogSnapshot,
} from '../src/domain/journey/journey-clinical-catalog.types.js';

import {
  auditJourneyClinicalCatalog,
} from '../src/domain/journey/journey-clinical-catalog.policy.js';

import {
  GetJourneyClinicalCatalogProofUseCase,
} from '../src/application/usecases/get-journey-clinical-catalog-proof.use-case.js';

import type {
  CatalogAuthorizationPort,
} from '../src/application/ports/catalog-authorization.port.js';

const FACILITY = '1'.repeat(24);
const VISIT = '2'.repeat(24);
const PATIENT = '3'.repeat(24);
const REQUEST = '4'.repeat(24);
const SPECIALTY = '5'.repeat(24);
const PRIMARY = '6'.repeat(24);
const DEPARTMENT = '7'.repeat(24);
const PLAN = '8'.repeat(24);
const HASH = 'a'.repeat(64);

const EVENT_ID =
  '123e4567-e89b-42d3-a456-426614174000';

function fixture(): JourneyCatalogSnapshot {
  return {
    facility: {
      status: 'ACTIVE',
      timeZone: 'Asia/Ho_Chi_Minh',
    },

    inbox: {
      eventId: EVENT_ID,
      eventType: 'JourneyClinicalPlanApproved.v1',
      status: 'PROCESSED',
      payloadHash: HASH,
    },

    evidence: {
      facilityId: FACILITY,
      visitId: VISIT,
      patientId: PATIENT,
      journeyRequestId: REQUEST,
      planId: PLAN,
      eventId: EVENT_ID,
      payloadHash: HASH,
      clinicalVersion: 1,
      confirmedAt: '2026-11-03T01:00:00.000Z',
      receivedAt: '2026-11-03T01:00:01.000Z',
      status: 'RECEIVED_PENDING_CATALOG_VERIFICATION',
      steps: [
        {
          stepId: 'STEP_CARDIO',
          specialtyId: SPECIALTY,
          serviceCode: 'EXAM_CARDIO',
          serviceType: 'EXAM',
          durationMinutes: 20,
          resultLagMinutes: 0,
          dependsOn: [],
        },
      ],
    },

    request: {
      id: REQUEST,
      patientId: PATIENT,
      serviceDate: '2026-11-03',
      primarySpecialtyId: PRIMARY,
      requestedSpecialtyIds: [PRIMARY, SPECIALTY],
      status: 'REQUESTED',
      version: 0,
    },

    visit: {
      id: VISIT,
      patientId: PATIENT,
      serviceDate: '2026-11-03',
      specialtyId: PRIMARY,
      mode: 'IN_PERSON',
      status: 'CLINICALLY_COMPLETED',
      version: 3,
    },

    services: [
      {
        serviceCode: 'EXAM_CARDIO',
        specialtyId: SPECIALTY,
        departmentId: DEPARTMENT,
        serviceType: 'EXAM',
        durationMinutes: 20,
        requiresRoom: true,
        status: 'ACTIVE',
        version: 2,
      },
    ],

    specialties: [
      {
        id: SPECIALTY,
        departmentId: DEPARTMENT,
        status: 'ACTIVE',
        version: 1,
      },
    ],

    departments: [
      {
        id: DEPARTMENT,
        status: 'ACTIVE',
        version: 1,
      },
    ],
  };
}

const audit = (s: JourneyCatalogSnapshot) =>
  auditJourneyClinicalCatalog(s, FACILITY, VISIT);

test('valid clinical evidence passes all catalog checks', () => {
  assert.deepEqual(audit(fixture()), []);
});

test('missing S3 evidence is blocked', () => {
  const s = fixture();
  s.evidence = null;

  assert.ok(
    audit(s).includes('S3_APPROVED_PLAN_NOT_RECEIVED'),
  );
});

test('unprocessed Inbox event is blocked', () => {
  const s = fixture();
  s.inbox!.status = 'DEAD';

  assert.ok(
    audit(s).includes('S3_INBOX_PROOF_NOT_VERIFIED'),
  );
});

test('Inbox payload hash mismatch is blocked', () => {
  const s = fixture();
  s.inbox!.payloadHash = 'b'.repeat(64);

  assert.ok(
    audit(s).includes('S3_INBOX_PROOF_NOT_VERIFIED'),
  );
});

test('wrong patient binding is blocked', () => {
  const s = fixture();
  s.visit!.patientId = '9'.repeat(24);

  assert.ok(
    audit(s).includes('S2_JOURNEY_BINDING_MISMATCH'),
  );
});

test('unrequested specialty is blocked', () => {
  const s = fixture();
  s.evidence!.steps[0]!.specialtyId = '9'.repeat(24);

  assert.ok(
    audit(s).includes('UNREQUESTED_CLINICAL_SPECIALTY'),
  );
});

test('service duration mismatch is blocked', () => {
  const s = fixture();
  s.services[0]!.durationMinutes = 35;

  assert.ok(
    audit(s).includes('SERVICE_CATALOG_MISMATCH'),
  );
});

test('inactive department is blocked', () => {
  const s = fixture();
  s.departments[0]!.status = 'INACTIVE';

  assert.ok(
    audit(s).includes('SPECIALTY_DEPARTMENT_MISMATCH'),
  );
});

test('cancelled Visit cannot pass', () => {
  const s = fixture();
  s.visit!.status = 'CANCELLED';

  assert.ok(
    audit(s).includes('S2_JOURNEY_BINDING_MISMATCH'),
  );
});

test('cyclic step dependency is blocked', () => {
  const s = fixture();
  s.evidence!.steps[0]!.dependsOn = ['STEP_CARDIO'];

  assert.ok(
    audit(s).includes(
      'INVALID_OR_CYCLIC_STEP_DEPENDENCY',
    ),
  );
});

test('Use Case returns proof, never Apply approval', async () => {
  const authorization: CatalogAuthorizationPort = {
    authorize: async (_token, permission) => {
      assert.equal(permission, 'vis.visit.read');

      return {
        accountId: 'a'.repeat(24),
        staffId: 'b'.repeat(24),
        facilityId: FACILITY,
      };
    },
  };

  const useCase = new GetJourneyClinicalCatalogProofUseCase(
    authorization,
    {
      read: async (facilityId, visitId) => {
        assert.equal(facilityId, FACILITY);
        assert.equal(visitId, VISIT);
        return fixture();
      },
    },
    () => new Date('2026-11-03T01:05:00.000Z'),
  );

  const result = await useCase.execute('test-token', VISIT);

  assert.equal(result.status, 'VERIFIED');
  assert.equal(result.readyForApply, false);
  assert.equal(result.previewOnly, true);

  if (result.status === 'VERIFIED') {
    assert.match(result.catalogProofHash, /^[a-f0-9]{64}$/);
    assert.equal(result.stepCount, 1);
    assert.equal(result.clinicalPlan.source, 'S3');
    assert.equal(result.clinicalPlan.status, 'APPROVED');
  }
});
