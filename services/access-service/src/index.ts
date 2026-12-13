import { assertQueueStorage } from './infrastructure/database/mongoose/repositories/queue-storage.js';
import { assertReceptionStorage } from './infrastructure/database/mongoose/repositories/reception-storage.js';
import { assertAppointmentRescheduleStorage } from './infrastructure/database/mongoose/repositories/appointment-reschedule-storage.js';
import { assertAppointmentStorage } from './infrastructure/database/mongoose/repositories/appointment-storage.js';
import { assertAppointmentSlotStorage } from './infrastructure/database/mongoose/repositories/appointment-slot-storage.js';
import { assertCatalogWriteStorage, assertDoctorScheduleStorage } from './infrastructure/database/mongoose/repositories/catalog-write-storage.js';
import 'dotenv/config';
import mongoose from 'mongoose';
import { loadConfig } from './main/config.js';
import { createAccessContainer } from './main/container.js';
import { createApp } from './presentation/http/create-app.js';
import { createSupervisionRouter } from './presentation/http/supervision.routes.js';
import {createOperationsReportModule} from './main/create-operations-report-module.js';
import { connectAccessDatabase } from './infrastructure/database/mongoose/connection.js';
import {VisitClosureRepository} from './infrastructure/database/mongoose/repositories/visit-closure.repository.js';
import {VisitCancellationRepository} from './infrastructure/database/mongoose/repositories/visit-cancellation.repository.js';

async function start(): Promise<void> {
  const config = loadConfig();
  await connectAccessDatabase(config.mongoUri);
  await assertCatalogWriteStorage(mongoose.connection);
  await assertDoctorScheduleStorage(mongoose.connection);
  await assertAppointmentSlotStorage(mongoose.connection);
  await assertAppointmentStorage(mongoose.connection);
  await assertAppointmentRescheduleStorage(mongoose.connection);
  await assertReceptionStorage(mongoose.connection);
  await assertQueueStorage(mongoose.connection);
  const container = createAccessContainer(config);
  await container.journeyAiApplyRepository.assertIndexes();
  const app = createApp(container.checkReadinessUseCase, container.readCatalogUseCase, container.writeCatalogUseCase, container.serviceCatalogUseCases, 
                        container.doctorScheduleUseCases, container.appointmentSlotUseCases, container.appointmentUseCases, container.rescheduleAppointmentUseCase, 
                        container.receptionUseCases, container.queueUseCases,container.aiPreviewRouter, container.patientPortalRouter,container.clinicalContextRouter, container.aiProposalUseCases,
                      container.journeyRequestRouter,createSupervisionRouter(config.iam,mongoose.connection,createOperationsReportModule(config.iam,mongoose.connection)));
  const server = app.listen(config.port, '127.0.0.1', () => {
    console.log(`Access service chạy tại http://localhost:${config.port}`);
  });
  const closureRecovery=new VisitClosureRepository(mongoose.connection);let recoveringClosure=false;
  const recoverClosure=async()=>{if(recoveringClosure)return;recoveringClosure=true;try{await closureRecovery.recover();}catch{console.error('VISIT_CLOSURE_RECOVERY_PENDING');}finally{recoveringClosure=false;}};
  const closureTimer=setInterval(()=>void recoverClosure(),15000);closureTimer.unref();void recoverClosure();
  const cancellationRecovery=new VisitCancellationRepository(mongoose.connection);let recoveringCancellation=false;
  const recoverCancellation=async()=>{if(recoveringCancellation)return;recoveringCancellation=true;try{await cancellationRecovery.recover();}catch{console.error('VISIT_CANCELLATION_RECOVERY_PENDING');}finally{recoveringCancellation=false;}};
  const cancellationTimer=setInterval(()=>void recoverCancellation(),15000);cancellationTimer.unref();void recoverCancellation();
  server.on('error', (error: NodeJS.ErrnoException) => {
    clearInterval(closureTimer);
    clearInterval(cancellationTimer);
    console.error('Không thể mở HTTP listener:', error.code ?? error.name);
    void mongoose.disconnect().finally(() => { process.exitCode = 1; });
  });
  let stopping = false;
  function shutdown() {
    if (stopping) return;
    stopping = true;
    clearInterval(closureTimer);
    clearInterval(cancellationTimer);
    const deadline = setTimeout(() => process.exit(1), 10_000);
    deadline.unref();
    server.close(() => {
      void mongoose.disconnect().then(() => {
        clearTimeout(deadline);
      }).catch(() => { process.exitCode = 1; });
    });
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
start().catch(async (error: unknown) => {
  // Không in URI hoặc credential từ lỗi kết nối.
  console.error('Không thể khởi động access-service:', error instanceof Error ? error.name : 'UnknownError');
  console.error('Kiểm tra .env, Docker MongoDB, cổng và database shms_access, replica set và lệnh db:indexes của S2.10.');
  await mongoose.disconnect();
  process.exitCode = 1;
});
