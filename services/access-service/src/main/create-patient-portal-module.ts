import type { Connection } from "mongoose";
import {createPatientHistoryModule} from "./create-patient-history-module.js";
import {HttpPatientPriceDirectory} from "../infrastructure/billing/http-patient-price-directory.js";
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
  const useCases = new PatientPortalUseCases(directory, reads, appointments,new HttpPatientPriceDirectory(process.env.PATIENT_PORTAL_BILLING_BASE_URL??"http://127.0.0.1:3006",process.env.PATIENT_PORTAL_PRICE_KEY??""));
  return { useCases, router: createPatientPortalRouter(useCases,createPatientHistoryModule(connection,directory)) };
}
