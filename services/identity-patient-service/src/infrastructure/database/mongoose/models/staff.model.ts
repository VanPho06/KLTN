import { model, Schema, Types } from 'mongoose';

const staffContactSchema = new Schema(
  {
    email: { type: String, trim: true, default: null },
    phone: { type: String, trim: true, default: null },
  },
  { _id: false, strict: 'throw' },
);

const staffSchema = new Schema(
  {
    // Các ID thuộc S2 chỉ là logical reference, không populate sang DB S2.
    facilityId: { type: Schema.Types.ObjectId, required: true },
    staffCode: { type: String, required: true, trim: true },
    fullName: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 200,
    },
    normalizedName: { type: String, required: true },
    userAccountId: {
      type: Schema.Types.ObjectId,
      ref: 'UserAccount',
      default: null,
    },
    departmentId: { type: Schema.Types.ObjectId, default: null },
    jobType: {
      type: String,
      required: true,
      enum: [
        'DOCTOR', 'NURSE', 'RECEPTIONIST', 'TECHNICIAN', 'CASHIER',
        'PHARMACIST', 'MANAGER', 'ADMIN', 'OTHER',
      ],
    },
    specialtyIds: {
      type: [Schema.Types.ObjectId],
      required: true,
      default: [],
      validate: {
        validator: (values: unknown) => {
          if (!Array.isArray(values)) return false;
          const ids: string[] = [];
          for (const value of values) {
            if (!(value instanceof Types.ObjectId)) return false;
            ids.push(value.toHexString());
          }
          return new Set(ids).size === ids.length;
        },
        message: 'Danh sách chuyên khoa phải chứa các ObjectId không trùng nhau',
      },
    },
    licenseNo: { type: String, trim: true, default: null },
    contact: { type: staffContactSchema, default: null },
    status: {
      type: String,
      required: true,
      enum: ['ACTIVE', 'ON_LEAVE', 'INACTIVE'],
      default: 'ACTIVE',
    },
  },
  {
    collection: 'staff',
    timestamps: true,
    versionKey: 'version',
    optimisticConcurrency: true,
    strict: 'throw',
  },
);

// Đây là dữ liệu tìm kiếm dẫn xuất; không tin normalizedName do client gửi.
// Hook chạy với document.validate()/save(), không chạy như vậy với updateOne().
staffSchema.pre('validate', function () {
  if (typeof this.fullName === 'string') {
    this.normalizedName = this.fullName
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase()
      .replace(/\s+/gu, ' ')
      .trim();
  }
});

staffSchema.index({ facilityId: 1, staffCode: 1 }, { unique: true });
staffSchema.index(
  { facilityId: 1, userAccountId: 1 },
  {
    unique: true,
    partialFilterExpression: { userAccountId: { $type: 'objectId' } },
  },
);
staffSchema.index({ facilityId: 1, jobType: 1, status: 1 });
staffSchema.index({ facilityId: 1, specialtyIds: 1, status: 1 });
staffSchema.index({ facilityId: 1, createdAt: -1, _id: -1 });
export const StaffModel = model('Staff', staffSchema);
