import {model, Schema, Document} from 'mongoose';
function normalizeName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

const contactSchema = new Schema(
  {
    type: {
      type: String,
      enum: ['PHONE', 'EMAIL', 'OTHER'],
      required: true,
    },
    value: {
      type: String,
      required: true,
      trim: true,
    },
    normalizedValue: {
      type: String,
      required: true,
      trim: true,
    },
    isPrimary: {
      type: Boolean,
      default: false,
    },
  },
  { _id: false },
);

const addressSchema = new Schema(
  {
    line: { type: String, trim: true },
    ward: { type: String, trim: true },
    district: { type: String, trim: true },
    province: { type: String, trim: true },
    countryCode: {
      type: String,
      trim: true,
      uppercase: true,
      default: 'VN',
    },
  },
  { _id: false },
);

const patientSchema = new Schema({
    facilityId: { type: Schema.Types.ObjectId, required: true },
    patientCode: { type: String, required: true, trim: true, uppercase: true },
    fullName: { type: String, required: true, minlength: 1, maxlength: 200, trim:true },
    normalizedFullName: { type: String, required: true },
    dateOfBirth: { type: Date, required: true, validate: {
        validator: function(value:Date) {
            // Date-only DOB is stored at midnight UTC. Compare calendar dates in clinic timezone.
        return Number.isFinite(value.getTime()) && value.toISOString().slice(0, 10) <= new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
        },
        message: 'Ngày sinh không được lớn hơn ngày hiện tại'
    }
},
    sex: { type: String, enum: ['MALE', 'FEMALE', 'OTHER', 'UNKNOWN'], required: true },
    addresses: { type: [addressSchema], default: null },
    contacts: { type: [contactSchema], default: [], validate: {
        validator: function(contacts: any[]) {
            return contacts.length <= 10;
        },
        message: 'Danh sách liên hệ không được vượt 10 mục'
    } },
    status: { type: String, enum: ['ACTIVE', 'INACTIVE', 'MERGED'], default: 'ACTIVE', required: true },
    mergedIntoId: {
      type: Schema.Types.ObjectId,
      ref: 'Patient',
      default: null,
    },
},{
    collection: "patients",
    timestamps: true,
    versionKey: "version",
    optimisticConcurrency: true,
});

patientSchema.pre('validate', function () {

    if(this.fullName) {
        this.normalizedFullName = normalizeName(this.fullName);
    }
    if(this.status === 'MERGED' && !this.mergedIntoId) {
        this.invalidate('mergedIntoId', 'Hồ sơ MERGED phải chỉ ra hồ sơ đích');
    }
    if(this.status !== 'MERGED' && this.mergedIntoId) {
        this.invalidate('mergedIntoId', 'Chỉ hồ sơ MERGED mới được đặt khi hồ sơ có trạng thái MERGED');
    }
     if (this.mergedIntoId?.equals(this._id)) {
    this.invalidate(
      'mergedIntoId',
      'Hồ sơ người bệnh không được tự hợp nhất vào chính nó',
    );
  }
});

patientSchema.index({ facilityId: 1, patientCode: 1 }, { unique: true });
patientSchema.index({ normalizedFullName: 1, dateOfBirth: 1, sex: 1 });
patientSchema.index({ facilityId: 1, 'contacts.normalizedValue': 1 });
patientSchema.index({facilityId: 1, status: 1, updatedAt: -1 });
export const Patient = model('Patient', patientSchema);