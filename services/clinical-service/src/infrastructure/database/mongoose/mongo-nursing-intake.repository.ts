import { createHash } from 'node:crypto';
import {hasCancellationFence} from '../../visit-cancellation.js';
import { Types, type Connection } from 'mongoose';

import { ClinicalError } from '../../../application/errors/clinical.error.js';

import type {
  NursingContext,
  NursingContent,
  NursingIntakeInput,
  NursingIntakeRepository,
  NursingIntakeView,
  IntakeState,
} from '../../../application/ports/nursing-intake.port.js';

type IntakeDoc = {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  visitId: Types.ObjectId;
  patientId: Types.ObjectId;
  version: number;
  status: IntakeState;
  content: NursingContent;
  recordedBy: Types.ObjectId;
  completedBy: Types.ObjectId | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type Receipt = {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  actorAccountId: Types.ObjectId;
  idempotencyKey: string;
  requestHash: string;
  result: NursingIntakeView;
};

function view(d: IntakeDoc): NursingIntakeView {
  return {
    id: d._id.toHexString(),
    visitId: d.visitId.toHexString(),
    version: d.version,
    status: d.status,
    content: d.content,
    recordedBy: d.recordedBy.toHexString(),
    completedAt: d.completedAt?.toISOString() ?? null,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
  };
}

export class MongoNursingIntakeRepository
  implements NursingIntakeRepository {
  constructor(
    private readonly connection: Connection,
  ) {}

  private db() {
    const db = this.connection.db;

    if (!db || db.databaseName !== 'shms_clinical') {
      throw new ClinicalError(
        'CLINICAL_UNAVAILABLE',
        'Clinical DB chưa sẵn sàng',
      );
    }

    return db;
  }

  async find(
    c: NursingContext,
  ): Promise<NursingIntakeView | null> {
    const row = await this.db()
      .collection<IntakeDoc>('nursing_intakes')
      .findOne({
        facilityId: new Types.ObjectId(c.actor.facilityId),
        visitId: new Types.ObjectId(c.visit.id),
        patientId: new Types.ObjectId(c.visit.patientId),
      });

    return row ? view(row) : null;
  }

  async write(
    c: NursingContext,
    input: NursingIntakeInput,
    key: string,
    correlationId: string,
  ) {
    const db = this.db();

    const facilityId = new Types.ObjectId(c.actor.facilityId);
    const visitId = new Types.ObjectId(c.visit.id);
    const patientId = new Types.ObjectId(c.visit.patientId);
    const accountId = new Types.ObjectId(c.actor.accountId);
    const staffId = new Types.ObjectId(c.actor.staffId);

    const reqHash = createHash('sha256')
      .update(JSON.stringify([c.visit.id, input]))
      .digest('hex');

    const receiptKey = {
      facilityId,
      actorAccountId: accountId,
      idempotencyKey: key,
    };

    try {
      return await this.connection.transaction(async (session) => {
        if(await hasCancellationFence(db,session,c.actor.facilityId,c.visit.id))throw new ClinicalError('INVALID_RECORD_STATE','Lượt khám đã hủy, không thể lưu tiếp nhận điều dưỡng');
        const receipts =
          db.collection<Receipt>('nursing_intake_requests');

        const old = await receipts.findOne(
          receiptKey,
          { session },
        );

        if (old) {
          if (old.requestHash !== reqHash) {
            throw new ClinicalError(
              'IDEMPOTENCY_CONFLICT',
              'Key dùng cho nội dung khác',
            );
          }

          return {
            data: old.result,
            replayed: true,
          };
        }

        const collection =
          db.collection<IntakeDoc>('nursing_intakes');

        const row = await collection.findOne(
          { facilityId, visitId },
          { session },
        );

        if (row && !row.patientId.equals(patientId)) {
          throw new ClinicalError(
            'VISIT_DATA_INCONSISTENT',
            'Lượt khám và tiếp nhận không khớp',
          );
        }

        if ((row?.version ?? 0) !== input.expectedVersion) {
          throw new ClinicalError(
            'VERSION_CONFLICT',
            'Có thay đổi mới; tải lại',
          );
        }

        if (row?.status === 'COMPLETED') {
          throw new ClinicalError(
            'INVALID_RECORD_STATE',
            'Phiếu điều dưỡng đã hoàn tất; không tự sửa lại',
          );
        }

        const now = new Date();

        const next: IntakeDoc = {
          _id: row?._id ?? new Types.ObjectId(),
          facilityId,
          visitId,
          patientId,
          version: input.expectedVersion + 1,
          status: input.status,
          content: input.content,
          recordedBy: staffId,
          completedBy:
            input.status === 'COMPLETED' ? staffId : null,
          completedAt:
            input.status === 'COMPLETED' ? now : null,
          createdAt: row?.createdAt ?? now,
          updatedAt: now,
        };

        if (row) {
          const result = await collection.replaceOne(
            {
              _id: row._id,
              version: input.expectedVersion,
              status: 'IN_PROGRESS',
            },
            next,
            { session },
          );

          if (result.modifiedCount !== 1) {
            throw new ClinicalError(
              'VERSION_CONFLICT',
              'Phiếu đã thay đổi',
            );
          }
        } else {
          await collection.insertOne(next, { session });
        }

        await db.collection('audit_events').insertOne(
          {
            _id: new Types.ObjectId(),
            facilityId,
            actorId: accountId,
            actorRoleSnapshot: 'NURSE',
            action:
              input.status === 'COMPLETED'
                ? 'NURSING_INTAKE_COMPLETED'
                : 'NURSING_INTAKE_SAVED',
            targetType: 'NURSING_INTAKE',
            targetId: next._id.toHexString(),
            outcome: 'SUCCESS',
            reason: null,
            correlationId,
            occurredAt: now,
            createdAt: now,
            metadata: {
              visitId: c.visit.id,
              staffId: c.actor.staffId,
              version: next.version,
            },
          },
          { session },
        );

        const result = view(next);

        await receipts.insertOne(
          {
            _id: new Types.ObjectId(),
            ...receiptKey,
            requestHash: reqHash,
            result,
          },
          { session },
        );

        return {
          data: result,
          replayed: false,
        };
      });
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 11000
      ) {
        throw new ClinicalError(
          'VERSION_CONFLICT',
          'Phiếu đã được cập nhật, vui lòng tải lại',
        );
      }

      throw error;
    }
  }
}