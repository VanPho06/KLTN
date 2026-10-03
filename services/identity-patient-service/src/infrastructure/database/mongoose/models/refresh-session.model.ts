import {model, Schema, Document} from 'mongoose';

const refreshSessionSchema  = new Schema({
    accountId: { type: Schema.Types.ObjectId, required: true, ref: 'UserAccount' },
    tokenHash: { type: String, required: true, unique: true, select: false },
    deviceInfo: {
        userAgent: { type: String, trim: true },
        ipAddress: { type: String, trim: true }
    },
    issuedAt:{ type: Date, required: true, default: Date.now },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date },
    revokeReason: { type: String },
    tokenVersion: {type: Number,required: true,min: 0,validate: Number.isSafeInteger},
}, {collection: 'refresh-sessions', timestamps: true, versionKey: "version", optimisticConcurrency: true});

refreshSessionSchema.pre('validate', function() {
    if( this.expiresAt <= this.issuedAt) {
        this.invalidate(
      'expiresAt',
      'expiresAt phải lớn hơn issuedAt',
    );}
    if (this.revokedAt !== null && !this.revokeReason?.trim()) {
    this.invalidate(
      'revokeReason',
      'revokeReason là bắt buộc khi phiên đã bị thu hồi',
    );}
})


refreshSessionSchema.index({ accountId: 1, issuedAt: -1 });
refreshSessionSchema.index({ expiresAt: 1 });

export const RefreshSessionModel = model('RefreshSession', refreshSessionSchema);