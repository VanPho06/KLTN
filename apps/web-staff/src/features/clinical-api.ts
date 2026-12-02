/** S3 Clinical Service. All requests use the authenticated API Gateway client. */
import axios from 'axios';
import { authenticatedGateway } from '../lib/auth.api';

export interface ClinicalVisit {
  id: string; visitCode: string; patientId: string; doctorId: string;
  status: string; version: number; serviceDate: string; timeZone: string;
  patientSnapshot: { patientCode: string; fullName: string };
}
export interface ClinicalRecord {
  id: string; visitId: string; status: 'DRAFT' | 'IN_PROGRESS' | 'SIGNED' | 'AMENDED';
  version: number; updatedAt: string; signedAt: string | null;
  draftContent: DraftContent;
  draftDiagnoses?: Diagnosis[];
}
export type DraftContent = {
  chiefComplaint: string; history: string; examination: string;
  assessment: string; plan: string; followUp: string;
};
export const EMPTY_DRAFT: DraftContent = {
  chiefComplaint: '', history: '', examination: '', assessment: '', plan: '', followUp: '',
};
export interface Diagnosis {
  itemId: string; code: string | null; text: string; type: 'PRIMARY' | 'SECONDARY';
}
export interface DiagnosisView {
  diagnoses: Diagnosis[]; canEdit: boolean; recordVersion: number; visitVersion: number;
}
export type ObservationType = 'HEIGHT' | 'WEIGHT' | 'TEMPERATURE' | 'BLOOD_PRESSURE' | 'HEART_RATE' | 'RESPIRATORY_RATE' | 'SPO2';
export interface Observation {
  id: string; observationType: ObservationType; value: { number?: number; systolic?: number; diastolic?: number; unit: string };
  measuredAt: string; status: string; version: number; isCurrent?: boolean;
  recordedBy?: string; correctionOfId?: string|null; correctionReason?: string|null; createdAt?:string;
}
export interface ObservationList {
  recordVersion: number; visitVersion: number; items: Observation[];
}
export interface PatientAlert {
  id: string; alertType: 'ALLERGY' | 'DRUG_REACTION' | 'CLINICAL_RISK' | 'OTHER';
  description: string; code: string | null; severity: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL' | 'UNSPECIFIED';
  status: string; version: number; sourceVisitId?:string|null;
}
export interface PatientAlertList { alertRevision: number; items: PatientAlert[]; hasMore: boolean; }
export interface Drug { id: string; drugCode: string; displayName: string; strength: string; dosageForm: string; baseUnit: string; }
export interface PrescriptionItem {
  itemId: string; drugId: string; dose: string; frequency: string; timesOfDay: string[];
  durationDays: number; prescribedQuantity: string; instruction: string;
}
export interface Prescription {
  id: string; prescriptionNo: string; version: number; status: 'DRAFT' | 'SIGNED' | 'REVOKED';
  items: (PrescriptionItem & { drugSnapshot?: { displayName?: string; strength?: string }; dispensedQuantity?: string; unit?: string })[];
  demoOnly?: boolean;
}
export interface PrescriptionDraftRead {
  prescription: Prescription | null; canEdit: boolean; recordVersion: number; visitVersion: number;
}
export interface PrescriptionList { prescriptions: Prescription[]; }
export interface SignReadiness {
  canSign: boolean; blockers: string[]; missingFields: string[]; recordVersion: number;
  visitVersion: number; alertReview: { revision: number; activeAlerts: PatientAlert[] };
}
export interface PrescriptionSignReadiness extends SignReadiness { prescriptionVersion: number; prescriptionId: string; demoOnly: boolean; }
export interface DiagnosticService { id: string; name: string; serviceCode: string; serviceType: 'LAB' | 'IMAGING'; version: number; }
export interface DiagnosticItem {
  itemId: string; serviceId: string; expectedCatalogVersion: number;
  priority: 'ROUTINE' | 'URGENT'; clinicalIndication: string;
}
export interface DiagnosticDraft {
  id: string; version: number;
  items: (Omit<DiagnosticItem, 'expectedCatalogVersion'> & { serviceSnapshot?: { name: string; version: number; serviceType: string } })[];
}
export interface DiagnosticDraftRead { draft: DiagnosticDraft | null; canEdit: boolean; recordVersion: number; visitVersion: number; }
export interface DiagnosticOrder { orderId: string; orderNo: string; status: string; issuedAt: string; itemCount: number; }
export interface HistoricalAlertOverlay { targetId:string; action:'CORRECT'|'VOID'; reason:string; correctedBy:string; correctedAt:string; content?:Pick<PatientAlert,'alertType'|'code'|'description'|'severity'>; }
export interface SignedClinicalVersion { id:string; versionNumber:number; signedAt:string; signedBy:string; visitId:string; contentSnapshot:DraftContent; diagnoses:Diagnosis[]; snapshotSchemaVersion:1|2|3|4; observationSnapshot:Observation[]|null; alertSnapshot:PatientAlert[]|null; historicalAlertOverlay?:HistoricalAlertOverlay[]; amendmentReason:string|null; }
export interface ClinicalVersionsPage {latestSignedVersionId:string;recordVersion:number;visitVersion:number;items:{signedVersionId:string;versionNumber:number;signedAt:string;amendmentReason:string|null;isCurrent:boolean}[];pagination:{page:number;limit:number;hasMore:boolean};}
export interface ClinicalHistoryPage {items:ClinicalHistoryEntry[];pagination:{limit:number;hasMore:boolean;nextCursor:string|null};}
export interface RoomWorkflowState {key:string;actorAccountId:string;action:'PAUSE'|'RESUME';state:'PENDING'|'APPLIED'|'REJECTED';expectedVersion:number;expectedVisitVersion:number;minVisitVersion:number;queueEntryId:string|null;visitStatusAfter:string|null;}
export interface RoomWorkflowStatus {visitStatus:string;visitVersion:number;recordVersion:number|null;state:RoomWorkflowState|null;pendingResults:number;orderCount:number;canPause:boolean;canResume:boolean;}
export interface ClinicalHistoryEntry { clinicalRecordId: string; visitId: string; signedAt: string; versionNumber: number; chiefComplaintSummary: string; assessmentSummary: string; }

