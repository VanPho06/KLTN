import mongoose from 'mongoose';
import type { Express } from 'express';
import type { S2CatalogAuthorizationDependencies } from '../application/usecases/authorize-s2-catalog.use-case.js';
import { AuthorizeS3ClinicalUseCase } from '../application/usecases/authorize-s3-clinical.use-case.js';
import { MongoClinicalDoctorRepository } from '../infrastructure/database/mongoose/repositories/mongo-clinical-doctor.repository.js';
import { createS3ClinicalAuthorizationRouter } from '../presentation/http/routes/s3-clinical-authorization.routes.js';
export function registerS3ClinicalRoutes(app: Express, dependencies: S2CatalogAuthorizationDependencies) {
  const useCase = new AuthorizeS3ClinicalUseCase(dependencies,new MongoClinicalDoctorRepository(mongoose.connection));
  app.use('/internal/s3/clinical',createS3ClinicalAuthorizationRouter(useCase,process.env.IAM_S3_SHARED_KEY ?? ''));
}
