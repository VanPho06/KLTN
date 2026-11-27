import 'dotenv/config';

import mongoose from 'mongoose';

import {
    decodeAnyResultEvent,
    RESULT_EVENT_QUEUE,
    RESULT_EVENT_QUARANTINE
} from '@shms/diagnostic-events/result';

import {
    openBroker,
    rabbitUrl,
    confirmedPublish
} from '@shms/clinical-events/rabbit';

import {
    connectClinicalDatabase
} from '../../infrastructure/database/mongoose/connection.js';

import {
    ReceiveDiagnosticResultUseCase
} from '../../application/usecases/receive-diagnostic-result.use-case.js';

import {
    MongoDiagnosticResultProjectionRepository
} from '../../infrastructure/database/mongoose/mongo-diagnostic-result-projection.repository.js';


const wait = (ms: number) =>
    new Promise<void>(
        resolve => setTimeout(resolve, ms)
    );


async function main() {

    // 1. Kiểm tra cấu hình MongoDB.
    const uri = process.env.MONGODB_URI;

    if (!uri) {
        throw Error('MONGODB_URI_REQUIRED');
    }


    // 2. Kiểm tra HMAC Key.
    const key =
        process.env.DIAGNOSTIC_RESULT_HMAC_KEY ?? '';

    if (!/^[a-f0-9]{64}$/i.test(key)) {
        throw Error(
            'DIAGNOSTIC_RESULT_HMAC_KEY_INVALID'
        );
    }


    // 3. Kết nối MongoDB.
    await connectClinicalDatabase(uri);


    try {

        // ===================================
        // 4. DEPENDENCY INJECTION
        // ===================================

        const repository =
            new MongoDiagnosticResultProjectionRepository(
                mongoose.connection
            );

        const useCase =
            new ReceiveDiagnosticResultUseCase(
                repository
            );


        // 5. Kết nối RabbitMQ.
        const broker = await openBroker(
            rabbitUrl(process.env)
        );


        try {

            // 6. Kiểm tra Queue.
            await broker.channel.checkQueue(
                RESULT_EVENT_QUEUE
            );

            await broker.channel.prefetch(1);

            console.log(
                'S3_DIAGNOSTIC_RESULT_INBOX_READY'
            );


            // 7. Bắt đầu tiếp nhận Event.
            await broker.channel.consume(
                RESULT_EVENT_QUEUE,

                async (message) => {

                    if (!message) {
                        return;
                    }

                    try {

                        // 7.1. Xác minh chữ ký HMAC
                        // và Event Contract.
                        const event =
                            decodeAnyResultEvent(
                                message.content,

                                message.properties
                                    .headers?.[
                                        'x-shms-signature'
                                    ],

                                key
                            );


                        // 7.2. Gọi Application Use Case.
                        await useCase.execute(event);


                        // 7.3. Xác nhận xử lý thành công.
                        broker.channel.ack(message);

                        console.log(
                            'S3_RESULT_EVENT_PROCESSED',
                            {
                                eventType:
                                    event.eventType,

                                orderId:
                                    event.payload.orderId
                            }
                        );

                    } catch (error) {

                        // 8. Phân loại lỗi.
                        const permanent =
                            error instanceof Error &&
                            /BAD_RESULT|SIGNATURE_INVALID|NOT_CANONICAL|RESULT_EVENT_JSON|RESULT_ACK_COLLISION|RESULT_VERSION_COLLISION|S3_RESULT_EVENT_COLLISION/
                                .test(error.message);


                        // 8.1. Lỗi không thể tự khắc phục.
                        if (permanent) {

                            try {

                                // Chuyển Event sang
                                // Quarantine Queue.
                                await confirmedPublish(
                                    broker.channel,

                                    '',

                                    RESULT_EVENT_QUARANTINE,

                                    message.content,

                                    {
                                        contentType:
                                            'application/json',

                                        headers: {
                                            'x-s3-error-code':
                                                'INVALID_EVENT'
                                        }
                                    }
                                );

                                broker.channel.ack(
                                    message
                                );

                            } catch {

                                await wait(1500);

                                broker.channel.nack(
                                    message,
                                    false,
                                    true
                                );
                            }

                        } else {

                            // 8.2. Lỗi tạm thời.
                            console.error(
                                'S3_RESULT_INBOX_RETRY',

                                error instanceof Error
                                    ? error.message
                                    : 'Unknown'
                            );

                            await wait(1500);

                            broker.channel.nack(
                                message,
                                false,
                                true
                            );
                        }
                    }

                },
                {
                    noAck: false
                }
            );


            // 9. Duy trì Worker hoạt động.
            await new Promise<void>(() => {});

        } finally {

            await broker.connection
                .close()
                .catch(() => {});

        }

    } finally {

        await mongoose.disconnect();

    }
}


main().catch(error => {

    console.error(
        'S3_RESULT_INBOX_FAILED',

        error instanceof Error
            ? error.message
            : 'Unknown'
    );

    process.exitCode = 1;

});