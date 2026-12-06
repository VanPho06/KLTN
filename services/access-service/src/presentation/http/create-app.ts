import type { QueueUseCases } from '../../application/usecases/queue.use-cases.js';
import { createQueueRouter, createClinicalQueueRouter } from './queue.routes.js';
import type { ReceptionUseCases } from '../../application/usecases/reception.use-cases.js';
import { createReceptionRouter } from './reception.routes.js';
import type { RescheduleAppointmentUseCase } from '../../application/usecases/reschedule-appointment.use-case.js';
import type { AppointmentUseCases } from '../../application/usecases/appointment.use-cases.js';
import { createAppointmentRouter } from './appointment.routes.js';
import type { AppointmentSlotUseCases } from '../../application/usecases/appointment-slot.use-cases.js';
import { createAppointmentSlotRouter } from './appointment-slot.routes.js';
import type { DoctorScheduleUseCases } from '../../application/usecases/doctor-schedule.use-cases.js';
import { createDoctorScheduleRouter } from './doctor-schedule.routes.js';
import type { ServiceCatalogUseCases } from '../../application/usecases/service-catalog.use-cases.js';
import { createServiceCatalogRouter } from './service-catalog.routes.js';
import { randomUUID } from 'node:crypto';
import type { WriteCatalogUseCase } from '../../application/usecases/write-catalog.use-case.js';
import { createCatalogWriteRouter } from './catalog-write.routes.js';
import express, { Router } from 'express';
import type { CheckReadinessUseCase } from '../../application/usecases/check-readiness.use-case.js';
import type { ReadCatalogUseCase } from '../../application/usecases/read-catalog.use-case.js';
import { createCatalogRouter } from './catalog.routes.js';
import { createAiProposalRouter } from './ai-proposal.routes.js';
type AiProposalUseCases =
  Parameters<typeof createAiProposalRouter>[0];
export function createApp(readiness: Pick<CheckReadinessUseCase, 'execute'>, catalog: ReadCatalogUseCase, writes: WriteCatalogUseCase, 
                          services: ServiceCatalogUseCases, schedules: DoctorScheduleUseCases, slots: AppointmentSlotUseCases, appointments: AppointmentUseCases, 
                          reschedule: RescheduleAppointmentUseCase, reception: ReceptionUseCases, queue: QueueUseCases,aiPreviewRouter: Router, patientPortalRouter?: Router,
                        clinicalContext?: Router,aiProposalUseCases?: AiProposalUseCases,journeyRequestRouter?: Router, supervisionRouter?: Router ) {
  const app = express();
  app.disable('x-powered-by');
  app.set('query parser', 'simple');
  app.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); res.locals.correlationId = randomUUID(); res.set('X-Request-Id',res.locals.correlationId); next(); });
  app.get('/health', (_req, res) => { res.status(200).json({ service: 'access', status: 'ok' }); });
  app.get('/health/ready', async (_req, res) => {
    const ready = await readiness.execute();
    res.status(ready ? 200 : 503).json({ service: 'access', status: ready ? 'ready' : 'not_ready', database: 'shms_access' });
  });
  if (patientPortalRouter) app.use('/access/patient', patientPortalRouter);
  if (clinicalContext) app.use('/internal/s3', clinicalContext);
  if (journeyRequestRouter) app.use('/access/journeys', journeyRequestRouter);
  if (supervisionRouter) app.use('/access/supervision', supervisionRouter);
  app.use('/access/ai', aiPreviewRouter);
  app.use('/internal/s3/queue',createClinicalQueueRouter(queue,process.env.ACCESS_S3_SHARED_KEY??''));
  app.use('/access/queue', createQueueRouter(queue));
  app.use('/access/reception', createReceptionRouter(reception));
  app.use('/access/scheduling', createAppointmentRouter(appointments, reschedule));
  if (aiProposalUseCases) {app.use("/access/scheduling",createAiProposalRouter(aiProposalUseCases));}
  app.use('/access/scheduling', createAppointmentSlotRouter(slots));
  app.use('/access/scheduling', createDoctorScheduleRouter(schedules));
  app.use('/access/catalog/services', createServiceCatalogRouter(services));
  app.use('/access/catalog', createCatalogWriteRouter(writes));
  app.use('/access/catalog', createCatalogRouter(catalog));
  
  app.use((_req, res) => { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint không tồn tại' } }); });
  
  return app;
}
// SHMS Clinical Pause Resume patch: v1
