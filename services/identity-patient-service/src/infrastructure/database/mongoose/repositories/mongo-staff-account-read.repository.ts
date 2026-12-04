import { Types, type PipelineStage, type InferSchemaType } from 'mongoose';
import type { StaffAccountListItem, StaffAccountDetail, StaffLoginStatus, StaffProfileStatus } from '../../../../application/dtos/staff-account-read.dto.js';
import type { StaffAccountListQuery, StaffAccountReadRepository } from '../../../../application/ports/staff-account-read.repository.js';
import { validateStaffAccountQuery } from '../../../../application/validation/validate-staff-account-query.js';
import { STAFF_JOB_TYPES, type StaffJobType } from '../../../../domain/authorization/staff-job-type.js';
import { UserAccount as UserAccountModel } from '../models/user-account.model.js';
import { StaffModel } from '../models/staff.model.js';

type StaffRecord = InferSchemaType<typeof StaffModel.schema>;
type AccountRecord = InferSchemaType<typeof UserAccountModel.schema>;
type AccountRow = Pick<AccountRecord, 'status' | 'phone' | 'email' | 'verifiedAt' | 'createdAt' | 'updatedAt'> & { _id: Types.ObjectId };
type StaffRow = Pick<StaffRecord,
  'staffCode' | 'fullName' | 'jobType' | 'status' | 'facilityId' | 'departmentId' |
  'createdAt' | 'updatedAt' | 'specialtyIds' | 'licenseNo' | 'contact'> & {
  _id: Types.ObjectId;
  account: AccountRow;
};

function objectId(value: string): Types.ObjectId {
  if (typeof value !== 'string' || !/^[a-f0-9]{24}$/i.test(value)) throw new Error('Repository cần ObjectId hợp lệ');
  return new Types.ObjectId(value);
}
function optionalId(value: unknown): string | null {
  if (value == null) return null;
  if (!(value instanceof Types.ObjectId)) throw new Error('Reference trong dữ liệu nhân viên không phải ObjectId');
  return value.toHexString();
}
const optionalText = (value: unknown): string | null => typeof value === 'string' ? value : null;
const optionalDate = (value: unknown): string | null =>
  value instanceof Date && Number.isFinite(value.getTime()) ? value.toISOString() : null;

// Escape metacharacter: q là văn bản tìm kiếm, không phải regex do client cung cấp.
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function normalizeName(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd')
    .toLowerCase().replace(/\s+/gu, ' ').trim();
}

/** Lookup chỉ trong DB S1 và kiểm tra liên kết hai chiều, kể cả dữ liệu import sai. */
function accountJoin(): PipelineStage[] {
  return [
    { $lookup: {
      from: UserAccountModel.collection.name,
      let: { accountId: '$userAccountId', staffId: '$_id' },
      pipeline: [
        { $match: { accountType: 'STAFF', $expr: { $and: [
          { $eq: ['$_id', '$$accountId'] }, { $eq: ['$staffId', '$$staffId'] },
        ] } } },
        // Aggregate không dựa vào select:false của schema. Luôn allowlist fields.
        { $project: { _id: 1, status: 1, phone: 1, email: 1, verifiedAt: 1, createdAt: 1, updatedAt: 1 } },
      ],
      as: 'account',
    } },
    { $unwind: '$account' },
  ];
}

const listProjection = {
  _id: 1, staffCode: 1, fullName: 1, jobType: 1, status: 1, facilityId: 1,
  departmentId: 1, createdAt: 1, updatedAt: 1,
  'account._id': 1, 'account.status': 1, 'account.phone': 1, 'account.email': 1,
};

