import type { Connection } from "mongoose";
import type { IamCatalogConfig } from "../infrastructure/iam/http-catalog-authorization.js";
import { HttpPatientPortalDirectory } from "../infrastructure/iam/http-patient-portal-directory.js";
import { MongoAppointmentRepository } from "../infrastructure/database/mongoose/repositories/mongo-appointment.repository.js";
import { MongoPatientPortalReadRepository } from "../infrastructure/database/mongoose/repositories/mongo-patient-portal-read.repository.js";
import { PatientPortalUseCases } from "../application/usecases/patient-portal.use-cases.js";
import { createPatientPortalRouter } from "../presentation/http/patient-portal.routes.js";
export function createPatientPortalModule(
  connection: Connection,
  iam: IamCatalogConfig,
) {
  // [DYNAMIC_DIRECTORY] Không cấu hình danh sách facilityId/doctorId trong .env.
  const directory = new HttpPatientPortalDirectory(iam),
    appointments = new MongoAppointmentRepository(connection);
  const reads = new MongoPatientPortalReadRepository(
    connection,
    directory,
    appointments,
  );
  const useCases = new PatientPortalUseCases(directory, reads, appointments);
  return { useCases, router: createPatientPortalRouter(useCases) };
}
