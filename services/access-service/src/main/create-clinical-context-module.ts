import { ClinicalDiagnosticCatalogUseCases } from '../application/usecases/clinical-diagnostic-catalog.use-cases.js';
import { MongoClinicalDiagnosticCatalog } from '../infrastructure/database/mongoose/repositories/mongo-clinical-diagnostic-catalog.js';
import mongoose from 'mongoose';
import { HttpClinicalAuthorization } from '../infrastructure/iam/http-clinical-authorization.js';
import { MongoReceptionRepository } from '../infrastructure/database/mongoose/repositories/mongo-reception.repository.js';
import { MongoCatalogReadRepository } from '../infrastructure/database/mongoose/repositories/mongo-catalog-read.repository.js';
import { ClinicalVisitContextUseCase } from '../application/usecases/clinical-visit-context.use-case.js';
import { createClinicalContextRouter } from '../presentation/http/clinical-context.routes.js';
export function createClinicalContextModule(
  iamBaseUrl: string,
  env: NodeJS.ProcessEnv = process.env,
) {
  const sharedKey = env.IAM_S3_SHARED_KEY ?? '';
  if (!/^[a-f0-9]{64}$/i.test(sharedKey)) throw new Error('Thiếu IAM_S3_SHARED_KEY hợp lệ');
  const authorization = new HttpClinicalAuthorization({
    baseUrl: iamBaseUrl,
    sharedKey,
    timeoutMs: 3000,
  });
  const useCase = new ClinicalVisitContextUseCase(
    authorization,
    new MongoReceptionRepository(mongoose.connection),
    new MongoCatalogReadRepository(),
  );
  return createClinicalContextRouter(
    useCase,
    env.ACCESS_S3_SHARED_KEY ?? '',
    new ClinicalDiagnosticCatalogUseCases(useCase, new MongoClinicalDiagnosticCatalog()),
  );
}
