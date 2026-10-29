import { Schema, model } from 'mongoose';

// BẢN THAM CHIẾU ĐỂ GHÉP: giữ các field/hook/index riêng đang có ở máy bạn.
// Dùng đúng một model OtpChallenge và một collection otp_challenges trong S1.
type OtpPurposeContext = { targetType?: string; purpose?: string };
function requiresAccountBinding(this: OtpPurposeContext): boolean {
  return this.targetType === 'PHONE' &&
    ['VERIFY_ACCOUNT', 'ACTIVATE_STAFF'].includes(this.purpose ?? '');
}
function requiresStaffBinding(this: OtpPurposeContext): boolean {
  return this.purpose === 'ACTIVATE_STAFF';
}

export const OtpChallengeSchema = new Schema({
  targetType: { type: String, required: true, enum: ['EMAIL', 'PHONE'] },
  targetNormalized: { type: String, required: true },
  purpose: {
    type: String, required: true,
    enum: ['VERIFY_ACCOUNT', 'RESET_PASSWORD', 'LOGIN_CHALLENGE', 'ACTIVATE_STAFF'],
  },
  accountId: { type: Schema.Types.ObjectId, required: requiresAccountBinding },
  accountTokenVersion: {
    type: Number, min: 0, required: requiresAccountBinding,
    validate: { validator: Number.isSafeInteger, message: 'Phiên bản phải là số nguyên an toàn' },
  },
  // Snapshot binding của OTP nhân viên. Không bắt buộc với OTP người bệnh.
  staffId: { type: Schema.Types.ObjectId, required: requiresStaffBinding },
  facilityId: { type: Schema.Types.ObjectId, required: requiresStaffBinding },
  codeHash: { type: String, required: true, match: /^[a-f0-9]{64}$/i, select: false },
  attempts: {
    type: Number, required: true, default: 0, min: 0,
    validate: { validator: Number.isSafeInteger, message: 'Số lần thử phải là số nguyên an toàn' },
  },
  maxAttempts: {
    type: Number, required: true, default: 5, min: 1,
    validate: { validator: Number.isSafeInteger, message: 'Giới hạn phải là số nguyên an toàn' },
  },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date, default: null },
  invalidatedAt: { type: Date, default: null },
  deliveryStatus: {
    type: String, required: true, enum: ['PENDING', 'SENT', 'FAILED'], default: 'PENDING',
  },
}, {
  collection: 'otp_challenges',
  timestamps: { createdAt: true, updatedAt: false },
  versionKey: false,
  strict: 'throw',
});

OtpChallengeSchema.pre('validate', function () {
  if (this.isNew && this.expiresAt && this.expiresAt <= new Date()) {
    this.invalidate('expiresAt', 'Thời gian hết hạn phải lớn hơn thời gian hiện tại');
  }
  if (this.attempts > this.maxAttempts) {
    this.invalidate('attempts', 'Số lần nhập sai vượt giới hạn');
  }
  if (this.purpose === 'ACTIVATE_STAFF' && this.targetType !== 'PHONE') {
    this.invalidate('targetType', 'Kích hoạt nhân viên ở bước này chỉ hỗ trợ PHONE');
  }
});

OtpChallengeSchema.index({ targetNormalized: 1, purpose: 1, createdAt: -1 });
OtpChallengeSchema.index({ accountId: 1, purpose: 1, createdAt: -1 });
OtpChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'otp_expires_at_ttl' });

export const OtpChallengeModel = model('OtpChallenge', OtpChallengeSchema);
