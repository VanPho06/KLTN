import { RefreshSessionRevocationRepository } from "../../../../application/ports/refresh-session-revocation.repository.js";
import { RefreshSessionModel } from "../models/refresh-session.model.js";

export class MongoRefreshSessionRevocationRepository implements RefreshSessionRevocationRepository {
    async revokeByTokenHash(tokenHash: string): Promise<void> {
        await RefreshSessionModel.updateOne({
            tokenHash,
            revokedAt: null
        }, {
            $set: {
                revokedAt: new Date(),
                revokeReason: 'LOGOUT'
            },
            $inc: {
                version: 1
            }
        },
    {runValidators: true}).exec();
    }

}