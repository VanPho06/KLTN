import { model, Schema } from 'mongoose';

const assignmentScopeSchema = new Schema(
  {
    type: {
      type: String,
      required: true,
      enum: ['FACILITY', 'DEPARTMENT'],
      default: 'FACILITY',
    },
    departmentId: { type: Schema.Types.ObjectId, default: null },
  },
  { _id: false, strict: 'throw' },
);

const roleAssignmentSchema = new Schema(
  {
    facilityId: { type: Schema.Types.ObjectId, required: true },
    accountId: {
      type: Schema.Types.ObjectId,
      ref: 'UserAccount',
      required: true,
    },
    roleId: { type: Schema.Types.ObjectId, ref: 'Role', required: true },
    scope: {
      type: assignmentScopeSchema,
      required: true,
      default: () => ({ type: 'FACILITY', departmentId: null }),
    },
    effectiveFrom: { type: Date, required: true, default: Date.now },
    effectiveTo: { type: Date, default: null },
    assignedBy: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
    revokedAt: { type: Date, default: null },
    revokedBy: { type: Schema.Types.ObjectId, ref: 'Staff', default: null },
    status: {
      type: String,
      required: true,
      enum: ['ACTIVE', 'REVOKED', 'EXPIRED'],
      default: 'ACTIVE',
    },
  },
  {
    collection: 'role_assignments',
    timestamps: true,
    versionKey: 'version',
    optimisticConcurrency: true,
    strict: 'throw',
  },
);

// Kiểm tra cấu trúc/cross-field. Không truy vấn DB hoặc kiểm tra quyền actor ở hook.
roleAssignmentSchema.pre('validate', function () {
  if (
    this.effectiveFrom instanceof Date &&
    this.effectiveTo instanceof Date &&
    this.effectiveTo.getTime() <= this.effectiveFrom.getTime()
  ) {
    this.invalidate('effectiveTo', 'Thời điểm kết thúc phải sau thời điểm bắt đầu');
  }

  if (this.scope?.type === 'DEPARTMENT' && !this.scope.departmentId) {
    this.invalidate('scope.departmentId', 'Phạm vi DEPARTMENT phải có departmentId');
  }
  if (this.scope?.type === 'FACILITY' && this.scope.departmentId != null) {
    this.invalidate('scope.departmentId', 'Phạm vi FACILITY không chứa departmentId');
  }

  if (this.status === 'REVOKED') {
    if (this.revokedAt == null) {
      this.invalidate('revokedAt', 'Assignment REVOKED phải có thời điểm thu hồi');
    }
    if (this.revokedBy == null) {
      this.invalidate('revokedBy', 'Assignment REVOKED phải có người thu hồi');
    }
  } else if (this.revokedAt != null || this.revokedBy != null) {
    this.invalidate('status', 'Có thông tin thu hồi thì trạng thái phải là REVOKED');
  }

  if (this.status === 'EXPIRED' && this.effectiveTo == null) {
    this.invalidate('effectiveTo', 'Assignment EXPIRED phải có thời điểm kết thúc');
  }
});

roleAssignmentSchema.index({ facilityId: 1, accountId: 1, status: 1 });
roleAssignmentSchema.index(
  {
    facilityId: 1,
    accountId: 1,
    roleId: 1,
    'scope.type': 1,
    'scope.departmentId': 1,
  },
  { unique: true, partialFilterExpression: { status: 'ACTIVE' } },
);

// Không đặt TTL: giữ lịch sử gán và thu hồi vai trò để truy vết.
export const RoleAssignmentModel = model('RoleAssignment', roleAssignmentSchema);
