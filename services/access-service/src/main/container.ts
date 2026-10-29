import { QueueUseCases } from '../application/usecases/queue.use-cases.js';
import { MongoQueueRepository } from '../infrastructure/database/mongoose/repositories/mongo-queue.repository.js';
import { ReceptionUseCases } from '../application/usecases/reception.use-cases.js';
import { MongoReceptionRepository } from '../infrastructure/database/mongoose/repositories/mongo-reception.repository.js';
import { RescheduleAppointmentUseCase } from '../application/usecases/reschedule-appointment.use-case.js';
import { AppointmentUseCases } from '../application/usecases/appointment.use-cases.js';
import { MongoAppointmentRepository } from '../infrastructure/database/mongoose/repositories/mongo-appointment.repository.js';
import { HttpBookingPatientDirectory } from '../infrastructure/iam/http-booking-patient-directory.js';
import { AppointmentSlotUseCases } from '../application/usecases/appointment-slot.use-cases.js';
import { MongoAppointmentSlotRepository } from '../infrastructure/database/mongoose/repositories/mongo-appointment-slot.repository.js';
import { DoctorScheduleUseCases } from '../application/usecases/doctor-schedule.use-cases.js';
import { MongoDoctorScheduleRepository } from '../infrastructure/database/mongoose/repositories/mongo-doctor-schedule.repository.js';
import { HttpPractitionerDirectory } from '../infrastructure/iam/http-practitioner-directory.js';
import { ServiceCatalogUseCases } from '../application/usecases/service-catalog.use-cases.js';
import { MongoServiceCatalogRepository } from '../infrastructure/database/mongoose/repositories/mongo-service-catalog.repository.js';
import mongoose from 'mongoose';
import type { AccessConfig } from './config.js';
import { CheckReadinessUseCase } from '../application/usecases/check-readiness.use-case.js';
import { ReadCatalogUseCase } from '../application/usecases/read-catalog.use-case.js';
import { WriteCatalogUseCase } from '../application/usecases/write-catalog.use-case.js';
import { MongoDatabaseHealth } from '../infrastructure/database/mongoose/mongo-database-health.js';
import { MongoCatalogReadRepository } from '../infrastructure/database/mongoose/repositories/mongo-catalog-read.repository.js';
import { MongoCatalogWriteRepository } from '../infrastructure/database/mongoose/repositories/mongo-catalog-write.repository.js';
import { HttpCatalogAuthorization } from '../infrastructure/iam/http-catalog-authorization.js';
import { createPatientPortalModule } from './create-patient-portal-module.js';
export function createAccessContainer(config: AccessConfig) {
  const authorization = new HttpCatalogAuthorization(config.iam);
  const appointmentRepository = new MongoAppointmentRepository(mongoose.connection);
  const facilities = new MongoCatalogReadRepository();
  const patients = new HttpBookingPatientDirectory(config.iam);
  const doctors = new HttpPractitionerDirectory(config.iam);
  const slots = new MongoAppointmentSlotRepository(mongoose.connection);
  return {
    patientPortalRouter: createPatientPortalModule(mongoose.connection, config.iam).router,
    queueUseCases: new QueueUseCases(authorization, new MongoQueueRepository(mongoose.connection)),
    receptionUseCases: new ReceptionUseCases(authorization, facilities, appointmentRepository, patients, doctors, new MongoReceptionRepository(mongoose.connection)),
    rescheduleAppointmentUseCase: new RescheduleAppointmentUseCase(authorization, facilities, patients, doctors, slots, appointmentRepository),
    appointmentUseCases: new AppointmentUseCases(authorization, facilities, patients, doctors, slots, appointmentRepository),
    appointmentSlotUseCases: new AppointmentSlotUseCases(authorization, new MongoCatalogReadRepository(), new HttpPractitionerDirectory(config.iam), new MongoDoctorScheduleRepository(mongoose.connection), new MongoAppointmentSlotRepository(mongoose.connection)),
    doctorScheduleUseCases: new DoctorScheduleUseCases(authorization, new MongoCatalogReadRepository(), new HttpPractitionerDirectory(config.iam), new MongoDoctorScheduleRepository(mongoose.connection)),
    serviceCatalogUseCases:new ServiceCatalogUseCases(authorization,new MongoCatalogReadRepository(),new MongoServiceCatalogRepository(mongoose.connection)),
    checkReadinessUseCase:new CheckReadinessUseCase(new MongoDatabaseHealth(mongoose.connection)),
    readCatalogUseCase:new ReadCatalogUseCase(authorization,new MongoCatalogReadRepository()),
    writeCatalogUseCase:new WriteCatalogUseCase(authorization,new MongoCatalogWriteRepository(mongoose.connection)),
  };
}
