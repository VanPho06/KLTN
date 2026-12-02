import { MongoClinicalRoomWorkflow } from '../infrastructure/database/mongoose/mongo-clinical-room-workflow.js';
import {HttpS5PrescribingDrugCatalog} from '../infrastructure/catalog/http-s5-prescribing-drug-catalog.js';
import { createDiagnosticPriceCheck } from '../infrastructure/http/http-diagnostic-price-check.js';
import { DiagnosticIssueUseCases } from '../application/usecases/diagnostic-issue.use-cases.js';
import { MongoDiagnosticIssueRepository } from '../infrastructure/database/mongoose/mongo-diagnostic-issue.repository.js';
import { DiagnosticDraftUseCases } from '../application/usecases/diagnostic-draft.use-cases.js';
import { MongoDiagnosticDraftRepository } from '../infrastructure/database/mongoose/mongo-diagnostic-draft.repository.js';
import { HttpDiagnosticCatalog } from '../infrastructure/http/http-diagnostic-catalog.js';
import { PrescriptionPrintUseCase } from '../application/usecases/prescription-print.use-case.js';
import { PrescriptionReplacementUseCases } from '../application/usecases/prescription-replacement.use-cases.js';
import { MongoPrescriptionReplacementRepository } from '../infrastructure/database/mongoose/mongo-prescription-replacement.repository.js';
import { PrescriptionRevocationUseCases } from '../application/usecases/prescription-revocation.use-cases.js';
import { MongoPrescriptionRevocationRepository } from '../infrastructure/database/mongoose/mongo-prescription-revocation.repository.js';
import { PatientAlertUseCases } from '../application/usecases/patient-alert.use-cases.js';
import { MongoPatientAlertRepository } from '../infrastructure/database/mongoose/mongo-patient-alert.repository.js';
import mongoose from 'mongoose';
import { PrescriptionSigningUseCases } from '../application/usecases/prescription-signing.use-cases.js';
import { MongoPrescriptionSigningRepository } from '../infrastructure/database/mongoose/mongo-prescription-signing.repository.js';
import { PrescriptionDraftUseCases } from '../application/usecases/prescription-draft.use-cases.js';
import { MongoPrescriptionDraftRepository } from '../infrastructure/database/mongoose/mongo-prescription-draft.repository.js';
import {
  DemoPrescribingDrugCatalog,
  DisabledPrescribingDrugCatalog,
} from '../infrastructure/catalog/demo-prescribing-drug-catalog.js';
import { ClinicalAmendmentUseCases } from '../application/usecases/clinical-amendment.use-cases.js';
import { MongoClinicalAmendmentRepository } from '../infrastructure/database/mongoose/mongo-clinical-amendment.repository.js';
import { ClinicalDiagnosisUseCases } from '../application/usecases/clinical-diagnosis.use-cases.js';
import { MongoClinicalDiagnosisRepository } from '../infrastructure/database/mongoose/mongo-clinical-diagnosis.repository.js';
import { ClinicalHistoryUseCases } from '../application/usecases/clinical-history.use-cases.js';
import { MongoClinicalHistoryRepository } from '../infrastructure/database/mongoose/mongo-clinical-history.repository.js';
import { ClinicalObservationUseCases } from '../application/usecases/clinical-observation.use-cases.js';
import { MongoClinicalObservationRepository } from '../infrastructure/database/mongoose/mongo-clinical-observation.repository.js';
import type { ClinicalConfig } from './config.js';
import { HttpClinicalContext } from '../infrastructure/http/http-clinical-context.js';
import { MongoClinicalRecordRepository } from '../infrastructure/database/mongoose/mongo-clinical-record.repository.js';
import { ClinicalRecordUseCases } from '../application/usecases/clinical-record.use-cases.js';
import { ClinicalSigningUseCases } from '../application/usecases/clinical-signing.use-cases.js';
import { MongoClinicalSigningRepository } from '../infrastructure/database/mongoose/mongo-clinical-signing.repository.js';
import { NursingIntakeUseCases } from '../application/usecases/nursing-intake.use-cases.js';
import { MongoNursingIntakeRepository } from '../infrastructure/database/mongoose/mongo-nursing-intake.repository.js';
import { HttpNursingContext } from '../infrastructure/http/http-nursing-context.js';
import { JourneyClinicalPlanUseCases } from '../application/usecases/journey-clinical-plan.use-cases.js';
import { MongoJourneyClinicalPlanRepository } from '../infrastructure/database/mongoose/mongo-journey-clinical-plan.repository.js';
export function createClinicalContainer(config: ClinicalConfig) {
  const contexts = new HttpClinicalContext(config.access);
  const records = new MongoClinicalRecordRepository(mongoose.connection);
  const signing = new MongoClinicalSigningRepository(mongoose.connection);
  const prescriptionReader = new MongoPrescriptionSigningRepository(mongoose.connection);
  if (config.drugCatalogMode==='s5' && !config.s5DrugCatalog) throw new Error('S5 catalog config missing');
  const drugCatalog = config.drugCatalogMode==='s5' ? new HttpS5PrescribingDrugCatalog(config.s5DrugCatalog!) : config.drugCatalogMode==='demo' ? new DemoPrescribingDrugCatalog() : new DisabledPrescribingDrugCatalog();
  return {
     journeyPlan: new JourneyClinicalPlanUseCases(
      contexts,
      new MongoJourneyClinicalPlanRepository(mongoose.connection),
    ),
    nursingIntake: new NursingIntakeUseCases(
    new HttpNursingContext(config.access),
    new MongoNursingIntakeRepository(mongoose.connection),
  ),
    diagnosticIssue: new DiagnosticIssueUseCases(
      contexts,
      new MongoDiagnosticIssueRepository(mongoose.connection),
      new HttpDiagnosticCatalog(config.access),
      createDiagnosticPriceCheck(),
    ),
    diagnostics: new DiagnosticDraftUseCases(
      contexts,
      new MongoDiagnosticDraftRepository(mongoose.connection),
      new HttpDiagnosticCatalog(config.access),
    ),
    prescriptionPrint: new PrescriptionPrintUseCase(contexts, prescriptionReader),
    prescriptionReplacement: new PrescriptionReplacementUseCases(
      contexts,
      new MongoPrescriptionReplacementRepository(mongoose.connection),
      drugCatalog,
    ),
    prescriptionRevocation: new PrescriptionRevocationUseCases(
      contexts,
      new MongoPrescriptionRevocationRepository(mongoose.connection),
    ),
    prescriptionSigning: new PrescriptionSigningUseCases(
      contexts,
      prescriptionReader,
      drugCatalog,
    ),
    prescriptions: new PrescriptionDraftUseCases(
      contexts,
      new MongoPrescriptionDraftRepository(mongoose.connection),
      drugCatalog,
    ),
    amendments: new ClinicalAmendmentUseCases(
      contexts,
      new MongoClinicalAmendmentRepository(mongoose.connection),
    ),
    diagnoses: new ClinicalDiagnosisUseCases(
      contexts,
      new MongoClinicalDiagnosisRepository(mongoose.connection),
    ),
    history: new ClinicalHistoryUseCases(
      contexts,
      new MongoClinicalHistoryRepository(mongoose.connection),
    ),
    alerts: new PatientAlertUseCases(
      contexts,
      new MongoPatientAlertRepository(mongoose.connection),
    ),
    observations: new ClinicalObservationUseCases(
      contexts,
      new MongoClinicalObservationRepository(mongoose.connection),
    ),
    records: new ClinicalRecordUseCases(contexts, records,new MongoClinicalRoomWorkflow(mongoose.connection,contexts,config.access)),
    signing: new ClinicalSigningUseCases(contexts, records, signing),
    
  };
}
// SHMS Clinical Pause Resume patch: v1
// SHMS Billing Workspace B patch: v1