const path = (visitId: string, suffix = '') => `/clinical/visits/${encodeURIComponent(visitId)}${suffix}`;
const resource = (id: string) => encodeURIComponent(id);
function keyHeaders(key: string) { return { headers: { 'Idempotency-Key': key } }; }
async function get<T>(url: string, params?: Record<string, unknown>): Promise<T> {
  const response = await authenticatedGateway.get<{ data: T }>(url, { params });
  return response.data.data;
}
// Preserve the key for an identical retried write when its outcome is unknown (e.g. timeout).
// Clear after a confirmed response, or when the signed-in staff account changes.
const retryKeys = new Map<string, string>();
export function clearClinicalRetryKeys() { retryKeys.clear(); }
async function write<T>(method: 'post' | 'put', url: string, body: unknown, key?: string): Promise<T> {
  const fingerprint = key ? `${method}:${url}:${JSON.stringify(body)}` : '';
  const stableKey = key ? (retryKeys.get(fingerprint) ?? key) : undefined;
  if (stableKey) retryKeys.set(fingerprint, stableKey);
  try {
    const response = await authenticatedGateway.request<{ data: T }>({
      url, method, data: body, ...(stableKey ? keyHeaders(stableKey) : {}),
    });
    if (stableKey) retryKeys.delete(fingerprint);
    return response.data.data;
  } catch (error) {
    // Deterministic user/permission/validation errors did not commit; do not pin the key.
    if (axios.isAxiosError(error) && error.response && error.response.status >= 400 && error.response.status < 500 && error.response.status !== 409) {
      retryKeys.delete(fingerprint);
    }
    throw error;
  }
}
export function clinicalError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const response = error.response?.data as { error?: { code?: string; message?: string } } | undefined;
    if (response?.error?.code === 'INVALID_VISIT_STATE') return 'Trạng thái lượt khám không cho phép thao tác này.';
    if (response?.error?.code === 'INVALID_RECORD_STATE') return 'Phiếu đã ký hoặc không ở trạng thái có thể chỉnh sửa.';
    if (response?.error?.code === 'VERSION_CONFLICT') return 'Dữ liệu đã thay đổi. Hãy tải lại trước khi thao tác tiếp.';
    if (error.response?.status === 403) return 'Tài khoản không có quyền S3 hoặc bạn không phải bác sĩ được phân công lượt khám này.';
    if (error.response?.status === 404) return 'Không tìm thấy dữ liệu. Kiểm tra API Gateway, lượt khám và trạng thái phiếu.';
    return response?.error?.message || `Không thể gọi Clinical Service (${error.response?.status ?? 'mất kết nối'}).`;
  }
  return error instanceof Error ? error.message : 'Có lỗi xảy ra.';
}
export function isRecordMissing(error: unknown): boolean {
  if (!axios.isAxiosError(error) || error.response?.status !== 404) return false;
  const body = error.response.data as { error?: { code?: string } } | undefined;
  return body?.error?.code === 'RECORD_NOT_FOUND';
}
export const clinicalApi = {
  roomWorkflow: (id:string)=>get<RoomWorkflowStatus>(path(id,'/room-workflow')),
  roomWorkflowAction: (id:string,action:'PAUSE'|'RESUME',body:{expectedVersion:number;expectedVisitVersion:number},key:string)=>authenticatedGateway.post<{data:RoomWorkflowState}>(path(id,'/room-workflow/'+action.toLowerCase()),body,keyHeaders(key)).then(r=>r.data.data),
  context: (id: string) => get<{ visit: ClinicalVisit }>(path(id, '/context')),
  record: (id: string) => get<{ record: ClinicalRecord; visit: ClinicalVisit }>(path(id, '/record')),
  open: (id: string, expectedVisitVersion: number) => write<{ record: ClinicalRecord; visit: ClinicalVisit }>('post', path(id, '/record/open'), { expectedVisitVersion }),
  saveDraft: (id: string, body: { expectedVersion: number; expectedVisitVersion: number; draftContent: DraftContent }, key: string) => write<{record:ClinicalRecord;visitVersionAtSave:number}>('put', path(id, '/record/draft'), body, key),
  diagnoses: (id: string) => get<DiagnosisView>(path(id, '/record/diagnoses')),
  saveDiagnoses: (id: string, body: { expectedVersion: number; expectedVisitVersion: number; diagnoses: Diagnosis[]; reason: string }, key: string) => write('put', path(id, '/record/diagnoses'), body, key),
  observations: (id: string, view: 'current' | 'history' = 'current') => get<ObservationList>(path(id, '/observations'), { view }),
  recordObservationBatch: (id:string,body:unknown,key:string) => write<{recordVersion:number;observations:Observation[]}>('post',path(id,'/observations/batch'),body,key),
  recordObservation: (id: string, body: unknown, key: string) => write('post', path(id, '/observations'), body, key),
  changeObservation: (id: string, observationId: string, action: 'corrections' | 'void', body: unknown, key: string) => write('post', path(id, `/observations/${resource(observationId)}/${action}`), body, key),
  alerts: (id: string) => get<PatientAlertList>(path(id, '/patient-alerts'), { view: 'active', page: 1, limit: 50 }),
  addAlert: (id: string, body: unknown, key: string) => write('post', path(id, '/patient-alerts'), body, key),
  changeAlert: (id: string, alertId: string, action: 'update' | 'verify' | 'resolve' | 'void', body: unknown, key: string) => write('post', path(id, `/patient-alerts/${resource(alertId)}/${action}`), body, key),
  signReadiness: (id: string) => get<SignReadiness>(path(id, '/record/sign-readiness')),
  signRecord: (id: string, body: unknown, key: string) => write('post', path(id, '/record/sign'), body, key),
  signed: (id: string) => get<SignedClinicalVersion>(path(id, '/record/signed/latest')),
  versions: (id: string,page=1) => get<ClinicalVersionsPage>(path(id, '/record/versions'), { page, limit: 20 }),
  version: (id:string,versionId:string) => get<{signedVersion:SignedClinicalVersion}>(path(id,`/record/versions/${resource(versionId)}`)),
  amendRecord: (id: string, body: unknown, key: string) => write('post', path(id, '/record/amendments'), body, key),
  history: (id: string,cursor?:string|null) => get<ClinicalHistoryPage>(path(id, '/patient-history'), { limit: 20,...(cursor?{cursor}:{}) }),
  historyDetail: (id:string,recordId:string) => get<{signedVersion:SignedClinicalVersion}>(path(id,`/patient-history/${resource(recordId)}`)),
  drugs: (id: string, q: string) => get<{ items: Drug[] }>(path(id, '/prescribing-drugs'), { q, limit: 30 }),
  prescriptionDraft: (id: string) => get<PrescriptionDraftRead>(path(id, '/prescriptions/draft')),
  prescriptions: (id: string) => get<PrescriptionList>(path(id, '/prescriptions')),
  savePrescription: (id: string, body: unknown, key: string) => write('put', path(id, '/prescriptions/draft'), body, key),
  prescriptionReadiness: (id: string, rxId: string) => get<PrescriptionSignReadiness>(path(id, `/prescriptions/${resource(rxId)}/sign-readiness`)),
  signPrescription: (id: string, rxId: string, body: unknown, key: string) => write('post', path(id, `/prescriptions/${resource(rxId)}/sign`), body, key),
  revokeReadiness: (id: string, rxId: string) => get<{ canRevoke: boolean; blockers: string[]; recordVersion: number; visitVersion: number; prescriptionVersion: number }>(path(id, `/prescriptions/${resource(rxId)}/revoke-readiness`)),
  revokePrescription: (id: string, rxId: string, body: unknown, key: string) => write('post', path(id, `/prescriptions/${resource(rxId)}/revoke`), body, key),
  replacementReadiness: (id: string, rxId: string) => get<{ canReplace: boolean; blockers: string[]; recordVersion: number; visitVersion: number; sourcePrescriptionVersion: number }>(path(id, `/prescriptions/${resource(rxId)}/replacement-readiness`)),
  replacePrescription: (id: string, rxId: string, body: unknown, key: string) => write('post', path(id, `/prescriptions/${resource(rxId)}/replacements`), body, key),
  async downloadPrescription(id: string, rxId: string) {
    // S3 returns a signed HTML print view, not a PDF. Fetch with bearer and save it.
    const response = await authenticatedGateway.get<Blob>(path(id, `/prescriptions/${resource(rxId)}/print`), { responseType: 'blob' });
    const blob = new Blob([response.data], { type: typeof response.headers['content-type'] === 'string' ? response.headers['content-type'] : 'text/html' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `shms-prescription-${rxId}.html`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  },
  diagnosticServices: (id: string, q: string) => get<{ items: DiagnosticService[] }>(path(id, '/diagnostic-services'), { q, limit: 30 }),
  diagnosticDraft: (id: string) => get<DiagnosticDraftRead>(path(id, '/diagnostic-orders/draft')),
  diagnosticOrders: (id: string) => get<DiagnosticOrder[]>(path(id, '/diagnostic-orders'), { page: 1, limit: 20 }),
  saveDiagnostic: (id: string, body: unknown, key: string) => write('put', path(id, '/diagnostic-orders/draft'), body, key),
  issueDiagnostic: (id: string, body: unknown, key: string) => write('post', path(id, '/diagnostic-orders/issue'), body, key),
};
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
// SHMS Clinical Pause Resume patch: v1
