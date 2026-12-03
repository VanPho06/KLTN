import { Types, type ClientSession, type mongo } from 'mongoose';
import type { CancellationRow } from './diagnostic-cancellation.js';
import { parseProof, sameCommand, cancellationId, proofMatches } from '../../../domain/diagnostic-cancellation.contract.js';
import { parseDiagnosticSnapshot, diagnosticContentHash } from '@shms/diagnostic-events';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import type { DiagnosticOrderView } from '../../../application/ports/diagnostic-issue.repository.js';
import {
  DiagnosticOrderModel,
  type DiagnosticOrderDocument,
} from './models/diagnostic-order.model.js';
import {
  isDiagnosticItemResolved
} from '../../../domain/diagnostic-result-completion.policy.js';

import type {
  DiagnosticResultProjectionDocument
} from './models/diagnostic-result-projection.document.js';
export async function diagnosticOrderView(
  o: DiagnosticOrderDocument,
  c: ClinicalContext,
): Promise<DiagnosticOrderView> {
  try {
    const s = parseDiagnosticSnapshot(o.snapshot);
    for (const v of [
      o._id,
      o.facilityId,
      o.visitId,
      o.patientId,
      o.clinicalRecordId,
      o.sourceDraftId,
    ])
      if (!(v instanceof Types.ObjectId)) throw Error('id');
    if (
      !o._id.equals(s.orderId) ||
      !o.facilityId.equals(c.actor.facilityId) ||
      !o.facilityId.equals(s.facilityId) ||
      !o.visitId.equals(c.visit.id) ||
      !o.visitId.equals(s.visitId) ||
      !o.patientId.equals(c.visit.patientId) ||
      !o.patientId.equals(s.patientId) ||
      !o.clinicalRecordId.equals(s.clinicalRecordId) ||
      !o.sourceDraftId.equals(s.sourceDraftId) ||
      o.sourceDraftVersion !== s.sourceDraftVersion ||
      o.status !== 'ISSUED' ||
      o.version !== 0 ||
      o.contentHash !== diagnosticContentHash(s) ||
      !(o.issuedAt instanceof Date) ||
      !(o.createdAt instanceof Date) ||
      o.issuedAt.toISOString() !== s.issuedAt ||
      o.createdAt.getTime() !== o.issuedAt.getTime() ||
      typeof o.reason !== 'string' ||
      !o.reason.trim() ||
      o.reason.length > 1000 ||
      /[\u0000-\u001f\u007f]/.test(o.reason)
    )
      throw Error('inconsistent');
    await new DiagnosticOrderModel(o).validate();
    return {
      ...s,
      status: 'ISSUED',
      version: 0,
      eventId: o.eventId,
      contentHash: o.contentHash,
      reason: o.reason,
    };
  } catch {
    throw new ClinicalError('DIAGNOSTIC_DATA_INCONSISTENT', 'Chỉ định phát hành không hợp lệ');
  }
}
export async function pendingDiagnosticOrderCount(
  db: mongo.Db,
  c: ClinicalContext,
  recordId: string,
  session?: ClientSession,
  releaseOnly=false,
): Promise<number> {
  const facilityId = new Types.ObjectId(
    c.actor.facilityId
  );

  const visitId = new Types.ObjectId(c.visit.id);

  const options = {
    ...(session ? { session } : {}),
    maxTimeMS: 2000
  };

  const orders = await db
    .collection<DiagnosticOrderDocument>(
      'diagnostic_orders'
    )
    .find({ facilityId, visitId }, options)
    .limit(501)
    .toArray();

  if (orders.length > 500) {
    throw new ClinicalError(
      'DIAGNOSTIC_DATA_INCONSISTENT',
      'Vượt giới hạn chỉ định cần đối chiếu'
    );
  }

  let pendingCount = 0;

  for (const order of orders) {
    // Giữ nguyên việc xác minh snapshot chỉ định.
    const view = await diagnosticOrderView(order, c);

    if (view.clinicalRecordId !== recordId || (releaseOnly && view.doctorId!==c.actor.staffId)) {
      throw new ClinicalError(
        'DIAGNOSTIC_DATA_INCONSISTENT',
        'Chỉ định sai phiếu khám'
      );
    }

    const projections = await db
      .collection<DiagnosticResultProjectionDocument>(
        'diagnostic_result_projections'
      )
      .find(
        {
          facilityId,
          visitId,
          orderId: order._id,
          patientId: order.patientId,
          doctorId: new Types.ObjectId(view.doctorId)
        },
        options
      )
      .limit(view.items.length + 1)
      .toArray();

    const byItemId = new Map(
      projections.map(p => [p.orderItemId, p])
    );

    if (byItemId.size !== projections.length) {
      throw new ClinicalError(
        'DIAGNOSTIC_DATA_INCONSISTENT',
        'Có kết quả CLS trùng item'
      );
    }

    const validItemIds = new Set(
      view.items.map(item => item.itemId)
    );

    if (
      projections.some(
        p => !validItemIds.has(p.orderItemId)
      )
    ) {
      throw new ClinicalError(
        'DIAGNOSTIC_DATA_INCONSISTENT',
        'Kết quả không thuộc chỉ định'
      );
    }

    const cancelled = await db.collection<CancellationRow>('diagnostic_cancellations').find({facilityId,visitId,orderId:order._id,patientId:order.patientId,status:'CANCELLED'},options).limit(view.items.length+1).toArray();
    const cancelledItems=new Set<string>();
    for(const row of cancelled){
      try{const p=parseProof(row.proof);const item=view.items.find(i=>i.itemId===row.orderItemId);
        if(!item||cancelledItems.has(row.orderItemId)||byItemId.has(row.orderItemId)||!sameCommand(row.command,p)||p.facilityId!==c.actor.facilityId||p.visitId!==c.visit.id||p.patientId!==view.patientId||p.orderId!==view.orderId||p.orderItemId!==item.itemId||p.serviceId!==item.serviceId||p.doctorId!==view.doctorId||row._id.toHexString()!==cancellationId(p.facilityId,p.orderId,p.orderItemId)||!proofMatches(p,process.env.DIAGNOSTIC_CANCEL_PROOF_KEY,row.mac))throw Error('binding');
        cancelledItems.add(item.itemId);
      }catch{throw new ClinicalError('DIAGNOSTIC_DATA_INCONSISTENT','Bằng chứng hủy CLS không hợp lệ hoặc mâu thuẫn kết quả');}
    }
    const allResolved = view.items.every(item => {
      if(cancelledItems.has(item.itemId))return true;
      const result = byItemId.get(item.itemId);

      if (!result) {
        return false;
      }

      if (
        result.resultType !== item.serviceSnapshot.serviceType ||
        !/^[a-f0-9]{24}$/.test(result.resultVersionId) ||
        !/^[a-f0-9]{64}$/.test(result.contentHash) ||
        !(result.releasedAt instanceof Date) ||
        !Number.isFinite(result.releasedAt.getTime())
      ) {
        throw new ClinicalError(
          'DIAGNOSTIC_DATA_INCONSISTENT',
          'Dữ liệu kết quả CLS không hợp lệ'
        );
      }

      const ack = result.doctorAcknowledgedAt;

      if (
        ack !== null &&
        (
          !(ack instanceof Date) ||
          !Number.isFinite(ack.getTime()) ||
          ack < result.releasedAt ||
          result.doctorAcknowledgedBy?.toHexString()
            !== view.doctorId
        )
      ) {
        throw new ClinicalError(
          'DIAGNOSTIC_DATA_INCONSISTENT',
          'Xác nhận kết quả CLS không hợp lệ'
        );
      }

      if(releaseOnly)return result.status==='RELEASED'&&Number.isSafeInteger(result.versionNumber)&&result.versionNumber>=1&&typeof result.criticalFlag==='boolean';
      return isDiagnosticItemResolved({
        status: result.status,
        versionNumber: result.versionNumber,
        criticalFlag: result.criticalFlag,
        doctorAcknowledgedAt:
          ack?.toISOString() ?? null
      });
    });

    if (!allResolved) {
      pendingCount += 1;
    }
  }

  return pendingCount;
}
// SHMS Clinical Pause Resume patch: v1
