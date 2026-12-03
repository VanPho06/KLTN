import { MongoClient, type Db } from 'mongodb';
export async function connectBilling(uri: string) { const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 }); await client.connect(); try {
    const db = client.db();
    if (db.databaseName !== 'shms_billing')
        throw new Error('MONGODB_URI phải trỏ tới shms_billing');
    const hello = await db.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid')
        throw new Error('S6 cần MongoDB replica set');
    return { client, db };
}
catch (e) {
    await client.close();
    throw e;
} }
export async function createIndexes(db: Db) {
    await db.collection('diagnostic_cancellations').createIndex({facilityId:1,sourceId:1,sourceLineId:1},{unique:true});
    await db.collection('diagnostic_cancellations').createIndexes([{key:{facilityId:1,invoiceId:1,status:1}},{key:{facilityId:1,chargeId:1}},{key:{facilityId:1,status:1,createdAt:-1}}]);
    await db.collection('invoices').createIndex({facilityId:1,counterCheckoutKey:1},{unique:true,partialFilterExpression:{counterCheckoutKey:{$type:'string'}}});
    await db.collection('invoice_adjustments').createIndex({facilityId:1,adjustmentNo:1},{unique:true,partialFilterExpression:{adjustmentNo:{$type:'string'}}});
    await db.collection('refunds').createIndex({facilityId:1,refundTransactionNo:1},{unique:true,partialFilterExpression:{refundTransactionNo:{$type:'string'}}});
    await db.collection('payments').createIndex({facilityId:1,receiptNo:1},{unique:true,partialFilterExpression:{receiptNo:{$type:'string'}}});
    await db.collection('price_lists').createIndexes([{ key: { facilityId: 1, priceListCode: 1 }, unique: true }, { key: { facilityId: 1, status: 1, effectiveFrom: -1 } }, { key: { facilityId: 1, 'items.serviceId': 1, status: 1 } }]);
    await db.collection('charges').createIndexes([{ key: { facilityId: 1, chargeCode: 1 }, unique: true }, { key: { facilityId: 1, sourceType: 1, sourceId: 1, sourceLineId: 1 }, unique: true }, { key: { facilityId: 1, visitId: 1, status: 1 } }, { key: { facilityId: 1, invoiceId: 1 } }]);
    await db.collection('invoices').createIndexes([{ key: { facilityId: 1, invoiceNo: 1 }, unique: true }, { key: { facilityId: 1, visitId: 1, createdAt: -1 } }, { key: { facilityId: 1, patientId: 1, createdAt: -1 } }, { key: { facilityId: 1, status: 1, issuedAt: -1 } }, { key: { facilityId: 1, 'items.chargeId': 1 }, unique: true, partialFilterExpression: { activeBinding: true } }]);
    await db.collection('payment_intents').createIndexes([{ key: { facilityId: 1, intentCode: 1 }, unique: true }, { key: { facilityId: 1, idempotencyKey: 1 }, unique: true }, { key: { facilityId: 1, invoiceId: 1, createdAt: -1 } }, { key: { provider: 1, providerRef: 1 }, unique: true, partialFilterExpression: { providerRef: { $type: 'string' } } }]);
    await db.collection('payments').createIndexes([{ key: { facilityId: 1, paymentNo: 1 }, unique: true }, { key: { facilityId: 1, idempotencyKey: 1 }, unique: true }, { key: { facilityId: 1, intentId: 1 }, unique: true }, { key: { facilityId: 1, invoiceId: 1, confirmedAt: 1 } }, { key: { facilityId: 1, confirmedAt: -1 } }, { key: { facilityId: 1, method: 1, reference: 1 }, unique: true, partialFilterExpression: { reference: { $type: 'string' } } }, { key: { provider: 1, providerTransactionId: 1 }, unique: true, partialFilterExpression: { providerTransactionId: { $type: 'string' } } }]);
    await db.collection('refunds').createIndexes([{ key: { facilityId: 1, refundNo: 1 }, unique: true }, { key: { facilityId: 1, idempotencyKey: 1 }, unique: true }, { key: { facilityId: 1, paymentId: 1, status: 1 } }, { key: { facilityId: 1, invoiceId: 1, status: 1 } }, { key: { facilityId: 1, status: 1, completedAt: 1 } }, { key: { facilityId: 1, completionReference: 1 }, unique: true, partialFilterExpression: { completionReference: { $type: 'string' } } }, { key: { providerRefundId: 1 }, unique: true, partialFilterExpression: { providerRefundId: { $type: 'string' } } }]);
    await db.collection('discount_requests').createIndexes([{ key: { facilityId: 1, invoiceId: 1, status: 1 } }, { key: { facilityId: 1, idempotencyKey: 1 }, unique: true }, { key: { facilityId: 1, status: 1, createdAt: 1 } }]);
    await db.collection('invoice_adjustments').createIndexes([{ key: { facilityId: 1, invoiceId: 1, occurredAt: 1 } }, { key: { facilityId: 1, idempotencyKey: 1 }, unique: true }, { key: { facilityId: 1, sourceType: 1, sourceId: 1 }, unique: true, partialFilterExpression: { sourceId: { $type: 'objectId' } } }]);
    await db.collection('inbox_events').createIndexes([{ key: { eventId: 1, consumerName: 1 }, unique: true }, { key: { status: 1, receivedAt: 1 } }, { key: { facilityId: 1, status: 1, createdAt: -1 } }]);
    await db.collection('inbox_events').createIndex({ facilityId: 1, 'batch.visitId': 1, 'batch.sourceType': 1, createdAt: -1 });
    await db.collection('outbox_events').createIndexes([{ key: { eventId: 1 }, unique: true }, { key: { status: 1, nextAttemptAt: 1, leaseUntil: 1 } }, { key: { facilityId: 1, status: 1, createdAt: -1 } }]);
    await db.collection('audit_events').createIndex({ facilityId: 1, targetId: 1, occurredAt: -1 });
    await db.collection('facility_write_guards').createIndex({ updatedAt: 1 });
}
export async function assertBillingIndexes(db: Db) {
    const required: Record<string, string[]> = { diagnostic_cancellations:['facilityId_1_sourceId_1_sourceLineId_1'], price_lists: ['facilityId_1_priceListCode_1'], charges: ['facilityId_1_sourceType_1_sourceId_1_sourceLineId_1'], invoices: ['facilityId_1_items.chargeId_1', 'facilityId_1_invoiceNo_1','facilityId_1_counterCheckoutKey_1'], payment_intents: ['facilityId_1_idempotencyKey_1'], payments: ['facilityId_1_idempotencyKey_1', 'facilityId_1_intentId_1','facilityId_1_receiptNo_1'], refunds: ['facilityId_1_idempotencyKey_1','facilityId_1_refundTransactionNo_1'], discount_requests: ['facilityId_1_idempotencyKey_1'], invoice_adjustments: ['facilityId_1_idempotencyKey_1','facilityId_1_adjustmentNo_1'], inbox_events: ['eventId_1_consumerName_1'], outbox_events: ['eventId_1'] };
    for (const [collection, names] of Object.entries(required)) {
        const indexes = await db.collection(collection).listIndexes().toArray();
        for (const name of names) {
            const i = indexes.find(x => x.name === name);
            if (!i || i.unique !== true)
                throw Error('S6_INDEX_REQUIRED:' + collection + ':' + name);
            if (name === 'facilityId_1_items.chargeId_1' && i.partialFilterExpression?.activeBinding !== true)
                throw Error('S6_INVOICE_INDEX_INVALID');
        }
    }
}
// SHMS Cashier Workspace patch: v1
