import { createHash } from 'node:crypto';

import {
    Types,
    type Connection
} from 'mongoose';

import {
    RESULT_EVENT_TYPE,
    RESULT_ACK_TYPE,
    type DiagnosticResultEvent
} from '@shms/diagnostic-events/result';

import type {
    DiagnosticResultProjectionRepository
} from '../../../application/ports/diagnostic-result-projection.repository.js';

import {
    lockDiagnosticResults
} from './diagnostic-result-guard.js';

import type {
    DiagnosticResultProjectionDocument
} from './models/diagnostic-result-projection.document.js';


export class MongoDiagnosticResultProjectionRepository
    implements DiagnosticResultProjectionRepository {

    constructor(
        private readonly connection: Connection
    ) {}

    async receive(
        event: DiagnosticResultEvent
    ): Promise<void> {

        // 1. Kiểm tra kết nối database.
        const db = this.connection.db;

        if (
            !db ||
            db.databaseName !== 'shms_clinical'
        ) {
            throw Error('WRONG_CLINICAL_DB');
        }


        // 2. Tạo hash để kiểm tra Event trùng lặp.
        const payloadHash = createHash('sha256')
            .update(JSON.stringify(event))
            .digest('hex');


        // 3. Chuẩn hóa các định danh.
        const p = event.payload;

        const facilityId = new Types.ObjectId(
            p.facilityId
        );

        const orderId = new Types.ObjectId(
            p.orderId
        );

        const visitId = new Types.ObjectId(
            p.visitId
        );

        const patientId = new Types.ObjectId(
            p.patientId
        );


        // 4. Bắt đầu MongoDB Transaction.
        await this.connection.transaction(
            async (session) => {

                // 4.1. Đồng bộ với transaction ký bệnh án.
                await lockDiagnosticResults(
                    db,
                    session,
                    p.facilityId,
                    p.visitId
                );


                // 4.2. Khởi tạo tham chiếu collection.
                const inbox = db.collection(
                    'diagnostic_result_inbox_events'
                );

                const orders = db.collection(
                    'diagnostic_orders'
                );

                const projections =
                    db.collection<DiagnosticResultProjectionDocument>(
                        'diagnostic_result_projections'
                    );


                // 4.3. Kiểm tra Event đã được xử lý chưa.
                const existingReceipt =
                    await inbox.findOne(
                        {
                            eventId: event.eventId,
                            consumerName:
                                'clinical.diagnostic-result.v1'
                        },
                        { session }
                    );

                if (existingReceipt) {

                    if (
                        existingReceipt.payloadHash !==
                        payloadHash
                    ) {
                        throw Error(
                            'S3_RESULT_EVENT_COLLISION'
                        );
                    }

                    // Event đã được xử lý thành công.
                    return;
                }


                // 4.4. Kiểm tra chỉ định CLS tồn tại.
                const order = await orders.findOne(
                    {
                        _id: orderId,
                        facilityId,
                        visitId,
                        patientId
                    },
                    { session }
                );

                if (
                    !order ||
                    !order.snapshot ||
                    !Array.isArray(order.snapshot.items) ||
                    !order.snapshot.items.some(
                        (item: { itemId: string }) =>
                            item.itemId === p.orderItemId
                    ) ||
                    order.snapshot.doctorId !== p.doctorId
                ) {
                    throw Error(
                        'S3_DIAGNOSTIC_ORDER_MISMATCH'
                    );
                }


                // 4.5. Xác định Projection hiện tại.
                const projectionKey = {
                    facilityId,
                    orderId,
                    orderItemId: p.orderItemId
                };

                const current =
                    await projections.findOne(
                        projectionKey,
                        { session }
                    );


                // ===================================
                // 5. XỬ LÝ EVENT CÔNG BỐ KẾT QUẢ
                // ===================================

                if (
                    event.eventType === RESULT_EVENT_TYPE
                ) {

                    const released = event.payload;

                    const stale =
                        current !== null &&
                        current.versionNumber >
                            released.versionNumber;


                    // Kiểm tra xung đột phiên bản.
                    if (
                        !stale &&
                        current &&
                        current.versionNumber ===
                            released.versionNumber &&
                        (
                            current.resultVersionId !==
                                released.resultVersionId ||

                            current.contentHash !==
                                released.contentHash
                        )
                    ) {
                        throw Error(
                            'RESULT_VERSION_COLLISION'
                        );
                    }


                    // Chỉ lưu nếu chưa tồn tại hoặc
                    // phiên bản nhận được mới hơn.
                    if (
                        !stale &&
                        (
                            !current ||
                            current.versionNumber <
                                released.versionNumber
                        )
                    ) {

                        await projections.updateOne(
                            projectionKey,
                            {
                                $set: {

                                    ...projectionKey,

                                    visitId,
                                    patientId,

                                    doctorId:
                                        new Types.ObjectId(
                                            released.doctorId
                                        ),

                                    resultId:
                                        new Types.ObjectId(
                                            released.resultId
                                        ),

                                    resultVersionId:
                                        released.resultVersionId,

                                    versionNumber:
                                        released.versionNumber,

                                    status: 'RELEASED',

                                    resultType:
                                        released.resultType,

                                    criticalFlag:
                                        released.criticalFlag,

                                    conclusion:
                                        released.conclusion,

                                    contentHash:
                                        released.contentHash,

                                    releasedAt:
                                        new Date(
                                            released.releasedAt
                                        ),

                                    // Phiên bản mới cần
                                    // xác nhận lại.
                                    doctorAcknowledgedAt:
                                        null,

                                    doctorAcknowledgedBy:
                                        null,

                                    updatedAt:
                                        new Date()

                                }
                            },
                            {
                                upsert: true,
                                session
                            }
                        );
                    }
                }


                // ===================================
                // 6. XỬ LÝ EVENT XÁC NHẬN KẾT QUẢ
                // ===================================

                else if (
                    event.eventType === RESULT_ACK_TYPE
                ) {

                    const acknowledged = event.payload;


                    // Chưa có kết quả hoặc chưa nhận
                    // phiên bản tương ứng.
                    if (
                        !current ||
                        current.versionNumber <
                            acknowledged.versionNumber
                    ) {
                        throw Error(
                            'S3_RESULT_NOT_YET_PROJECTED'
                        );
                    }


                    // Kiểm tra định danh và trạng thái.
                    if (
                        current.resultId.toHexString() !==
                            acknowledged.resultId ||

                        current.status !== 'RELEASED'
                    ) {
                        throw Error(
                            'RESULT_ACK_COLLISION'
                        );
                    }


                    // Chỉ xác nhận đúng phiên bản
                    // đang được lưu.
                    if (
                        current.versionNumber ===
                        acknowledged.versionNumber
                    ) {

                        await projections.updateOne(
                            {
                                ...projectionKey,

                                resultId:
                                    new Types.ObjectId(
                                        acknowledged.resultId
                                    ),

                                versionNumber:
                                    acknowledged.versionNumber
                            },
                            {
                                $set: {

                                    doctorAcknowledgedAt:
                                        new Date(
                                            acknowledged.acknowledgedAt
                                        ),

                                    doctorAcknowledgedBy:
                                        new Types.ObjectId(
                                            acknowledged.doctorId
                                        ),

                                    updatedAt:
                                        new Date()
                                }
                            },
                            { session }
                        );

                    }

                    // Nếu phiên bản hiện tại mới hơn ACK:
                    // Không cập nhật Projection.
                    // Vẫn tiếp tục ghi Inbox Receipt.
                }


                // ===================================
                // 7. LƯU INBOX RECEIPT
                // ===================================

                await inbox.insertOne(
                    {
                        _id: new Types.ObjectId(),

                        consumerName:
                            'clinical.diagnostic-result.v1',

                        eventId: event.eventId,

                        payloadHash,

                        facilityId,

                        orderId,

                        status: 'PROCESSED',

                        createdAt: new Date()
                    },
                    { session }
                );

            },
            {
                readConcern: {
                    level: 'snapshot'
                },

                writeConcern: {
                    w: 'majority'
                }
            }
        );
    }
}