import { Buffer } from 'node:buffer';
import { ClinicalError } from '../errors/clinical.error.js';
import type { ClinicalContext, ClinicalContextPort } from '../ports/clinical-context.port.js';
import type {
  ClinicalHistoryRepository,
  HistoryPosition,
} from '../ports/clinical-history.repository.js';
import { id, object } from '../validation/clinical-input.js';
import { parseHistoryQuery } from '../validation/clinical-history-input.js';

// This is a pagination position, never an authorization credential.
function encodeCursor(context: ClinicalContext, position: HistoryPosition): string {
  return Buffer.from(
    JSON.stringify({
      v: 1,
      facilityId: context.actor.facilityId,
      patientId: context.visit.patientId,
      contextVisitId: context.visit.id,
      ...position,
    }),
  ).toString('base64url');
}
function decodeCursor(value: string | null, context: ClinicalContext): HistoryPosition | null {
  if (value === null) return null;
  try {
    const bytes = Buffer.from(value, 'base64url');
    if (bytes.toString('base64url') !== value) throw Error('Noncanonical cursor');
    const q = object(JSON.parse(bytes.toString('utf8')) as unknown, [
      'v',
      'facilityId',
      'patientId',
      'contextVisitId',
      'signedAt',
      'recordId',
    ]);
    if (
      q.v !== 1 ||
      q.facilityId !== context.actor.facilityId ||
      q.patientId !== context.visit.patientId ||
      q.contextVisitId !== context.visit.id ||
      typeof q.signedAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(q.signedAt) ||
      new Date(q.signedAt).toISOString() !== q.signedAt
    )
      throw Error('Invalid cursor');
    return { signedAt: q.signedAt, recordId: id(q.recordId) };
  } catch {
    throw new ClinicalError('INVALID_INPUT', 'cursor không hợp lệ hoặc không thuộc lượt khám này');
  }
}
export class ClinicalHistoryUseCases {
  constructor(
    private readonly contexts: ClinicalContextPort,
    private readonly history: ClinicalHistoryRepository,
  ) {}

  private async context(token: string, visitId: unknown): Promise<ClinicalContext> {
    const context = await this.contexts.resolve(token, id(visitId), 'HISTORY_READ');
    if (
      context.actor.facilityId !== context.visit.facilityId ||
      context.actor.staffId !== context.visit.doctorId
    )
      throw new ClinicalError('VISIT_NOT_FOUND', 'Không tìm thấy lượt khám được phân công');
    if (!['IN_EXAMINATION', 'WAITING_RESULTS', 'CLINICALLY_COMPLETED', 'CLOSED'].includes(context.visit.status))
      throw new ClinicalError(
        'INVALID_VISIT_STATE',
        'Lượt khám chưa ở trạng thái cho phép xem bệnh sử',
      );
    return context;
  }
  async list(token: string, visitId: unknown, query: unknown, correlationId: string) {
    const parsed = parseHistoryQuery(query);
    const context = await this.context(token, visitId);
    const result = await this.history.list(
      context,
      { limit: parsed.limit, after: decodeCursor(parsed.cursor, context) },
      correlationId,
    );
    return {
      contextVisitId: context.visit.id,
      patientId: context.visit.patientId,
      facilityId: context.actor.facilityId,
      items: result.items,
      pagination: {
        limit: parsed.limit,
        hasMore: result.nextPosition !== null,
        nextCursor: result.nextPosition ? encodeCursor(context, result.nextPosition) : null,
      },
    };
  }
  async detail(
    token: string,
    visitId: unknown,
    recordId: unknown,
    query: unknown,
    correlationId: string,
  ) {
    object(query, []);
    const key = id(recordId);
    const context = await this.context(token, visitId);
    return {
      contextVisitId: context.visit.id,
      signedVersion: await this.history.detail(context, key, correlationId),
    };
  }
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
