import type { mongo, ClientSession } from 'mongoose';

interface DiagnosticResultGuardDocument {
    _id: string;
    revision: number;
    updatedAt: Date;
}

export async function lockDiagnosticResults(
    db: mongo.Db,
    session: ClientSession,
    facilityId: string,
    visitId: string
): Promise<void> {
    await db.collection<DiagnosticResultGuardDocument>(
        'diagnostic_result_guards'
    ).updateOne(
        {
            _id: `${facilityId}:${visitId}`
        },
        {
            $inc: { revision: 1 },
            $set: { updatedAt: new Date() }
        },
        {
            upsert: true,
            session
        }
    );
}