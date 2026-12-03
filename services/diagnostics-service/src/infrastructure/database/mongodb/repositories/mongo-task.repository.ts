import type {DiagnosticTaskDocument} from '../models/diagnostic-task.document.js';
import {ObjectId,type ClientSession} from 'mongodb';
import type {Actor} from '../../../../application/dto/actor.dto.js';
import {AppError,oid,int,obj,hex,N,now,scope,transaction,col,audit,requireRow,type D} from '../connection.js';
import {taskView} from '../mappers/diagnostic-task.mapper.js';
import {
  lockFacilityConfig
} from '../facility-config-guard.js';
export async function listTasks(a: Actor, query: Record<string, unknown>) { const filter: D = { ...scope(a) }; if (typeof query.status === 'string' && ['REQUESTED', 'ACCEPTED', 'IN_PROGRESS', 'RESULT_READY', 'RELEASED', 'CANCELLED'].includes(query.status))
    filter.status = query.status; if (typeof query.roomId === 'string')
    filter.roomId = oid(query.roomId); if (typeof query.visitId === 'string')
    filter.visitId = oid(query.visitId); const rows = await col('diagnostic_tasks').find(filter).sort({ createdAt: -1 }).limit(500).toArray(); return rows.map(d=>taskView(d as unknown as DiagnosticTaskDocument)); }

export async function taskDetail(a: Actor, id: string) { const r = requireRow(await col('diagnostic_tasks').findOne({ ...scope(a), _id: oid(id) })); const res = await col('diagnostic_results').findOne({ ...scope(a), taskId: r._id }); const versions = res ? await col('result_versions').find({ ...scope(a), resultId: res._id }).sort({ versionNumber: -1 }).limit(20).toArray() : []; return { task: taskView(r as unknown as DiagnosticTaskDocument), result: res ? { id: hex(res._id), status: res.status, version: res.version, criticalFlag: res.criticalFlag, contentDraft: res.contentDraft, attachmentIds: res.attachmentIds?.map(hex) ?? [], latestVersionId: hex(res.latestVersionId), doctorAcknowledgedAt: res.doctorAcknowledgedAt } : null, versions: versions.map(x => ({ id: hex(x._id), versionNumber: x.versionNumber, resultType: x.resultType, content: x.content, attachmentIds: x.attachmentIds?.map(hex), contentHash: x.contentHash, releasedAt: x.releasedAt, amendmentReason: x.amendmentReason })) }; }
export async function getStoredTask(s: ClientSession, a: Actor, id: string) { return requireRow(await col('diagnostic_tasks').findOne({ ...scope(a), _id: oid(id) }, { session: s })); }
async function staffOnShift(s: ClientSession, a: Actor, roomId: ObjectId, at: Date) { return col('diagnostic_room_shifts').findOne({ ...scope(a), staffId: N(a.staffId), roomId, startAt: { $lte: at }, endAt: { $gt: at } }, { session: s }); }
export async function accept(a: Actor, id: string, version: number, room: string) {
    const roomId = oid(room);
    return transaction(async (s) => {
         await lockFacilityConfig(s, a.facilityId);
        const t = await getStoredTask(s, a, id);
        if (t.status !== 'REQUESTED' || t.version !== version)
            throw new AppError('VERSION_CONFLICT', 'Tác vụ đã được nhận hoặc thay đổi');
        const cfg = requireRow(await col('diagnostic_service_configs').findOne({ ...scope(a), serviceId: t.serviceId, status: 'ACTIVE' }, { session: s }), 'CONFIG_NOT_READY');
        if (!cfg.roomIds.some((r: ObjectId) => r.equals(roomId)))
            throw new AppError('ROOM_NOT_CONFIGURED', 'Phòng không thuộc cấu hình dịch vụ');
        if (!await staffOnShift(s, a, roomId, now()))
            throw new AppError('NOT_ON_ROOM_SHIFT', 'Nhân viên không có ca trực tại phòng này', 403);
        const updated = await col('diagnostic_tasks').findOneAndUpdate({ _id: t._id, version: t.version, status: 'REQUESTED' }, { $set: { roomId, assignedTo: N(a.staffId), status: 'ACCEPTED', acceptedAt: now(), preparationMinutes: cfg.preparationMinutes, procedureMinutes: cfg.procedureMinutes, turnaroundMinutes: cfg.turnaroundMinutes, configurationVersion: cfg.version, requiresPayment: cfg.requiresPayment, paymentStatus: cfg.requiresPayment ? (t.paymentStatus === 'VERIFIED' ? 'VERIFIED' : 'PENDING') : 'NOT_REQUIRED', updatedAt: now() }, $inc: { version: 1 } }, { session: s, returnDocument: 'after' });
        await audit(s, a, 'DIAGNOSTIC_TASK_ACCEPTED', id, { roomId: roomId.toHexString() });
        return taskView(requireRow(updated) as unknown as DiagnosticTaskDocument);
    });
}
export async function startTask(a: Actor, id: string, version: number) {
    return transaction(async (s) => {
         await lockFacilityConfig(s, a.facilityId);
        const t = await getStoredTask(s, a, id);
        if (t.status !== 'ACCEPTED' || t.version !== version)
            throw new AppError('VERSION_CONFLICT', 'Tác vụ không ở trạng thái ACCEPTED');
        if (!t.assignedTo?.equals(N(a.staffId)))
            throw new AppError('FORBIDDEN', 'Chỉ người tiếp nhận được bắt đầu', 403);
        if (t.requiresPayment && t.paymentStatus !== 'VERIFIED')
            throw new AppError('PAYMENT_NOT_VERIFIED', 'Chưa có xác minh thanh toán từ S6');
        if (!await staffOnShift(s, a, t.roomId, now()))
            throw new AppError('NOT_ON_ROOM_SHIFT', 'Không còn ca trực tại phòng', 403);
        const cfg = requireRow(await col('diagnostic_service_configs').findOne({ ...scope(a), serviceId: t.serviceId, status: 'ACTIVE' }, { session: s }), 'CONFIG_NOT_READY');
        const cap = int(cfg.roomCapacity, 'roomCapacity', 1, 30);
        const runtime = await col('room_runtime').findOneAndUpdate({ ...scope(a), roomId: t.roomId, activeCount: { $lt: cap } }, { $inc: { activeCount: 1 }, $set: { updatedAt: now() } }, { session: s, returnDocument: 'after' });
        if (!runtime) {
            try {
                await col('room_runtime').insertOne({ _id: new ObjectId(), ...scope(a), roomId: t.roomId, activeCount: 1, createdAt: now(), updatedAt: now() }, { session: s });
            }
            catch {
                throw new AppError('ROOM_BUSY', 'Phòng đang đạt sức chứa', 409);
            }
        }
        const next = await col('diagnostic_tasks').findOneAndUpdate({ _id: t._id, status: 'ACCEPTED', version }, { $set: { status: 'IN_PROGRESS', startedAt: now(), updatedAt: now() }, $inc: { version: 1 } }, { session: s, returnDocument: 'after' });
        await audit(s, a, 'DIAGNOSTIC_TASK_STARTED', id);
        return taskView(requireRow(next) as unknown as DiagnosticTaskDocument);
    });
}

export async function getTask(a:Actor,id:string){return taskView(await col('diagnostic_tasks').findOne({...scope(a),_id:oid(id)}).then(r=>requireRow(r)) as unknown as DiagnosticTaskDocument);}
