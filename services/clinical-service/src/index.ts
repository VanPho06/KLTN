import 'dotenv/config';
import mongoose from 'mongoose';
import { loadClinicalConfig } from './main/config.js';
import { createClinicalContainer } from './main/container.js';
import { createClinicalApp } from './presentation/http/create-app.js';
import { connectClinicalDatabase } from './infrastructure/database/mongoose/connection.js';
import { assertClinicalStorage } from './infrastructure/database/mongoose/clinical-storage.js';
async function start() {
  const config = loadClinicalConfig();
  await connectClinicalDatabase(config.mongoUri);
  await assertClinicalStorage(mongoose.connection);
  const container = createClinicalContainer(config);
  const app = createClinicalApp(
    container.records,
    async () => {
      const db = mongoose.connection.db;
      if (!db || db.databaseName !== 'shms_clinical') return false;
      await db.admin().ping();
      return true;
    },
    container.signing,
    container.observations,
    container.alerts,
    container.history,
    container.diagnoses,
    container.amendments,
    container.prescriptions,
    container.prescriptionSigning,
    container.prescriptionRevocation,
    container.prescriptionReplacement,
    container.prescriptionPrint,
    container.diagnostics,
    container.diagnosticIssue,
    container.nursingIntake,
    container.journeyPlan,
    
  );
  const server = app.listen(config.port, '127.0.0.1', () =>
    console.log(`Clinical service chạy tại http://localhost:${config.port}`),
  );
  server.on('error', (e: NodeJS.ErrnoException) => {
    console.error('CLINICAL_LISTEN_FAILED', e.code ?? e.name);
    void mongoose.disconnect().finally(() => {
      process.exitCode = 1;
    });
  });
  let stopping = false;
  function shutdown() {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(() => process.exit(1), 10_000);
    deadline.unref();
    server.close(() => {
      void mongoose
        .disconnect()
        .then(() => clearTimeout(deadline))
        .catch(() => {
          process.exitCode = 1;
        });
    });
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
start().catch(async (e: unknown) => {
  console.error('CLINICAL_START_FAILED', {
    errorName: e instanceof Error ? e.name : 'UnknownError',
    message: e instanceof Error ? e.message : String(e),
    stack: e instanceof Error ? e.stack : undefined,
  });

  await mongoose.disconnect();
  process.exitCode = 1;
});
