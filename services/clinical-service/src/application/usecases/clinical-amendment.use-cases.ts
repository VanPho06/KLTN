import { ClinicalError } from '../errors/clinical.error.js';
import type { ClinicalIntent, ClinicalContextPort } from '../ports/clinical-context.port.js';
import type { ClinicalAmendmentRepository } from '../ports/clinical-amendment.repository.js';
import {
  parseAmendClinicalRecord,
  parseClinicalVersions,
} from '../validation/clinical-amendment-input.js';
import { object, id } from '../validation/clinical-input.js';
export class ClinicalAmendmentUseCases {
  constructor(
    private readonly contexts: ClinicalContextPort,
    private readonly amendments: ClinicalAmendmentRepository,
  ) {}
  async amend(
    token: string,
    visitId: unknown,
    body: unknown,
    query: unknown,
    key: unknown,
    correlationId: string,
  ) {
    object(query, []);
    const command = parseAmendClinicalRecord(body, key);
    const context = await this.contexts.resolve(token, id(visitId), 'AMEND');
    const extra = new Set<ClinicalIntent>();
    for(const x of command.observationCorrections ?? []) extra.add(x.action==='CORRECT'?'OBSERVATION_CORRECT':'OBSERVATION_VOID');
    for(const x of command.historicalAlertCorrections ?? []) extra.add(x.action==='CORRECT'?'ALERT_UPDATE':'ALERT_VOID');
    for(const intent of extra){
      const checked=await this.contexts.resolve(token,context.visit.id,intent);
      if(checked.actor.accountId!==context.actor.accountId || checked.actor.staffId!==context.actor.staffId || checked.actor.facilityId!==context.actor.facilityId || checked.visit.id!==context.visit.id || checked.visit.patientId!==context.visit.patientId || checked.visit.version!==context.visit.version || checked.visit.status!==context.visit.status) throw new ClinicalError('VERSION_CONFLICT','Ngữ cảnh đã đổi khi kiểm tra quyền đính chính');
    }
    return this.amendments.amend(context, command, correlationId);
  }
  async versions(token: string, visitId: unknown, query: unknown, correlationId: string) {
    const page = parseClinicalVersions(query);
    const context = await this.contexts.resolve(token, id(visitId), 'READ');
    return this.amendments.versions(context, page, correlationId);
  }
  async version(
    token: string,
    visitId: unknown,
    versionId: unknown,
    query: unknown,
    correlationId: string,
  ) {
    object(query, []);
    const selected = id(versionId);
    const context = await this.contexts.resolve(token, id(visitId), 'READ');
    return this.amendments.version(context, selected, correlationId);
  }
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
