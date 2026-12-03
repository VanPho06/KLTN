import type {
  ClinicalAuthorizationPort,
  ClinicalVisitReader,
  ClinicalIntent,
} from '../ports/clinical-visit-context.port.js';
import type { CatalogReadRepository } from '../ports/catalog-read.repository.js';
import { CatalogError } from '../errors/catalog.error.js';
import { mutationId } from '../validation/catalog-mutation.js';
export class ClinicalVisitContextUseCase {
  constructor(
    private readonly authorization: ClinicalAuthorizationPort,
    private readonly visits: ClinicalVisitReader,
    private readonly facilities: Pick<CatalogReadRepository, 'findFacility'>,
  ) {}
  async execute(token: string, visitId: unknown, intent: ClinicalIntent) {
    const permission =
      intent === 'NURSING_READ' ? 'cln.nursing.read'
        : intent === 'NURSING_WRITE' ? 'cln.nursing.write'
        : intent === 'NURSING_DOCTOR_READ' ? 'cln.nursing.review'
        : intent === 'DIAGNOSTIC_CANCEL' ? 'cln.diagnostic.cancel'
        : intent === 'DIAGNOSTIC_ISSUE'
        ? 'cln.diagnostic.issue'
        : intent === 'DIAGNOSTIC_READ'
          ? 'cln.diagnostic.read'
          : intent === 'DIAGNOSTIC_WRITE'
            ? 'cln.diagnostic.write-draft'
            : intent === 'PRESCRIPTION_REPLACE'
              ? 'cln.prescription.replace'
              : intent === 'PRESCRIPTION_REVOKE'
                ? 'cln.prescription.revoke'
                : intent === 'PRESCRIPTION_SIGN'
                  ? 'cln.prescription.sign'
                  : intent === 'PRESCRIPTION_READ'
                    ? 'cln.prescription.read'
                    : intent === 'PRESCRIPTION_WRITE'
                      ? 'cln.prescription.write-draft'
                      : intent === 'AMEND'
                        ? 'cln.record.amend'
                        : intent === 'DIAGNOSIS_READ'
                          ? 'cln.diagnosis.read'
                          : intent === 'DIAGNOSIS_WRITE'
                            ? 'cln.diagnosis.write'
                            : intent === 'HISTORY_READ'
                              ? 'cln.history.read'
                              : intent === 'ALERT_READ'
                                ? 'cln.alert.read'
                                : intent === 'ALERT_CREATE'
                                  ? 'cln.alert.create'
                                  : intent === 'ALERT_UPDATE'
                                    ? 'cln.alert.update'
                                    : intent === 'ALERT_VERIFY'
                                      ? 'cln.alert.verify'
                                      : intent === 'ALERT_RESOLVE'
                                        ? 'cln.alert.resolve'
                                        : intent === 'ALERT_VOID'
                                          ? 'cln.alert.void'
                                          : intent === 'OBSERVATION_READ'
                                            ? 'cln.observation.read'
                                            : intent === 'OBSERVATION_RECORD'
                                              ? 'cln.observation.record'
                                              : intent === 'OBSERVATION_CORRECT'
                                                ? 'cln.observation.correct'
                                                : intent === 'OBSERVATION_VOID'
                                                  ? 'cln.observation.void'
                                                  : intent === 'OPEN'
                                                    ? 'cln.record.open'
                                                    : (intent === 'SAVE_DRAFT' || intent === 'ROOM_WORKFLOW')
                                                      ? 'cln.record.update-draft'
                                                      : intent === 'SIGN'
                                                        ? 'cln.record.sign'
                                                        : 'cln.record.read';
    const actor = await this.authorization.authorize(token, permission);
    const facility = await this.facilities.findFacility(actor.facilityId);
    if (!facility || facility.status !== 'ACTIVE')
      throw new CatalogError('FACILITY_NOT_AVAILABLE', 'Cơ sở chưa hoạt động');
    const visit = await this.visits.findById(actor.facilityId, mutationId(visitId));
    // Nurse is scoped by ACTIVE facility, role/permission and Visit; doctor stays assignment-bound.
    const nurseIntent = intent === 'NURSING_READ' || intent === 'NURSING_WRITE';
    if ((nurseIntent && actor.jobType !== 'NURSE') || (!nurseIntent && actor.jobType !== 'DOCTOR'))
      throw new CatalogError('FORBIDDEN', 'Vai trò không phù hợp');
    if (!visit || (!nurseIntent && visit.assignment.doctorId !== actor.staffId))
      throw new CatalogError('VISIT_NOT_FOUND', 'Không tìm thấy lượt khám được phân công');
    if (visit.mode !== 'IN_PERSON')
      throw new CatalogError('INVALID_VISIT_STATE', 'S3.1 chỉ hỗ trợ khám trực tiếp');
    // SIGN returns readable states for idempotent replay; S3 checks IN_EXAMINATION before a new signature.
    const allowed =
      intent === 'NURSING_WRITE' ? ['WAITING']
      : intent === 'NURSING_READ' ? ['WAITING', 'IN_EXAMINATION']
      : intent === 'NURSING_DOCTOR_READ' ? ['IN_EXAMINATION', 'WAITING_RESULTS', 'CLINICALLY_COMPLETED', 'CLOSED']
      : intent === 'ROOM_WORKFLOW' ? ['WAITING','IN_EXAMINATION','WAITING_RESULTS','CLINICALLY_COMPLETED','CLOSED']
      : intent === 'SAVE_DRAFT' ? ['IN_EXAMINATION','WAITING_RESULTS']
      : intent === 'HISTORY_READ'
        ? ['IN_EXAMINATION', 'WAITING_RESULTS', 'CLINICALLY_COMPLETED', 'CLOSED']
        : intent === 'AMEND' ||
            intent === 'READ' ||
            intent.startsWith('PRESCRIPTION_') ||
            intent.startsWith('DIAGNOSTIC_') ||
            intent === 'SIGN' ||
            intent.startsWith('DIAGNOSIS_') ||
            intent.startsWith('OBSERVATION_') ||
            intent.startsWith('ALERT_')
          ? ['IN_EXAMINATION', 'WAITING_RESULTS', 'CLINICALLY_COMPLETED', 'CLOSED']
          : ['IN_EXAMINATION'];
    if (!allowed.includes(visit.status))
      throw new CatalogError(
        'INVALID_VISIT_STATE',
        'Lượt khám chưa ở trạng thái cho phép mở/xem phiếu',
      );
    if (
      ((intent === 'HISTORY_READ' && ['IN_EXAMINATION', 'WAITING_RESULTS'].includes(visit.status)) ||
        intent === 'SAVE_DRAFT' ||
        (intent === 'ROOM_WORKFLOW' && ['WAITING','IN_EXAMINATION','WAITING_RESULTS'].includes(visit.status)) ||
        ((intent.startsWith('PRESCRIPTION_') ||
          intent.startsWith('DIAGNOSTIC_') ||
          intent === 'AMEND' ||
          intent.startsWith('DIAGNOSIS_') ||
          intent === 'SIGN' ||
          intent.startsWith('OBSERVATION_') ||
          intent.startsWith('ALERT_')) &&
          visit.status === 'IN_EXAMINATION')) &&
      (visit.clinicallyCompletedAt || visit.closedAt || visit.cancelledAt || visit.cancelReason)
    )
      throw new CatalogError(
        'VISIT_DATA_INCONSISTENT',
        'Lượt khám mang mốc hoàn tất/hủy không phù hợp',
      );
    if (
      (intent === 'ROOM_WORKFLOW' || intent === 'HISTORY_READ' || intent === 'AMEND' ||
        intent.startsWith('PRESCRIPTION_') ||
        intent.startsWith('DIAGNOSTIC_')) &&
      ['CLINICALLY_COMPLETED', 'CLOSED'].includes(visit.status)
    ) {
      const completed =
        typeof visit.clinicallyCompletedAt === 'string'
          ? Date.parse(visit.clinicallyCompletedAt)
          : NaN;
      const closed = typeof visit.closedAt === 'string' ? Date.parse(visit.closedAt) : NaN;
      if (
        !Number.isFinite(completed) ||
        visit.cancelledAt ||
        visit.cancelReason ||
        (visit.status === 'CLINICALLY_COMPLETED' && visit.closedAt !== null) ||
        (visit.status === 'CLOSED' && (!Number.isFinite(closed) || closed < completed))
      ) {
        throw new CatalogError(
          'VISIT_DATA_INCONSISTENT',
          'Lượt khám thiếu mốc hoàn tất/đóng hợp lệ',
        );
      }
    }
    if (
      !Number.isSafeInteger(visit.version) ||
      visit.version < 0 ||
      visit.version > 2147483647 ||
      !visit.assignment.roomId
    )
      throw new CatalogError('VISIT_DATA_INCONSISTENT', 'Lượt khám thiếu version/phòng hợp lệ');
    return {
      contractVersion: 1 as const,
      permission,
      actor,
      visit: {
        id: visit.id,
        facilityId: visit.facilityId,
        patientId: visit.patientId,
        visitCode: visit.visitCode,
        doctorId: visit.assignment.doctorId,
        roomId: visit.assignment.roomId,
        mode: visit.mode,
        status: visit.status,
        version: visit.version,
        serviceDate: visit.serviceDate,
        timeZone: visit.timeZone,
        patientSnapshot: {
          patientCode: visit.patientSnapshot.patientCode,
          fullName: visit.patientSnapshot.fullName,
        },
      },
    };
  }
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
// SHMS Clinical Pause Resume patch: v1
