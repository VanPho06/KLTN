import { resultEntity } from '../mappers/diagnostic-result.mapper.js';
import type { DiagnosticResultDocument } from '../models/diagnostic-result.document.js';
import type { DiagnosticTaskDocument } from '../models/diagnostic-task.document.js';
import { ObjectId, type ClientSession } from 'mongodb';
import { randomUUID } from 'node:crypto';
import type { Actor } from '../../../../application/dto/actor.dto.js';
import type { ResultContent } from '../../../../domain/value-objects/result-content.vo.js';
import type { DraftResultInput } from '../../../../application/dto/result.dto.js';
import { AppError, oid, int, obj, str, hash, hex, N, now, scope, transaction, col, audit, requireRow, type D } from '../connection.js';
import { getStoredTask } from './mongo-task.repository.js';
import { taskView } from '../mappers/diagnostic-task.mapper.js';
import { RESULT_EVENT_TYPE, RESULT_ACK_TYPE, resultBytes, resultEventBytes, type ReleasedResultEvent, type AcknowledgedResultEvent } from '@shms/diagnostic-events/result';
export async function saveDraft(a: Actor, id: string, input: DraftResultInput) {
    const b = input, expectedVersion = input.expectedVersion, content = input.content;
    const criticalFlag = b.criticalFlag === true;
    if (typeof b.criticalFlag !== 'boolean')
        throw new AppError('INVALID_INPUT', 'criticalFlag phải boolean', 400);
    if (!Array.isArray(b.attachmentIds) || b.attachmentIds.length > 20 || new Set(b.attachmentIds).size !== b.attachmentIds.length)
        throw new AppError('INVALID_INPUT', 'attachmentIds không hợp lệ', 400);
    return transaction(async (s) => {
        const t = await getStoredTask(s, a, id);
        if (t.status !== 'IN_PROGRESS' || t.version !== expectedVersion)
            throw new AppError('VERSION_CONFLICT', 'Chỉ lưu kết quả khi đang thực hiện', 409);
        if (!t.assignedTo?.equals(N(a.staffId)))
            throw new AppError('FORBIDDEN', 'Không phải người thực hiện', 403);
        const ids = b.attachmentIds.map((v: unknown) => oid(v));
        for (const assetId of ids) {
            const asset = await col('file_assets').findOne({ ...scope(a), _id: assetId, taskId: t._id, status: 'READY' }, { session: s });
            if (!asset)
                throw new AppError('ATTACHMENT_NOT_READY', 'Tệp chưa sẵn sàng', 409);
        }
        let result = await col('diagnostic_results').findOne({ ...scope(a), taskId: t._id }, { session: s });
        if (b.expectedResultVersion!==undefined && (result?.version??null)!==b.expectedResultVersion) throw new AppError('VERSION_CONFLICT','Bản nháp đã thay đổi. Tải lại và đối chiếu trước khi lưu.',409);
        if (!result) {
            result = { _id: new ObjectId(), ...scope(a), taskId: t._id, orderId: t.orderId, orderItemId: t.orderItemId, visitId: t.visitId, patientId: t.patientId, status: 'DRAFT', contentDraft: content, attachmentIds: ids, criticalFlag, latestVersionId: null, releasedAt: null, releasedBy: null, doctorAcknowledgedAt: null, doctorAcknowledgedBy: null, version: 0, createdAt: now(), updatedAt: now() };
            await col('diagnostic_results').insertOne(result, { session: s });
        }
        else {
            resultEntity(result as unknown as DiagnosticResultDocument).assertEditable();
            const updated=await col('diagnostic_results').updateOne({ _id: result._id, version: result.version, status:'DRAFT' }, { $set: { contentDraft: content, attachmentIds: ids, criticalFlag, updatedAt: now() }, $inc: { version: 1 } }, { session: s });
            if(updated.modifiedCount!==1)throw new AppError('VERSION_CONFLICT','Bản nháp đã thay đổi',409);
            result={...result,version:result.version+1};
        }
        await audit(s, a, 'DIAGNOSTIC_RESULT_DRAFT_SAVED', id);
        return { resultId: hex(result._id), resultVersion:result.version, content, criticalFlag, attachmentIds:ids.map(hex) };
    });
}
export async function finalize(a: Actor, id: string, version: number, expectedResultVersion?:number) {
    return transaction(async (s) => {
        const t = await getStoredTask(s, a, id); if (t.status !== 'IN_PROGRESS' || t.version !== version)
            throw new AppError('VERSION_CONFLICT', 'Tác vụ không còn IN_PROGRESS'); if (!t.assignedTo?.equals(N(a.staffId)))
            throw new AppError('FORBIDDEN', 'Không phải người thực hiện', 403); const r = requireRow(await col('diagnostic_results').findOne({ ...scope(a), taskId: t._id }, { session: s }), 'RESULT_NOT_FOUND'); if (r.status !== 'DRAFT' || !r.contentDraft)
            throw new AppError('RESULT_NOT_READY', 'Cần lưu nháp kết quả trước');
        if(expectedResultVersion!==undefined&&r.version!==expectedResultVersion)throw new AppError('VERSION_CONFLICT','Bản nháp đã thay đổi trước khi hoàn thiện',409);
        const v = {
            _id: new ObjectId(),
            ...scope(a),
            resultId: r._id,
            versionNumber: 1,
            resultType: t.serviceSnapshot.serviceType,
            content: r.contentDraft,
            attachmentIds: r.attachmentIds,
            finalizedBy: N(a.staffId),
            finalizedAt: now(),
            releasedBy: null,
            releasedAt: null,
            amendmentOfVersionId: null,
            amendmentReason: null,
            contentHash: hash({ content: r.contentDraft, attachmentIds: r.attachmentIds.map(hex) }),
            createdAt: now()
        };
        await col('result_versions').insertOne(v, { session: s });
        await col('diagnostic_results').updateOne(
            { _id: r._id, status: 'DRAFT', version: r.version },
            {
                $set: { status: 'FINALIZED', latestVersionId: v._id, updatedAt: now() },
                $inc: { version: 1 }
            },
            { session: s });
        const tAfter = await col<DiagnosticTaskDocument>('diagnostic_tasks').findOneAndUpdate({ _id: t._id, version, status: 'IN_PROGRESS' }, { $set: { status: 'RESULT_READY', performedAt: now(), updatedAt: now() }, $inc: { version: 1 } }, { session: s, returnDocument: 'after' });
        const runtimeUpdate = await col(
            'room_runtime'
        ).updateOne(
            {
                ...scope(a),
                roomId: t.roomId,
                activeCount: { $gt: 0 }
            },
            {
                $inc: { activeCount: -1 },
                $set: { updatedAt: now() }
            },
            {
                session: s
            }
        );

        if (runtimeUpdate.modifiedCount !== 1) {
            throw new AppError(
                'ROOM_RUNTIME_INCONSISTENT',
                'Dữ liệu chiếm dụng phòng không nhất quán',
                409
            );
        }
        await audit(s, a, 'DIAGNOSTIC_RESULT_FINALIZED', id); return taskView(requireRow(tAfter));
    });
}
async function publishReleased(s: ClientSession, a: Actor, t: D, r: D, v: D, correlationId: string) { const order = requireRow(await col('diagnostic_orders').findOne({ ...scope(a), _id: t.orderId }, { session: s })); const at = now(); const event: ReleasedResultEvent = { eventId: randomUUID(), eventType: RESULT_EVENT_TYPE, schemaVersion: 'v1', producerService: 'diagnostics-service', aggregateType: 'DIAGNOSTIC_RESULT', aggregateId: r._id.toHexString(), correlationId, occurredAt: at.toISOString(), payload: { facilityId: a.facilityId, orderId: order._id.toHexString(), orderItemId: t.orderItemId, visitId: t.visitId.toHexString(), patientId: t.patientId.toHexString(), doctorId: order.doctorId.toHexString(), resultId: r._id.toHexString(), resultVersionId: v._id.toHexString(), versionNumber: v.versionNumber, resultType: v.resultType, releasedAt: at.toISOString(), criticalFlag: r.criticalFlag === true, contentHash: v.contentHash, conclusion: v.content.conclusion } }; resultBytes(event); await col('outbox_events').insertOne({ _id: new ObjectId(), facilityId: N(a.facilityId), eventId: event.eventId, event, status: 'PENDING', attempts: 0, nextAttemptAt: at, createdAt: at, updatedAt: at }, { session: s }); }
export async function release(a: Actor, id: string, version: number) {
    return transaction(async (s) => {
        const t = await getStoredTask(s, a, id); if (t.status !== 'RESULT_READY' || t.version !== version)
            throw new AppError('VERSION_CONFLICT', 'Tác vụ chưa sẵn sàng công bố'); const r = requireRow(await col('diagnostic_results').findOne({ ...scope(a), taskId: t._id, status: 'FINALIZED' }, { session: s })); const v = requireRow(await col('result_versions').findOne({ ...scope(a), _id: r.latestVersionId, resultId: r._id }, { session: s })); const at = now(); const released = { ...v, _id: new ObjectId(), versionNumber: v.versionNumber + 1, finalizedAt: at, releasedAt: at, releasedBy: N(a.staffId), createdAt: at }; await col('result_versions').insertOne(released, { session: s }); const upd = await col('diagnostic_results').updateOne({ _id: r._id, status: 'FINALIZED', version: r.version }, { $set: { status: 'RELEASED', latestVersionId: released._id, releasedAt: at, releasedBy: N(a.staffId), updatedAt: at }, $inc: { version: 1 } }, { session: s }); if (upd.modifiedCount !== 1)
            throw new AppError('VERSION_CONFLICT', 'Kết quả thay đổi'); const next = await col('diagnostic_tasks').findOneAndUpdate({ _id: t._id, version: t.version, status: 'RESULT_READY' }, { $set: { status: 'RELEASED', releasedAt: at, updatedAt: at }, $inc: { version: 1 } }, { session: s, returnDocument: 'after' }); await publishReleased(s, a, t, r, released, randomUUID()); const open = await col('diagnostic_tasks').countDocuments({ ...scope(a), orderId: t.orderId, status: { $nin: ['RELEASED','CANCELLED'] } }, { session: s }); await col('diagnostic_orders').updateOne({ _id: t.orderId }, { $set: { status: open === 0 ? 'COMPLETED' : 'PARTIALLY_COMPLETED', updatedAt: at }, $inc: { version: 1 } }, { session: s }); await audit(s, a, 'DIAGNOSTIC_RESULT_RELEASED', id); return taskView(requireRow(next) as unknown as DiagnosticTaskDocument);
    });
}
export async function amend(a: Actor, id: string, expectedVersion: number, reason: string, content: ResultContent) {
    return transaction(async (s) => {
        const t = await getStoredTask(s, a, id); if (t.status !== 'RELEASED')
            throw new AppError('RESULT_NOT_RELEASED', 'Chỉ đính chính kết quả đã công bố'); const r = requireRow(await col('diagnostic_results').findOne({ ...scope(a), taskId: t._id }, { session: s })); resultEntity(r as unknown as DiagnosticResultDocument).assertAmendable(expectedVersion); const last = requireRow(await col('result_versions').findOne({ _id: r.latestVersionId }, { session: s })); const at = now(); const next = { _id: new ObjectId(), ...scope(a), resultId: r._id, versionNumber: last.versionNumber + 1, resultType: last.resultType, content, attachmentIds: last.attachmentIds, finalizedBy: N(a.staffId), finalizedAt: at, releasedBy: N(a.staffId), releasedAt: at, amendmentOfVersionId: last._id, amendmentReason: reason, contentHash: hash({ content, attachmentIds: last.attachmentIds.map(hex) }), createdAt: at }; await col('result_versions').insertOne(next, { session: s }); await col('diagnostic_results').updateOne({ _id: r._id, version: r.version }, { $set: { latestVersionId: next._id, status: 'AMENDED', releasedAt: at, releasedBy: N(a.staffId), doctorAcknowledgedAt: null, doctorAcknowledgedBy: null, updatedAt: at }, $inc: { version: 1 } }, { session: s }); await publishReleased(s, a, t, r, next, randomUUID()); await audit(s, a, 'DIAGNOSTIC_RESULT_AMENDED', id, { reason }); return { versionNumber: next.versionNumber, resultVersionId: hex(next._id) };
    });
}
export async function doctorProgress(a:Actor,visitId:string){
    const f={...scope(a),visitId:oid(visitId),doctorId:N(a.staffId)};
    const orders=await col('diagnostic_orders').find(f).project({_id:1}).limit(501).toArray();
    if(orders.length>500)throw new AppError('INVALID_INPUT','Quá nhiều chỉ định trong một lượt; cần phân trang',400);
    const tasks=await col('diagnostic_tasks').find({...f,orderId:{$in:orders.map(o=>o._id)}}).sort({createdAt:1,_id:1}).limit(501).toArray();
    if(tasks.length>500)throw new AppError('INVALID_INPUT','Quá nhiều tác vụ trong một lượt; cần phân trang',400);
    return tasks.map(t=>({taskId:hex(t._id),orderId:hex(t.orderId),orderItemId:t.orderItemId,serviceName:t.serviceSnapshot.name,serviceCode:t.serviceSnapshot.serviceCode,status:t.status,requiresPayment:t.requiresPayment,paymentStatus:t.paymentStatus,acceptedAt:t.acceptedAt??null,startedAt:t.startedAt??null,releasedAt:t.releasedAt??null,cancellationReason:t.status==='CANCELLED'?t.cancellationProof?.reason??null:null}));
}
export async function doctorRead(a: Actor, visitId: string) {
    const orders = await col('diagnostic_orders').find({ ...scope(a), visitId: oid(visitId), doctorId: N(a.staffId) }).toArray(); const orderIds = orders.map(x => x._id); if (!orderIds.length)
        return []; const rows = await col('diagnostic_results').find({ ...scope(a), orderId: { $in: orderIds }, status: { $in: ['RELEASED', 'AMENDED'] } }).toArray(); const output: unknown[] = []; for (const r of rows) {
            const v = await col('result_versions').findOne({ _id: r.latestVersionId, facilityId: N(a.facilityId) });
            if (v)
                output.push({ resultId: hex(r._id), taskId: hex(r.taskId), orderId: hex(r.orderId), status: r.status, criticalFlag: r.criticalFlag, doctorAcknowledgedAt: r.doctorAcknowledgedAt, versionNumber: v.versionNumber, resultVersion: r.version, content: v.content, attachmentIds: (v.attachmentIds ?? []).map(hex), releasedAt: v.releasedAt });
        } return output;
}
export async function acknowledge(a: Actor, id: string, version: number) {
    return transaction(async (s) => {
        const r = requireRow(await col('diagnostic_results').findOne({ ...scope(a), _id: oid(id) }, { session: s }));
        const order = requireRow(await col('diagnostic_orders').findOne({ ...scope(a), _id: r.orderId, doctorId: N(a.staffId) }, { session: s }), 'FORBIDDEN_DOCTOR');
        resultEntity(r as unknown as DiagnosticResultDocument).assertAcknowledgeable(version);
        if (r.doctorAcknowledgedAt)
            return { acknowledgedAt: r.doctorAcknowledgedAt };
        const at = now();
        await col('diagnostic_results').updateOne({ _id: r._id, version: r.version }, { $set: { doctorAcknowledgedAt: at, doctorAcknowledgedBy: N(a.staffId), updatedAt: at }, $inc: { version: 1 } }, { session: s });
        const latest = requireRow(await col('result_versions').findOne({ _id: r.latestVersionId, facilityId: N(a.facilityId) }, { session: s }));
        const delivered = await col('outbox_events').findOne({ ...scope(a), 'event.eventType': RESULT_EVENT_TYPE, 'event.payload.resultId': r._id.toHexString(), 'event.payload.versionNumber': latest.versionNumber, status: 'PUBLISHED' }, { session: s });
        if (!delivered)
            throw new AppError('RESULT_NOT_DELIVERED', 'Chờ kết quả đồng bộ đến S3 trước khi xác nhận đã xem', 409);
        const event: AcknowledgedResultEvent = { eventId: randomUUID(), eventType: RESULT_ACK_TYPE, schemaVersion: 'v1', producerService: 'diagnostics-service', aggregateType: 'DIAGNOSTIC_RESULT', aggregateId: r._id.toHexString(), correlationId: randomUUID(), occurredAt: at.toISOString(), payload: { facilityId: a.facilityId, orderId: r.orderId.toHexString(), orderItemId: r.orderItemId, visitId: r.visitId.toHexString(), patientId: r.patientId.toHexString(), doctorId: order.doctorId.toHexString(), resultId: r._id.toHexString(), versionNumber: latest.versionNumber, acknowledgedAt: at.toISOString() } };
        resultEventBytes(event);
        await col('outbox_events').insertOne({ _id: new ObjectId(), facilityId: N(a.facilityId), eventId: event.eventId, event, status: 'PENDING', attempts: 0, nextAttemptAt: at, createdAt: at, updatedAt: at }, { session: s });
        await audit(s, a, 'DIAGNOSTIC_RESULT_ACKNOWLEDGED', id, { orderId: hex(order._id) });
        return { acknowledgedAt: at };
    });
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
