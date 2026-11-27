import type {
    DiagnosticResultEvent
} from '@shms/diagnostic-events/result';

export interface DiagnosticResultProjectionRepository {

    receive(
        event: DiagnosticResultEvent
    ): Promise<void>;

}