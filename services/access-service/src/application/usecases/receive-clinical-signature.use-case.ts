import { parseClinicalEvent } from '@shms/clinical-events';
import type { ClinicalEventReceiver } from '../ports/clinical-event-receiver.port.js';
export class ReceiveClinicalSignatureUseCase {
  constructor(private readonly receiver: ClinicalEventReceiver) {}
  execute(input: unknown) { return this.receiver.apply(parseClinicalEvent(input)); }
}
