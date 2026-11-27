import 'dotenv/config';
import mongoose, { Types } from 'mongoose';
import { createHash } from 'node:crypto';
import { decodeAnyResultEvent, RESULT_EVENT_QUEUE, RESULT_EVENT_QUARANTINE, RESULT_EVENT_TYPE, RESULT_ACK_TYPE, type DiagnosticResultEvent } from '@shms/diagnostic-events/result';
import { openBroker, rabbitUrl, confirmedPublish } from '@shms/clinical-events/rabbit';
import { connectClinicalDatabase } from '../../infrastructure/database/mongoose/connection.js';
import {
    lockDiagnosticResults
} from '../../infrastructure/database/mongoose/diagnostic-result-guard.js';
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function receive(event: DiagnosticResultEvent) {
    const d = mongoose.connection.db;
    if (!d || d.databaseName !== 'shms_clinical')
        throw Error('WRONG_CLINICAL_DB');
    const payloadHash = createHash('sha256').update(JSON.stringify(event)).digest('hex');
    const p = event.payload, F = new Types.ObjectId(p.facilityId), O = new Types.ObjectId(p.orderId), V = new Types.ObjectId(p.visitId), P = new Types.ObjectId(p.patientId);
    await mongoose.connection.transaction(async (session) => {
        await lockDiagnosticResults(
            d,
            session,
            p.facilityId,
            p.visitId
        );
        const existingReceipt = await d.collection('diagnostic_result_inbox_events').findOne({ eventId: event.eventId, consumerName: 'clinical.diagnostic-result.v1' }, { session });
        if (existingReceipt) { if (existingReceipt.payloadHash !== payloadHash) throw Error('S3_RESULT_EVENT_COLLISION'); return; }
        const order = await d.collection('diagnostic_orders').findOne({ _id: O, facilityId: F, visitId: V, patientId: P }, { session });
        if (!order || !order.snapshot || !Array.isArray(order.snapshot.items) || !order.snapshot.items.some((item: {
            itemId: string;
        }) => item.itemId === p.orderItemId) || order.snapshot.doctorId !== p.doctorId)
            throw Error('S3_DIAGNOSTIC_ORDER_MISMATCH');
        const key = { facilityId: F, orderId: O, orderItemId: p.orderItemId };
        const current = await d.collection('diagnostic_result_projections').findOne(key, { session });
        if (event.eventType === RESULT_EVENT_TYPE) {
            const released = event.payload;
            // An older signed event must never roll back a newer projection.
            const stale = current && current.versionNumber > p.versionNumber;
            if (!stale && current && current.versionNumber === p.versionNumber && (current.resultVersionId !== released.resultVersionId || current.contentHash !== released.contentHash))
                throw Error('RESULT_VERSION_COLLISION');
            if (!stale && (!current || current.versionNumber < p.versionNumber))
                await d.collection('diagnostic_result_projections').updateOne(key, { $set: { ...key, visitId: V, patientId: P, doctorId: new Types.ObjectId(p.doctorId), resultId: new Types.ObjectId(p.resultId), resultVersionId: released.resultVersionId, versionNumber: p.versionNumber, status: 'RELEASED', resultType: released.resultType, criticalFlag: released.criticalFlag, conclusion: released.conclusion, contentHash: released.contentHash, releasedAt: new Date(released.releasedAt), doctorAcknowledgedAt: null, doctorAcknowledgedBy: null, updatedAt: new Date() } }, { upsert: true, session });
        }
        else if (event.eventType === RESULT_ACK_TYPE) {
            const acknowledged = event.payload;

            // Chưa nhận kết quả hoặc chưa nhận phiên bản tương ứng.
            if (
                !current ||
                current.versionNumber < p.versionNumber
            ) {
                throw Error('S3_RESULT_NOT_YET_PROJECTED');
            }

            // Sai định danh hoặc trạng thái.
            if (
                current.resultId.toHexString() !== p.resultId ||
                current.status !== 'RELEASED'
            ) {
                throw Error('RESULT_ACK_COLLISION');
            }

            // Chỉ áp dụng ACK cho đúng phiên bản hiện tại.
            if (current.versionNumber === p.versionNumber) {
                await d.collection(
                    'diagnostic_result_projections'
                ).updateOne(
                    {
                        ...key,
                        resultId: new Types.ObjectId(p.resultId),
                        versionNumber: p.versionNumber
                    },
                    {
                        $set: {
                            doctorAcknowledgedAt:
                                new Date(acknowledged.acknowledgedAt),

                            doctorAcknowledgedBy:
                                new Types.ObjectId(p.doctorId),

                            updatedAt: new Date()
                        }
                    },
                    { session }
                );
            }

            // Nếu current.versionNumber > p.versionNumber:
            // ACK đã cũ, không cập nhật projection.
            // Tiếp tục ghi Inbox receipt phía dưới.
        }
        await d.collection('diagnostic_result_inbox_events').insertOne({ _id: new Types.ObjectId(), consumerName: 'clinical.diagnostic-result.v1', eventId: event.eventId, payloadHash, facilityId: F, orderId: O, status: 'PROCESSED', createdAt: new Date() }, { session });
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
}
async function main() {
    const uri = process.env.MONGODB_URI;
    if (!uri)
        throw Error('MONGODB_URI_REQUIRED');
    const key = process.env.DIAGNOSTIC_RESULT_HMAC_KEY ?? '';
    if (!/^[a-f0-9]{64}$/i.test(key))
        throw Error('DIAGNOSTIC_RESULT_HMAC_KEY_INVALID');
    await connectClinicalDatabase(uri);
    const b = await openBroker(rabbitUrl(process.env));
    try {
        await b.channel.checkQueue(RESULT_EVENT_QUEUE);
        await b.channel.prefetch(1);
        console.log('S3_DIAGNOSTIC_RESULT_INBOX_READY');
        await b.channel.consume(RESULT_EVENT_QUEUE, async (m) => {
            if (!m)
                return; try {
                    const event = decodeAnyResultEvent(m.content, m.properties.headers?.['x-shms-signature'], key);
                    await receive(event);
                    b.channel.ack(m);
                    console.log('S3_RESULT_EVENT_PROCESSED', { eventType: event.eventType, orderId: event.payload.orderId });
                }
            catch (e) {
                const permanent =
                    e instanceof Error &&
                    /BAD_RESULT|SIGNATURE_INVALID|NOT_CANONICAL|RESULT_EVENT_JSON|RESULT_ACK_COLLISION|RESULT_VERSION_COLLISION|S3_RESULT_EVENT_COLLISION/
                        .test(e.message);
                if (permanent) {
                    try {
                        await confirmedPublish(b.channel, '', RESULT_EVENT_QUARANTINE, m.content, { contentType: 'application/json', headers: { 'x-s3-error-code': 'INVALID_EVENT' } });
                        b.channel.ack(m);
                    }
                    catch {
                        b.channel.nack(m, false, true);
                    }
                }
                else {
                    b.channel.nack(m, false, true);
                    console.error('S3_RESULT_INBOX_RETRY', e instanceof Error ? e.name : 'Unknown');
                    await wait(1500);
                    b.channel.nack(m, false, true);
                }
            }
        }, { noAck: false });
        await new Promise<void>(() => { });
    }
    finally {
        await b.connection.close().catch(() => { });
        await mongoose.disconnect();
    }
}
main().catch(e => { console.error('S3_RESULT_INBOX_FAILED', e instanceof Error ? e.message : 'Unknown'); process.exitCode = 1; });
