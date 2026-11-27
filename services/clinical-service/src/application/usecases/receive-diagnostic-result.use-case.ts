import type {
    DiagnosticResultEvent
} from '@shms/diagnostic-events/result';

import type {
    DiagnosticResultProjectionRepository
} from '../ports/diagnostic-result-projection.repository.js';

export class ReceiveDiagnosticResultUseCase {

    constructor(
        private readonly repository:
            DiagnosticResultProjectionRepository
    ) {}

    async execute(
        event: DiagnosticResultEvent
    ): Promise<void> {

        await this.repository.receive(event);

    }
}