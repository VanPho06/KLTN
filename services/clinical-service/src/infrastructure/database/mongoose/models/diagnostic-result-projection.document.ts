import type { Types } from 'mongoose';

export interface DiagnosticResultProjectionDocument {

    _id: Types.ObjectId;

    facilityId: Types.ObjectId;
    orderId: Types.ObjectId;
    orderItemId: string;

    visitId: Types.ObjectId;
    patientId: Types.ObjectId;
    doctorId: Types.ObjectId;

    resultId: Types.ObjectId;
    resultVersionId: string;
    versionNumber: number;

    status: 'RELEASED';

    resultType: 'LAB' | 'IMAGING';

    criticalFlag: boolean;
    conclusion: string;
    contentHash: string;

    releasedAt: Date;

    doctorAcknowledgedAt: Date | null;

    doctorAcknowledgedBy?: Types.ObjectId | null;

    updatedAt: Date;
}