function toListItem(row: StaffRow): StaffAccountListItem {
  if (!(row._id instanceof Types.ObjectId) || !(row.facilityId instanceof Types.ObjectId) ||
      !row.account || !(row.account._id instanceof Types.ObjectId) ||
      typeof row.staffCode !== 'string' || typeof row.fullName !== 'string' ||
      !(STAFF_JOB_TYPES as readonly string[]).includes(row.jobType) ||
      !['ACTIVE', 'ON_LEAVE', 'INACTIVE'].includes(row.status) ||
      !['PENDING', 'ACTIVE', 'LOCKED', 'DISABLED'].includes(row.account.status)) {
    throw new Error('Dữ liệu tài khoản nhân viên trong DB không đúng cấu trúc');
  }
  // Ánh xạ từng field, không spread document MongoDB vào response.
  return {
    staffId: row._id.toHexString(), staffCode: row.staffCode, fullName: row.fullName,
    jobType: row.jobType as StaffJobType, staffStatus: row.status as StaffProfileStatus,
    facilityId: row.facilityId.toHexString(), departmentId: optionalId(row.departmentId),
    account: {
      accountId: row.account._id.toHexString(), accountType: 'STAFF',
      status: row.account.status as StaffLoginStatus,
      phone: optionalText(row.account.phone), email: optionalText(row.account.email),
    },
    createdAt: optionalDate(row.createdAt), updatedAt: optionalDate(row.updatedAt),
  };
}

export class MongoStaffAccountReadRepository implements StaffAccountReadRepository {
  constructor() {
    if (StaffModel.db !== UserAccountModel.db) throw new Error('Staff và account cần cùng connection S1 để lookup');
  }

  async listForFacility(facilityId: string, input: StaffAccountListQuery) {
    const query = validateStaffAccountQuery(input);
    const initialMatch = {
      facilityId: objectId(facilityId), userAccountId: { $type: 'objectId' },
      ...(query.staffStatus ? { status: query.staffStatus } : {}),
      ...(query.jobType ? { jobType: query.jobType } : {}),
      ...(query.departmentId ? {departmentId:objectId(query.departmentId)} : {}),
      ...(query.specialtyId ? {specialtyIds:objectId(query.specialtyId)} : {}),
    };
    const pipeline: PipelineStage[] = [
      { $match: initialMatch },
      // _id là khóa phụ để thứ tự rõ ràng khi createdAt trùng nhau.
      { $sort: { createdAt: -1, _id: -1 } },
      ...accountJoin(),
    ];
    if (query.accountStatus) pipeline.push({ $match: { 'account.status': query.accountStatus } });
    if (query.q) {
      const literal = new RegExp(escapeRegex(query.q), 'i');
      const normalized = normalizeName(query.q);
      pipeline.push({ $match: { $or: [
        { staffCode: literal }, { fullName: literal },
        ...(normalized ? [{ normalizedName: new RegExp(escapeRegex(normalized)) }] : []),
        { 'account.phone': literal }, { 'account.email': literal },
      ] } });
    }
    pipeline.push({ $project: listProjection }, { $facet: {
      items: [{ $skip: (query.page - 1) * query.pageSize }, { $limit: query.pageSize }],
      total: [{ $count: 'value' }],
    } });

    const [result] = await StaffModel.aggregate<{ items: StaffRow[]; total: { value: number }[] }>(pipeline)
      .read('primary').option({ maxTimeMS: 5000 }).allowDiskUse(false).exec();
    return { items: (result?.items ?? []).map(toListItem), total: result?.total[0]?.value ?? 0 };
  }

  async findForFacility(facilityId: string, staffId: string): Promise<StaffAccountDetail | null> {
    const pipeline: PipelineStage[] = [
      { $match: { _id: objectId(staffId), facilityId: objectId(facilityId), userAccountId: { $type: 'objectId' } } },
      ...accountJoin(),
      { $project: {
        ...listProjection, specialtyIds: 1, licenseNo: 1, contact: 1,
        'account.verifiedAt': 1, 'account.createdAt': 1, 'account.updatedAt': 1,
      } },
      { $limit: 1 },
    ];
    const [row] = await StaffModel.aggregate<StaffRow>(pipeline)
      .read('primary').option({ maxTimeMS: 5000 }).allowDiskUse(false).exec();
    if (!row) return null;
    const base = toListItem(row);
    return {
      ...base,
      specialtyIds: (row.specialtyIds ?? []).map(id => {
        if (!(id instanceof Types.ObjectId)) throw new Error('specialtyIds trong DB không hợp lệ');
        return id.toHexString();
      }),
      licenseNo: optionalText(row.licenseNo),
      contact: row.contact ? { phone: optionalText(row.contact.phone), email: optionalText(row.contact.email) } : null,
      account: {
        ...base.account, verifiedAt: optionalDate(row.account.verifiedAt),
        createdAt: optionalDate(row.account.createdAt), updatedAt: optionalDate(row.account.updatedAt),
      },
    };
  }
}
