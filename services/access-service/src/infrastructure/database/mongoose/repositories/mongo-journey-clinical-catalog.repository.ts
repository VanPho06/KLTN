
import {
  Types,
  type Connection,
} from 'mongoose';

import {
  JOURNEY_CONSUMER,
} from '@shms/clinical-events/journey';

import type {
  JourneyCatalogSnapshot,
  JourneyCatalogStep,
} from '../../../../domain/journey/journey-clinical-catalog.types.js';

import type {
  JourneyClinicalCatalogPort,
} from '../../../../application/ports/journey-clinical-catalog.port.js';

import {
  CatalogError,
} from '../../../../application/errors/catalog.error.js';

import {
  s2JourneyDatabase,
} from './journey-s2-read.shared.js';

const ID = /^[0-9a-f]{24}$/;

const hex = (v: unknown): string =>
  v instanceof Types.ObjectId ? v.toHexString() : '';

const iso = (v: unknown): string =>
  v instanceof Date && Number.isFinite(v.getTime())
    ? v.toISOString()
    : '';

interface EvidenceDocument {
  facilityId: Types.ObjectId;
  visitId: Types.ObjectId;
  patientId: Types.ObjectId;
  journeyRequestId: Types.ObjectId;
  planId: Types.ObjectId;
  eventId: string;
  payloadHash: string;
  clinicalVersion: number;
  confirmedAt: Date;
  receivedAt: Date;
  status: string;
  steps: JourneyCatalogStep[];
}

interface InboxDocument {
  eventId: string;
  consumerName: string;
  facilityId: Types.ObjectId;
  eventType: string;
  status: string;
  payloadHash: string;
}

interface RequestDocument {
  patientId: Types.ObjectId;
  serviceDate: string;
  primarySpecialtyId: Types.ObjectId;
  requestedSpecialtyIds: Types.ObjectId[];
  status: string;
  version: number;
}

interface VisitDocument {
  patientId: Types.ObjectId;
  serviceDate: string;
  assignment: { specialtyId: Types.ObjectId };
  mode: string;
  status: string;
  version: number;
}

interface ServiceDocument {
  serviceCode: string;
  specialtyId: Types.ObjectId | null;
  departmentId: Types.ObjectId | null;
  serviceType: string;
  durationMinutes: number;
  requiresRoom: boolean;
  status: string;
  version: number;
}

interface SpecialtyDocument {
  departmentId: Types.ObjectId;
  status: string;
  version: number;
}

interface DepartmentDocument {
  status: string;
  version: number;
}

