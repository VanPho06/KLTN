
import 'dotenv/config';
import mongoose from 'mongoose';

import {
  requiredMongoUri,
} from '@shms/clinical-events/worker';

import {
  connectAccessDatabase,
} from '../../infrastructure/database/mongoose/connection.js';

import {
  initializeJourneyClinicalInbox,
} from '../../infrastructure/database/mongoose/repositories/journey-clinical-inbox-storage.js';

async function main(): Promise<void> {
  await connectAccessDatabase(
    requiredMongoUri(process.env),
  );

  await initializeJourneyClinicalInbox(
    mongoose.connection,
  );

  console.log('JOURNEY_CLINICAL_INBOX_INDEXES_READY');
}

main()
  .catch(() => {
    console.error('JOURNEY_CLINICAL_INBOX_INDEXES_FAILED');
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
