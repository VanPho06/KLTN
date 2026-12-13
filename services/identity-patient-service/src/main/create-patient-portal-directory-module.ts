import mongoose from "mongoose";
import type { AuthenticateAccessTokenUseCase } from "../application/usecases/authenticate-access-token.use-case.js";
import { PatientPortalDirectoryUseCase } from "../application/usecases/patient-portal-directory.use-case.js";
import { MongoPatientPortalDirectoryRepository } from "../infrastructure/database/mongoose/repositories/mongo-patient-portal-directory.repository.js";
import { createPatientPortalDirectoryRouter } from "../presentation/http/routes/patient-portal-directory.routes.js";
export function createPatientPortalDirectoryModule(
  auth: Pick<AuthenticateAccessTokenUseCase, "execute">,
  sharedKey: string,
  contextOnly = false,
) {
  return createPatientPortalDirectoryRouter(
    new PatientPortalDirectoryUseCase(
      auth,
      new MongoPatientPortalDirectoryRepository(mongoose.connection),
    ),
    sharedKey,
    contextOnly,
  );
}
