import 'dotenv/config';
import mongoose from 'mongoose';
import { connectClinicalDatabase } from '../../infrastructure/database/mongoose/connection.js';
async function main() { if (!process.env.MONGODB_URI)
    throw Error('MONGODB_URI_REQUIRED'); await connectClinicalDatabase(process.env.MONGODB_URI); const d = mongoose.connection.db; if (!d || d.databaseName !== 'shms_clinical')
    throw Error('WRONG_DB'); for (const name of ['diagnostic_result_projections', 'diagnostic_result_inbox_events','diagnostic_result_guards','diagnostic_cancellations'])
    if (!(await d.listCollections({ name }).toArray()).length)
        await d.createCollection(name); await d.collection('diagnostic_result_inbox_events').createIndex({ consumerName: 1, eventId: 1 }, { unique: true }); await d.collection('diagnostic_result_projections').createIndex({ facilityId: 1, orderId: 1, orderItemId: 1 }, { unique: true }); await d.collection('diagnostic_result_projections').createIndex({ facilityId: 1, visitId: 1, doctorId: 1 }); await d.collection('diagnostic_cancellations').createIndex({facilityId:1,orderId:1,orderItemId:1},{unique:true}); await d.collection('diagnostic_cancellations').createIndex({facilityId:1,visitId:1,status:1}); console.log('S3_DIAGNOSTIC_RESULT_INBOX_INDEXES_READY'); }
main().catch(e => { console.error('S3_RESULT_INDEXES_FAILED', e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => mongoose.disconnect());
