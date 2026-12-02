import type { ClinicalContextPort } from '../ports/clinical-context.port.js';
import type { ClinicalObservationRepository } from '../ports/clinical-observation.repository.js';
import {
  parseObservationCommand,
  parseObservationBatch,
  observationListView,
} from '../validation/clinical-observation-input.js';
import { ClinicalError } from '../errors/clinical.error.js';
import { object, id } from '../validation/clinical-input.js';
export class ClinicalObservationUseCases {
  constructor(
    private readonly contexts: ClinicalContextPort,
    private readonly observations: ClinicalObservationRepository,
  ) {}
  async batch(token:string,visitId:unknown,body:unknown,key:unknown,query:unknown,correlationId:string){
    object(query,[]);const command=parseObservationBatch(body,key);const c=await this.contexts.resolve(token,id(visitId),'OBSERVATION_RECORD');
    if(!this.observations.writeBatch)throw new ClinicalError('CLINICAL_UNAVAILABLE','Batch sinh hiệu chưa sẵn sàng');
    return this.observations.writeBatch(c,command,correlationId);
  }
  async list(token: string, visitId: unknown, query: unknown) {
    const view = observationListView(query),
      context = await this.contexts.resolve(token, id(visitId), 'OBSERVATION_READ');
    return this.observations.list(context, view);
  }
  async write(
    token: string,
    visitId: unknown,
    action: 'RECORD' | 'CORRECT' | 'VOID',
    body: unknown,
    key: unknown,
    query: unknown,
    correlationId: string,
    target?: unknown,
  ) {
    object(query, []);
    const command = parseObservationCommand(action, body, key, target);
    const intent =
      action === 'RECORD'
        ? 'OBSERVATION_RECORD'
        : action === 'CORRECT'
          ? 'OBSERVATION_CORRECT'
          : 'OBSERVATION_VOID';
    const context = await this.contexts.resolve(token, id(visitId), intent);
    return this.observations.write(context, command, correlationId);
  }
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
