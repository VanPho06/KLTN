import {model, Schema, Document} from 'mongoose';
 const userAccountSchema = new Schema({
    phone: { type: String, required: true, unique: true },
    email: { type: String },
    password: { type: String, required: true, select: false },
    accountType: { type: String, enum: ['PATIENT', 'STAFF', 'SYSTEM'], required: true },
    patientId: { type: Schema.Types.ObjectId},
    staffId: { type: Schema.Types.ObjectId },
    status: {type: String, enum: ['PENDING', 'ACTIVE', 'LOCKED', 'DISABLED'], default: 'PENDING', required: true},
    verifiedAt: Date,
    failedLoginCount: { type: Number, default: 0, min: 0 },
    lockedUntil: Date,
    tokenVersion: { type: Number, default: 0, min: 0 },
    mustChangePassword: { type: Boolean, default: false, required: true },
    temporaryPasswordExpiresAt: { type: Date, default: null },
    passwordChangedAt: { type: Date, default: null },
    passwordResetAt: { type: Date, default: null },
    passwordResetBy: { type: Schema.Types.ObjectId, ref: 'Staff', default: null },
 },{
    collection: "user_accounts",
    timestamps: true,
    versionKey: "version",
    optimisticConcurrency: true,
 });
 

userAccountSchema.index(
  { patientId: 1 },
  { unique: true, partialFilterExpression: { patientId: { $type: 'objectId' } } },
);
userAccountSchema.index(
  { staffId: 1 },
  { unique: true, partialFilterExpression: { staffId: { $type: 'objectId' } } },
);
userAccountSchema.index({ status: 1, updatedAt: -1 });

export const UserAccount = model('UserAccount', userAccountSchema);