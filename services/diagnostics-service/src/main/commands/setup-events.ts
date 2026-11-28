
import 'dotenv/config';

import {
    openBroker,
    rabbitUrl
} from '@shms/clinical-events/rabbit';

import {
    setupDiagnosticsTopology
} from '../../infrastructure/messaging/rabbit-diagnostics.adapter.js';

async function main(): Promise<void> {
    console.log('[S4] Validating RabbitMQ configuration...');

    const url = rabbitUrl(process.env);

    console.log('[S4] Connecting to RabbitMQ...');

    const broker = await openBroker(url);

    console.log('[S4] RabbitMQ connected');

    try {
        console.log('[S4] Setting up topology...');

        await setupDiagnosticsTopology(broker);

        console.log('[S4] Topology setup completed');
    } finally {
        await broker.connection.close().catch(() => {});
    }
}

main().catch((error: unknown) => {
    const err = error instanceof Error ? error : null;

    console.error('S4_TOPOLOGY_FAILED', {
        name: err?.name ?? 'UnknownError',

        message: err?.message
            ?.replace(/(amqps?:\/\/)[^@\s]+@/g, '$1***@')
            ?? 'Unknown error',

        code:
            error &&
            typeof error === 'object' &&
            'code' in error
                ? error.code
                : undefined,

        replyCode:
            error &&
            typeof error === 'object' &&
            'replyCode' in error
                ? error.replyCode
                : undefined
    });

    process.exitCode = 1;
});
