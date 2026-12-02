import { registerDiagnosticIssueRoutes } from './register-diagnostic-issue.routes.js';
import type { DiagnosticIssueUseCases } from '../../application/usecases/diagnostic-issue.use-cases.js';
import { registerDiagnosticDraftRoutes } from './register-diagnostic-draft.routes.js';
import type { DiagnosticDraftUseCases } from '../../application/usecases/diagnostic-draft.use-cases.js';
import { registerPrescriptionPrintRoutes } from './register-prescription-print.routes.js';
import type { PrescriptionPrintUseCase } from '../../application/usecases/prescription-print.use-case.js';
import { registerPrescriptionReplacementRoutes } from './register-prescription-replacement.routes.js';
import type { PrescriptionReplacementUseCases } from '../../application/usecases/prescription-replacement.use-cases.js';
import { registerPrescriptionRevocationRoutes } from './register-prescription-revocation.routes.js';
import type { PrescriptionRevocationUseCases } from '../../application/usecases/prescription-revocation.use-cases.js';
import type { PrescriptionSigningUseCases } from '../../application/usecases/prescription-signing.use-cases.js';
import type { PrescriptionDraftUseCases } from '../../application/usecases/prescription-draft.use-cases.js';
import { registerClinicalDiagnosisRoutes } from './register-clinical-diagnosis.routes.js';
import type { ClinicalDiagnosisUseCases } from '../../application/usecases/clinical-diagnosis.use-cases.js';
import { registerClinicalHistoryRoutes } from './register-clinical-history.routes.js';
import type { ClinicalHistoryUseCases } from '../../application/usecases/clinical-history.use-cases.js';
import type { PatientAlertUseCases } from '../../application/usecases/patient-alert.use-cases.js';
import { registerPatientAlertRoutes } from './register-patient-alert.routes.js';
import { Router, json, type Router as ExpressRouter } from 'express';
import { registerPrescriptionSigningRoutes } from './register-prescription-signing.routes.js';
import { registerPrescriptionDraftRoutes } from './register-prescription-draft.routes.js';
import type { ClinicalAmendmentUseCases } from '../../application/usecases/clinical-amendment.use-cases.js';
import { registerClinicalAmendmentRoutes } from './register-clinical-amendment.routes.js';
import type { ClinicalObservationUseCases } from '../../application/usecases/clinical-observation.use-cases.js';
import { registerClinicalObservationRoutes } from './register-clinical-observation.routes.js';
import type { ClinicalRecordUseCases } from '../../application/usecases/clinical-record.use-cases.js';
import type { ClinicalSigningUseCases } from '../../application/usecases/clinical-signing.use-cases.js';
import { bearer, requireJson } from './clinical-request.js';
import { registerClinicalSigningRoutes } from './register-clinical-signing.routes.js';
import { clinicalErrorHandler } from './clinical-error.middleware.js';
import { registerNursingIntakeRoutes } from './register-nursing-intake.routes.js';
import { NursingIntakeUseCases } from '../../application/usecases/nursing-intake.use-cases.js';
import { JourneyClinicalPlanUseCases } from '../../application/usecases/journey-clinical-plan.use-cases.js';
import { registerJourneyClinicalPlanRoutes } from './register-journey-clinical-plan.routes.js';
export function createClinicalRouter(
  useCases: ClinicalRecordUseCases,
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
  const router = Router();
  router.get('/visits/:id/context', async (req, res) =>
    res.json({ data: await useCases.context(bearer(req), req.params.id, req.query) }),
  );
  router.get('/visits/:id/record', async (req, res) =>
    res.json({ data: await useCases.read(bearer(req), req.params.id, req.query) }),
  );
  router.post(
    '/visits/:id/record/open',
    requireJson,
    json({ limit: '1kb', inflate: false, strict: true }),
    async (req, res) => {
      const result = await useCases.open(
        bearer(req),
        req.params.id,
        req.body,
        req.query,
        res.locals.correlationId,
      );
      res
        .location(`/clinical/visits/${result.record.visitId}/record`)
        .status(result.created ? 201 : 200)
        .json({
          data: { record: result.record, visit: result.visit },
          created: result.created,
        });
    },
  );
  router.put(
    '/visits/:id/record/draft',
    requireJson,
    json({ limit: '160kb', inflate: false, strict: true }),
    async (req, res) => {
      const r = await useCases.saveDraft(
        bearer(req),
        req.params.id,
        req.body,
        req.query,
        req.get('idempotency-key'),
        res.locals.correlationId,
      );
      res
        .location(`/clinical/visits/${r.summary.record.visitId}/record`)
        .status(200)
        .json({ data: r.summary, replayed: r.replayed });
    },
  );
  router.get('/visits/:id/record/draft-history', async (req, res) => {
    const r = await useCases.draftHistory(bearer(req), req.params.id, req.query);
    res.json({
      data: r.items,
      pagination: { page: r.page, limit: r.limit, hasMore: r.hasMore },
    });
  });
  router.get('/visits/:id/room-workflow',async(req,res)=>res.json({data:await useCases.roomWorkflowStatus(bearer(req),req.params.id,req.query)}));
  for(const [suffix,action] of [['pause','PAUSE'],['resume','RESUME']] as const){
    router.post('/visits/:id/room-workflow/'+suffix,requireJson,json({limit:'2kb',inflate:false,strict:true}),async(req,res)=>res.json({data:await useCases.roomWorkflowAction(bearer(req),req.params.id,action,req.body,req.query,req.get('idempotency-key'),res.locals.correlationId)}));
  }
  if (signing) registerClinicalSigningRoutes(router, signing);
  if (observations) registerClinicalObservationRoutes(router, observations);
  if (alerts) registerPatientAlertRoutes(router, alerts);
  if (history) registerClinicalHistoryRoutes(router, history);
  if (diagnoses) registerClinicalDiagnosisRoutes(router, diagnoses);
  if (amendments) registerClinicalAmendmentRoutes(router, amendments);
  if (prescriptions) registerPrescriptionDraftRoutes(router, prescriptions);
  if (prescriptionSigning) registerPrescriptionSigningRoutes(router, prescriptionSigning);
  if (prescriptionRevocation)
    registerPrescriptionRevocationRoutes(router, prescriptionRevocation);
  if (prescriptionReplacement)
    registerPrescriptionReplacementRoutes(router, prescriptionReplacement);
  if (prescriptionPrint) registerPrescriptionPrintRoutes(router, prescriptionPrint);
  if (diagnostics) registerDiagnosticDraftRoutes(router, diagnostics);
  if (diagnosticIssue) registerDiagnosticIssueRoutes(router, diagnosticIssue);
  if (nursingIntake)registerNursingIntakeRoutes(router, nursingIntake);
  if (journeyPlan) registerJourneyClinicalPlanRoutes(router, journeyPlan);

  router.use(clinicalErrorHandler);
  return router;
}
// SHMS Clinical Pause Resume patch: v1
