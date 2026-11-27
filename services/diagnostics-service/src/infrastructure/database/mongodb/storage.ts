import { connect, db, close } from './connection.js';
export async function assertStorage() {
    await connect();
    for (const [name, key] of [
        ['diagnostic_orders', { facilityId: 1, orderCode: 1 }],
        ['diagnostic_tasks', { facilityId: 1, orderId: 1, orderItemId: 1 }],
        ['diagnostic_results', { facilityId: 1, taskId: 1 }],
        ['result_versions', { resultId: 1, versionNumber: 1 }],
        ['diagnostic_service_configs', { facilityId: 1, serviceId: 1 }],
        ['room_runtime', { facilityId: 1, roomId: 1 }],
        ['inbox_events', { consumerName: 1, eventId: 1 }],
        ['outbox_events', { eventId: 1 }],
    ] as const) {
        let indexes;
        try {
            indexes = await db().collection(name).indexes();
        }
        catch {
            throw Error('S4_MISSING_COLLECTION:' + name);
        }
        if (!indexes.some(i => i.unique === true && JSON.stringify(i.key) === JSON.stringify(key)))
            throw Error('S4_MISSING_UNIQUE_INDEX:' + name);
    }
}
export async function initializeStorage() {
    await connect();
    const d = db();
    const names = ['diagnostic_orders', 'diagnostic_tasks', 'diagnostic_results', 'result_versions', 'diagnostic_service_configs', 'diagnostic_room_shifts', 'facility_config_guards', 'room_runtime', 'file_assets', 'inbox_events', 'outbox_events', 'audit_events', 'payment_receipts'];
    for (const name of names)
        if (!(await d.listCollections({ name }).toArray()).length)
            await d.createCollection(name);
    await d.collection('diagnostic_orders').createIndexes([{ key: { facilityId: 1, orderCode: 1 }, unique: true }, { key: { facilityId: 1, visitId: 1, createdAt: -1 } }, { key: { facilityId: 1, patientId: 1, createdAt: -1 } }, { key: { facilityId: 1, status: 1, submittedAt: -1 } }]);
    await d.collection('diagnostic_tasks').createIndexes([{ key: { facilityId: 1, orderId: 1, orderItemId: 1 }, unique: true }, { key: { facilityId: 1, status: 1, createdAt: 1 } }, { key: { facilityId: 1, roomId: 1, status: 1, createdAt: 1 } }, {key:{facilityId:1,assignedTo:1,status:1}}]);
    await d.collection('diagnostic_results').createIndexes([{key:{facilityId:1,taskId:1},unique:true},{key:{facilityId:1,patientId:1,releasedAt:-1}},{key:{facilityId:1,criticalFlag:1,doctorAcknowledgedAt:1,status:1}}]);
    await d.collection('result_versions').createIndexes([{key:{resultId:1,versionNumber:1},unique:true},{key:{facilityId:1,releasedAt:-1}},{key:{attachmentIds:1}}]);
    await d.collection('diagnostic_service_configs').createIndex({ facilityId: 1, serviceId: 1 }, { unique: true });
    await d.collection('diagnostic_room_shifts').createIndex({ facilityId: 1, staffId: 1, roomId: 1, startAt: 1, endAt: 1 });
    await d.collection('room_runtime').createIndex({ facilityId: 1, roomId: 1 }, { unique: true });
    await d.collection('inbox_events').createIndex({ consumerName: 1, eventId: 1 }, { unique: true });
    await d.collection('outbox_events').createIndexes([{ key: { eventId: 1 }, unique: true }, { key: { status: 1, nextAttemptAt: 1 } }]);
    await d.collection('file_assets').createIndex({ facilityId: 1, taskId: 1, status: 1 });
    await d.collection('payment_receipts').createIndex({ facilityId: 1, paymentId: 1, taskId: 1 }, { unique: true });
    console.log('S4_INDEXES_READY');
}
