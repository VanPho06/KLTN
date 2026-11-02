import type { ClinicalContextPort } from '../ports/clinical-context.port.js';
import type { ClinicalObservationRepository } from '../ports/clinical-observation.repository.js';
import {
  parseObservationCommand,
  observationListView,
} from '../validation/clinical-observation-input.js';
import { object, id } from '../validation/clinical-input.js';
export class ClinicalObservationUseCases {
  constructor(
    private readonly contexts: ClinicalContextPort,
    private readonly observations: ClinicalObservationRepository,
  ) {}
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
