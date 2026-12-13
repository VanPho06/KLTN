import type {DiagnosticConfigurationDocument} from '../models/diagnostic-configuration.document.js';
import {createOrderDocument} from '../mappers/diagnostic-order.mapper.js';
import {createTaskDocument} from '../mappers/diagnostic-task.mapper.js';
import type {DiagnosticOrderDocument} from '../models/diagnostic-order.document.js';
import type {DiagnosticTaskDocument} from '../models/diagnostic-task.document.js';
import type {DiagnosticOrderIssuedData} from '../../../../application/dto/diagnostic-order-issued.dto.js';
import {ObjectId} from 'mongodb';
import {db as cancellationDb} from '../connection.js';
import {hasCancellationFence} from '../../../visit-cancellation.js';
import type {Actor} from '../../../../application/dto/actor.dto.js';
import {AppError,oid,hex,N,now,scope,transaction,col,requireRow,type D} from '../connection.js';
import {taskView} from '../mappers/diagnostic-task.mapper.js';
import {orderView} from '../mappers/diagnostic-order.mapper.js';
export async function receiveOrder(e: DiagnosticOrderIssuedData) {
    const snap = e.payload;
    await transaction(async (s) => {
        if(await hasCancellationFence(cancellationDb(),s,snap.facilityId,snap.visitId))throw Error('VISIT_CANCELLED');
        const r = await col('inbox_events').findOne({ consumerName: 'diagnostics.order-intake.v1', eventId: e.eventId }, { session: s });
        if(r){
            if(r.payloadHash!==snap.contentHash)throw Error('INBOX_EVENT_COLLISION');
            return;
        }
        const F = N(snap.facilityId), O = N(snap.orderId), V = N(snap.visitId), P = N(snap.patientId);
        const existing = await col('diagnostic_orders').findOne({ _id: O, facilityId: F }, { session: s });
        if (existing && existing.contentHash !== snap.contentHash)
            throw Error('DIAGNOSTIC_ORDER_HASH_MISMATCH');
        if (!existing) {
            const t = now();
            await col('diagnostic_orders').insertOne(createOrderDocument(snap,t), { session: s });
            for (const item of snap.items) {
                const config = await col('diagnostic_service_configs').findOne({ facilityId: F, serviceId: N(item.serviceId), status: 'ACTIVE' }, { session: s });
                const task = createTaskDocument(item,{facilityId:F,orderId:O,visitId:V,patientId:P,doctorId:N(snap.doctorId),createdAt:t}, config as DiagnosticConfigurationDocument|null);
                await col('diagnostic_tasks').insertOne(task, { session: s });
            }
        }
        await col('inbox_events').insertOne({ _id: new ObjectId(), consumerName: 'diagnostics.order-intake.v1', eventId: e.eventId, payloadHash:snap.contentHash, aggregateId: O, facilityId: F, status: 'PROCESSED', createdAt: now() }, { session: s });
    });
}
export async function listOrders(a: Actor, query: Record<string, unknown>) { const page = Math.min(1000, Math.max(1, Number(query.page) || 1)), limit = Math.min(50, Math.max(1, Number(query.limit) || 20)); const filter: D = { ...scope(a) }; if (typeof query.visitId === 'string')
    filter.visitId = oid(query.visitId); if (typeof query.status === 'string' && ['SUBMITTED', 'PARTIALLY_COMPLETED', 'COMPLETED', 'CANCELLED'].includes(query.status))
    filter.status = query.status; const rows = await col('diagnostic_orders').find(filter, { projection: { snapshot: 0 } }).sort({ submittedAt: -1 }).skip((page - 1) * limit).limit(limit + 1).toArray(); return { items: rows.slice(0, limit).map(d=>orderView(d as unknown as DiagnosticOrderDocument)), page, limit, hasMore: rows.length > limit }; }

export async function orderDetail(a: Actor, id: string) { const order = requireRow(await col('diagnostic_orders').findOne({ ...scope(a), _id: oid(id) })); const tasks = await col('diagnostic_tasks').find({ ...scope(a), orderId: order._id }).sort({ createdAt: 1 }).toArray(); return { order: orderView(order as unknown as DiagnosticOrderDocument), snapshot: order.snapshot, tasks: tasks.map(d=>taskView(d as unknown as DiagnosticTaskDocument)) }; }
