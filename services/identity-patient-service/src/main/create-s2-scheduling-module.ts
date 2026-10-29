import mongoose from 'mongoose';
import { AuthorizeS2CatalogUseCase, type S2CatalogAuthorizationDependencies } from '../application/usecases/authorize-s2-catalog.use-case.js';
import { SchedulingPractitionerUseCase } from '../application/usecases/scheduling-practitioner.use-case.js';
import { MongoSchedulingPractitionerRepository } from '../infrastructure/database/mongoose/repositories/mongo-scheduling-practitioner.repository.js';
import { createS2SchedulingDirectoryRouter } from '../presentation/http/routes/s2-scheduling-directory.routes.js';
import { SchedulingPatientUseCase } from '../application/usecases/scheduling-patient.use-case.js';
import { MongoSchedulingPatientRepository } from '../infrastructure/database/mongoose/repositories/mongo-scheduling-patient.repository.js';
export function createS2SchedulingModule(dependencies: S2CatalogAuthorizationDependencies, sharedKey: string) {
  const useCase = new SchedulingPractitionerUseCase(new AuthorizeS2CatalogUseCase(dependencies),new MongoSchedulingPractitionerRepository(mongoose.connection));
  const patients = new SchedulingPatientUseCase(new AuthorizeS2CatalogUseCase(dependencies), new MongoSchedulingPatientRepository(mongoose.connection));

  return {router:createS2SchedulingDirectoryRouter(useCase,sharedKey,patients)};
}
