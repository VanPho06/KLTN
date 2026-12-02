import { ClinicalError } from '../errors/clinical.error.js';
import type { ClinicalContextPort } from '../ports/clinical-context.port.js';
import type { PatientAlertRepository, AlertAction } from '../ports/patient-alert.repository.js';
import {
  parsePatientAlert,
  parseAlertList,
  parseAlertHistory,
} from '../validation/patient-alert-input.js';
import { id, object } from '../validation/clinical-input.js';
export class PatientAlertUseCases {
  constructor(
    private readonly contexts: ClinicalContextPort,
    private readonly alerts: PatientAlertRepository,
  ) {}
  async list(token: string, visitId: unknown, query: unknown) {
    const q = parseAlertList(query),
      c = await this.contexts.resolve(token, id(visitId), 'ALERT_READ');
    return this.alerts.list(c, q);
  }
  async history(token: string, visitId: unknown, alertId: unknown, query: unknown) {
    const target = id(alertId),
      q = parseAlertHistory(query),
      c = await this.contexts.resolve(token, id(visitId), 'ALERT_READ');
    return this.alerts.history(c, target, q.page, q.limit);
  }
  async write(
    token: string,
    visitId: unknown,
    action: AlertAction,
    body: unknown,
    key: unknown,
    query: unknown,
    correlationId: string,
    alertId?: unknown,
  ) {
    object(query, []);
    const command = parsePatientAlert(action, body, key, alertId);
    const intent =
      action === 'CREATE'
        ? 'ALERT_CREATE'
        : action === 'UPDATE'
          ? 'ALERT_UPDATE'
          : action === 'VERIFY'
            ? 'ALERT_VERIFY'
            : action === 'RESOLVE'
              ? 'ALERT_RESOLVE'
              : 'ALERT_VOID';
    const c = await this.contexts.resolve(token, id(visitId), intent);
    if(command.afterCompletion){
      const amend=await this.contexts.resolve(token,c.visit.id,'AMEND');
      if(amend.actor.accountId!==c.actor.accountId||amend.actor.staffId!==c.actor.staffId||amend.actor.facilityId!==c.actor.facilityId||amend.visit.id!==c.visit.id||amend.visit.patientId!==c.visit.patientId||amend.visit.version!==c.visit.version||amend.visit.status!==c.visit.status)throw new ClinicalError('VERSION_CONFLICT','Ngữ cảnh lượt khám đã thay đổi');
    }
    return this.alerts.write(c, command, correlationId);
  }
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
