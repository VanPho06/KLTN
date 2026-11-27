import assert from 'node:assert/strict';
import { test } from 'node:test';

import type {
    DiagnosticResultEvent
} from '@shms/diagnostic-events/result';

import type {
    DiagnosticResultProjectionRepository
} from '../ports/diagnostic-result-projection.repository.js';

import {
    ReceiveDiagnosticResultUseCase
} from './receive-diagnostic-result.use-case.js';


test(
    'Use Case chuyển Event đến Repository',
    async () => {

        const event = {
            eventType: 'DiagnosticResultReleased.v1'
        } as DiagnosticResultEvent;

        let receivedEvent:
            DiagnosticResultEvent | null = null;

        const repository:
            DiagnosticResultProjectionRepository = {

            async receive(input) {

                receivedEvent = input;

            }

        };

        const useCase =
            new ReceiveDiagnosticResultUseCase(
                repository
            );

        await useCase.execute(event);

        assert.strictEqual(
            receivedEvent,
            event
        );

    }
);


test(
    'Use Case truyền lỗi Repository về Worker',
    async () => {

        const event = {
            eventType: 'DiagnosticResultReleased.v1'
        } as DiagnosticResultEvent;

        const repository:
            DiagnosticResultProjectionRepository = {

            async receive() {

                throw new Error('DATABASE_UNAVAILABLE');

            }

        };

        const useCase =
            new ReceiveDiagnosticResultUseCase(
                repository
            );

        await assert.rejects(
            () => useCase.execute(event),
            /DATABASE_UNAVAILABLE/
        );

    }
);