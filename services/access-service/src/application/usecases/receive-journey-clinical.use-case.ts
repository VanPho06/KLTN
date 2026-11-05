
import {
  parseJourneyClinicalEvent,
} from '@shms/clinical-events/journey';

import type {
  JourneyClinicalEventReceiverPort,
} from '../ports/journey-clinical-event.port.js';

export class ReceiveJourneyClinicalUseCase {
  constructor(
    private readonly receiver: JourneyClinicalEventReceiverPort,
  ) {}

  execute(input: unknown) {
    return this.receiver.apply(
      parseJourneyClinicalEvent(input),
    );
  }
}
