import { createHash } from 'node:crypto';
import type { CatalogAuthorizationPort } from '../ports/catalog-authorization.port.js';
import type { JourneyRequestRepository, JourneyRequestRecord } from '../ports/journey-request.repository.js';
import { CatalogError } from '../errors/catalog.error.js';
import { ownDoctorId, assertAssignedDoctor } from './front-desk-scope.js';
import { isValidJourneySpecialtyCount, mergeJourneySpecialties } from '../../domain/journey/journey-request.policy.js';

const ID = /^[0-9a-f]{24}$/i;
type RequestInput = { requestedSpecialtyIds: string[]; notes: string };

export function parseJourneyVisitId(value: unknown): string {
  if (typeof value !== 'string' || !ID.test(value)) {
    throw new CatalogError('INVALID_INPUT', 'visitId không hợp lệ');
  }
  return value.toLowerCase();
}

function parseInput(raw: unknown): RequestInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new CatalogError('INVALID_INPUT', 'Body phải là JSON object');
  const body = raw as Record<string, unknown>;
  if (Object.keys(body).some(key => !['requestedSpecialtyIds', 'notes'].includes(key)))
    throw new CatalogError('INVALID_INPUT', 'Body có trường không được hỗ trợ');
  const list = body.requestedSpecialtyIds;
  if (!Array.isArray(list) || list.length < 1 || list.length > 6 ||
      !list.every(value => typeof value === 'string' && ID.test(value)))
    throw new CatalogError('INVALID_INPUT', 'Chọn từ 1 đến 6 chuyên khoa hợp lệ');
  if (body.notes !== undefined && typeof body.notes !== 'string')
    throw new CatalogError('INVALID_INPUT', 'Ghi chú không hợp lệ');
  const notes = (body.notes as string | undefined ?? '').trim();
  if (notes.length > 500) throw new CatalogError('INVALID_INPUT', 'Ghi chú tối đa 500 ký tự');
  const ids = (list as string[]).map(value => value.toLowerCase());
  if (new Set(ids).size !== ids.length)
    throw new CatalogError('INVALID_INPUT', 'Danh sách chuyên khoa bị trùng');
  return { requestedSpecialtyIds: ids, notes };
}

export type JourneyRequestView = Pick<JourneyRequestRecord,
  'id' | 'visitId' | 'patientId' | 'serviceDate' | 'primarySpecialtyId' |
  'requestedSpecialtyIds' | 'notes' | 'status' | 'clinicalOrdersApproved' | 'source' | 'createdAt'>;
function view(row: JourneyRequestRecord): JourneyRequestView {
  return {
    id: row.id, visitId: row.visitId, patientId: row.patientId,
    serviceDate: row.serviceDate, primarySpecialtyId: row.primarySpecialtyId,
    requestedSpecialtyIds: row.requestedSpecialtyIds, notes: row.notes,
    status: row.status, clinicalOrdersApproved: row.clinicalOrdersApproved,
    source: row.source, createdAt: row.createdAt,
  };
}

/** Existing D1 API contract stays unchanged. No MongoDB and no cross-service reads. */
export class JourneyRequestUseCases {
  constructor(
    private readonly authorization: CatalogAuthorizationPort,
    private readonly requests: JourneyRequestRepository,
  ) {}

  async read(token: string, rawVisitId: unknown): Promise<JourneyRequestView> {
    const actor = await this.authorization.authorize(token, 'vis.visit.read');
    const visitId = parseJourneyVisitId(rawVisitId);
    const record = await this.requests.find(actor.facilityId, visitId, ownDoctorId(actor));
    if (!record) throw new CatalogError('CATALOG_NOT_FOUND', 'Visit chưa có yêu cầu hành trình');
    return view(record);
  }

  async register(token: string, rawVisitId: unknown, rawBody: unknown, correlationId: string): Promise<{data: JourneyRequestView; replayed: boolean}> {
    const actor = await this.authorization.authorize(token, 'apt.appointment.check-in');
    const visitId = parseJourneyVisitId(rawVisitId);
    const input = parseInput(rawBody);
    return this.requests.transaction(actor, async tx => {
      const visit = await tx.findVisit(visitId);
      if (!visit) throw new CatalogError('VISIT_NOT_FOUND', 'Lượt khám không tồn tại');
      assertAssignedDoctor(actor,visit.assignedDoctorId);
      if (!ID.test(visit.patientId) || !ID.test(visit.primarySpecialtyId) ||
          !ID.test(visit.assignedDoctorId) || !visit.assignedRoomId || !ID.test(visit.assignedRoomId))
        throw new CatalogError('VISIT_DATA_INCONSISTENT', 'Visit thiếu thông tin bác sĩ/chuyên khoa/phòng');
      const ids = mergeJourneySpecialties(visit.primarySpecialtyId, input.requestedSpecialtyIds);
      if (!isValidJourneySpecialtyCount(ids.length))
        throw new CatalogError('INVALID_INPUT', 'Cần tối thiểu 2 và tối đa 6 chuyên khoa khác nhau');
      // EXACT D1 stable hash: do not break replay of records already saved by Reception.
      const requestHash = createHash('sha256').update(JSON.stringify([visitId, ids, input.notes])).digest('hex');
      const existing = await tx.findExisting(visitId);
      if (existing) {
        if (existing.requestHash !== requestHash)
          throw new CatalogError('IDEMPOTENCY_CONFLICT', 'Visit đã có yêu cầu khác; chưa hỗ trợ sửa yêu cầu');
        return { data: view(existing), replayed: true };
      }
      if (visit.mode !== 'IN_PERSON' || visit.status !== 'WAITING')
        throw new CatalogError('INVALID_VISIT_STATE', 'Chỉ ghi nhận sau check-in khi Visit đang WAITING');
      if (!await tx.hasWaitingPrimaryQueue(visit))
        throw new CatalogError('QUEUE_DATA_INCONSISTENT', 'Queue ban đầu chưa ở trạng thái WAITING');
      const activeIds = await tx.findActiveSpecialtyIds(ids);
      if (activeIds.length !== ids.length || ids.some(id => !activeIds.includes(id)))
        throw new CatalogError('INVALID_REFERENCE', 'Có chuyên khoa/khoa không hoạt động hoặc khác cơ sở');
      const saved = await tx.insertAndAudit({ visit, specialtyIds: ids, notes: input.notes, requestHash, correlationId });
      return { data: view(saved), replayed: false };
    });
  }
}