export class MongoJourneyClinicalCatalogRepository
  implements JourneyClinicalCatalogPort {

  constructor(
    private readonly connection: Connection,
  ) {}

  async read(
    facilityId: string,
    visitId: string,
  ): Promise<JourneyCatalogSnapshot> {
    if (!ID.test(facilityId) || !ID.test(visitId)) {
      throw new CatalogError(
        'INVALID_INPUT',
        'Facility hoặc Visit ID không hợp lệ',
      );
    }

    const db = s2JourneyDatabase(this.connection);
    const f = new Types.ObjectId(facilityId);
    const v = new Types.ObjectId(visitId);

    const session = await this.connection.startSession();

    try {
      const result = await session.withTransaction(
        async (): Promise<JourneyCatalogSnapshot> => {
          // Queries must be sequential on one Mongo session.
          const facility = await db.collection('facilities')
            .findOne({ _id: f }, { session });

          const evidence = await db
            .collection<EvidenceDocument>(
              'journey_clinical_evidence',
            )
            .findOne(
              { facilityId: f, visitId: v },
              { session },
            );

          const inbox = evidence
            ? await db.collection<InboxDocument>('inbox_events')
                .findOne(
                  {
                    facilityId: f,
                    eventId: evidence.eventId,
                    consumerName: JOURNEY_CONSUMER,
                  },
                  { session },
                )
            : null;

          const request = await db
            .collection<RequestDocument>(
              'patient_journey_requests',
            )
            .findOne(
              { facilityId: f, visitId: v },
              { session },
            );

          const visit = await db
            .collection<VisitDocument>('visits')
            .findOne(
              { _id: v, facilityId: f },
              { session },
            );

          if (
            evidence &&
            (
              !Array.isArray(evidence.steps) ||
              evidence.steps.length > 8
            )
          ) {
            throw new CatalogError(
              'VISIT_DATA_INCONSISTENT',
              'Dữ liệu Clinical Evidence không hợp lệ',
            );
          }

          const codes = [
            ...new Set(
              (evidence?.steps ?? []).map(
                s => s.serviceCode,
              ),
            ),
          ];

          const specialtyIds = [
            ...new Set(
              (evidence?.steps ?? []).map(
                s => s.specialtyId,
              ),
            ),
          ]
            .filter(id => ID.test(id))
            .map(id => new Types.ObjectId(id));

          const services = await db
            .collection<ServiceDocument>('service_catalogs')
            .find(
              {
                facilityId: f,
                serviceCode: { $in: codes },
              },
              { session },
            )
            .limit(9)
            .toArray();

          const specialties = await db
            .collection<SpecialtyDocument>('specialties')
            .find(
              {
                facilityId: f,
                _id: { $in: specialtyIds },
              },
              { session },
            )
            .limit(9)
            .toArray();

          const departmentIds = [
            ...new Set(
              specialties
                .map(s => hex(s.departmentId))
                .filter(id => ID.test(id)),
            ),
          ].map(id => new Types.ObjectId(id));

          const departments = await db
            .collection<DepartmentDocument>('departments')
            .find(
              {
                facilityId: f,
                _id: { $in: departmentIds },
              },
              { session },
            )
            .limit(9)
            .toArray();

          return {
            facility: facility
              ? {
                  status: String(facility.status ?? ''),
                  timeZone: String(facility.timezone ?? ''),
                }
              : null,

            inbox: inbox
              ? {
                  eventId: inbox.eventId,
                  eventType: inbox.eventType,
                  status: inbox.status,
                  payloadHash: inbox.payloadHash,
                }
              : null,

            evidence: evidence
              ? {
                  facilityId: hex(evidence.facilityId),
                  visitId: hex(evidence.visitId),
                  patientId: hex(evidence.patientId),
                  journeyRequestId: hex(
                    evidence.journeyRequestId,
                  ),
                  planId: hex(evidence.planId),
                  eventId: evidence.eventId,
                  payloadHash: evidence.payloadHash,
                  clinicalVersion: evidence.clinicalVersion,
                  confirmedAt: iso(evidence.confirmedAt),
                  receivedAt: iso(evidence.receivedAt),
                  status: evidence.status,
                  steps: evidence.steps,
                }
              : null,

            request: request
              ? {
                  id: hex(request._id),
                  patientId: hex(request.patientId),
                  serviceDate: request.serviceDate,
                  primarySpecialtyId: hex(
                    request.primarySpecialtyId,
                  ),
                  requestedSpecialtyIds:
                    Array.isArray(request.requestedSpecialtyIds)
                      ? request.requestedSpecialtyIds.map(hex)
                      : [],
                  status: request.status,
                  version: request.version,
                }
              : null,

            visit: visit
              ? {
                  id: hex(visit._id),
                  patientId: hex(visit.patientId),
                  serviceDate: visit.serviceDate,
                  specialtyId: hex(
                    visit.assignment?.specialtyId,
                  ),
                  mode: visit.mode,
                  status: visit.status,
                  version: visit.version,
                }
              : null,

            services: services.map(s => ({
              serviceCode: s.serviceCode,
              specialtyId: hex(s.specialtyId),
              departmentId: hex(s.departmentId),
              serviceType: s.serviceType,
              durationMinutes: s.durationMinutes,
              requiresRoom: s.requiresRoom,
              status: s.status,
              version: s.version,
            })),

            specialties: specialties.map(s => ({
              id: hex(s._id),
              departmentId: hex(s.departmentId),
              status: s.status,
              version: s.version,
            })),

            departments: departments.map(d => ({
              id: hex(d._id),
              status: d.status,
              version: d.version,
            })),
          };
        },
        {
          readPreference: 'primary',
          readConcern: { level: 'snapshot' },
        },
      );

      if (!result) {
        throw new CatalogError(
          'CATALOG_STORAGE_NOT_READY',
          'Không thể đọc Catalog Snapshot',
        );
      }

      return result;
    } finally {
      await session.endSession();
    }
  }
}
