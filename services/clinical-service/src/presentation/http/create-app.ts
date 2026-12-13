import type { DiagnosticIssueUseCases } from '../../application/usecases/diagnostic-issue.use-cases.js';
import type { DiagnosticDraftUseCases } from '../../application/usecases/diagnostic-draft.use-cases.js';
import type { PrescriptionPrintUseCase } from '../../application/usecases/prescription-print.use-case.js';
import type { PrescriptionReplacementUseCases } from '../../application/usecases/prescription-replacement.use-cases.js';
import type { PrescriptionRevocationUseCases } from '../../application/usecases/prescription-revocation.use-cases.js';
import type { PrescriptionSigningUseCases } from '../../application/usecases/prescription-signing.use-cases.js';
import type { PrescriptionDraftUseCases } from '../../application/usecases/prescription-draft.use-cases.js';
import type { ClinicalDiagnosisUseCases } from '../../application/usecases/clinical-diagnosis.use-cases.js';
import type { ClinicalHistoryUseCases } from '../../application/usecases/clinical-history.use-cases.js';
import type { PatientAlertUseCases } from '../../application/usecases/patient-alert.use-cases.js';
import express, { type Router as ExpressRouter } from 'express';
import {registerS5PrescriptionProof} from './s5-prescription-proof.routes.js';
import {registerVisitCompletionEvidence} from './visit-completion-evidence.http.js';
import mongoose from 'mongoose';
import {createNursingDashboardModule} from '../../main/create-nursing-dashboard-module.js';
import {createPatientHistoryModule} from '../../main/create-patient-history-module.js';
import {readClosureSnapshot} from '../../infrastructure/database/mongoose/connection.js';
import {registerVisitCancellationRoute,handleVisitCancellation} from '../../infrastructure/visit-cancellation.js';
import {readClinicalCompletionEvidence} from './visit-completion-evidence.read.js';
import type { ClinicalAmendmentUseCases } from '../../application/usecases/clinical-amendment.use-cases.js';
import type { ClinicalObservationUseCases } from '../../application/usecases/clinical-observation.use-cases.js';
import { randomUUID } from 'node:crypto';
import type { ClinicalRecordUseCases } from '../../application/usecases/clinical-record.use-cases.js';
import type { ClinicalSigningUseCases } from '../../application/usecases/clinical-signing.use-cases.js';
import { createClinicalRouter } from './clinical.routes.js';
import { NursingIntakeUseCases } from '../../application/usecases/nursing-intake.use-cases.js';
import { JourneyClinicalPlanUseCases } from '../../application/usecases/journey-clinical-plan.use-cases.js';
export function createClinicalApp(
  records: ClinicalRecordUseCases,
  isReady: () => Promise<boolean>,
  signing?: ClinicalSigningUseCases,
  observations?: ClinicalObservationUseCases,
  alerts?: PatientAlertUseCases,
  history?: ClinicalHistoryUseCases,
  diagnoses?: ClinicalDiagnosisUseCases,
  amendments?: ClinicalAmendmentUseCases,
  prescriptions?: PrescriptionDraftUseCases,
  prescriptionSigning?: PrescriptionSigningUseCases,
  prescriptionRevocation?: PrescriptionRevocationUseCases,
  prescriptionReplacement?: PrescriptionReplacementUseCases,
  prescriptionPrint?: PrescriptionPrintUseCase,
  diagnostics?: DiagnosticDraftUseCases,
  diagnosticIssue?: DiagnosticIssueUseCases,
  nursingIntake?: NursingIntakeUseCases,
  journeyPlan?: JourneyClinicalPlanUseCases,
) {
  const app = express();
  app.disable('x-powered-by');
  app.set('query parser', 'simple');
  app.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.locals.correlationId = randomUUID();
    res.set('X-Request-Id', res.locals.correlationId);
    next();
  });
  app.get('/health', (_req, res) => res.json({ service: 'clinical', status: 'ok' }));
  app.get('/health/ready', async (_req, res) => {
    let ready = false;
    try {
      ready = await isReady();
    } catch {}
    res.status(ready ? 200 : 503).json({
      service: 'clinical',
      status: ready ? 'ready' : 'not_ready',
      database: 'shms_clinical',
    });
  });
  registerVisitCompletionEvidence(app,'VISIT_COMPLETION_S3_KEY','S3_EVIDENCE_V2',readClinicalCompletionEvidence);
  registerVisitCancellationRoute(app,'VISIT_COMPLETION_S3_KEY',(action,b)=>{const db=mongoose.connection.db;if(!db)throw Error('S3_UNAVAILABLE');return handleVisitCancellation(db,readClosureSnapshot,'global',action,b);});
  registerS5PrescriptionProof(app);
  app.use('/clinical/nursing/dashboard',createNursingDashboardModule(mongoose.connection));
  app.use('/clinical/patient',createPatientHistoryModule(mongoose.connection));
  app.use(
    '/clinical',
    createClinicalRouter(
      records,
      signing,
      observations,
      alerts,
      history,
      diagnoses,
      amendments,
      prescriptions,
      prescriptionSigning,
      prescriptionRevocation,
      prescriptionReplacement,
      prescriptionPrint,
      diagnostics,
      diagnosticIssue,
      nursingIntake,
      journeyPlan,
    ),
  );
  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint không tồn tại' } });
  });
  return app;
}
