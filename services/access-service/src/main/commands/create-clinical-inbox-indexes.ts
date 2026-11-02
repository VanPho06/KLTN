import 'dotenv/config';
import mongoose from 'mongoose';
import { requiredMongoUri } from '@shms/clinical-events/worker';
import { connectAccessDatabase } from '../../infrastructure/database/mongoose/connection.js';
import { initializeClinicalInbox } from '../../infrastructure/database/mongoose/repositories/clinical-inbox-storage.js';
async function main() { await connectAccessDatabase(requiredMongoUri(process.env)); await initializeClinicalInbox(mongoose.connection); console.log('CLINICAL_INBOX_INDEXES_READY'); }
main().catch(() => { console.error('INBOX_INDEXES_FAILED: kiểm tra MongoDB và trùng unique; không xóa dữ liệu'); process.exitCode=1; }).finally(() => mongoose.disconnect());
