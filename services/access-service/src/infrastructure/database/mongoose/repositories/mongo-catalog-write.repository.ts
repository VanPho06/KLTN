import { randomUUID } from 'node:crypto';
import { reserveBusinessCode } from './business-code.js';
import { Types, mongo, type ClientSession, type Connection } from 'mongoose';
import type { CatalogActor } from '../../../../application/ports/catalog-authorization.port.js';
import type { CatalogMutation, CatalogWriteRepository, CatalogWriteResult } from '../../../../application/ports/catalog-write.repository.js';
import type { CatalogKind } from '../../../../application/ports/catalog-read.repository.js';
import { CatalogError } from '../../../../application/errors/catalog.error.js';
import { DepartmentModel } from '../models/department.model.js';
import { SpecialtyModel } from '../models/specialty.model.js';
import { RoomModel } from '../models/room.model.js';
import { FacilityModel } from '../models/facility.model.js';
import { assertCatalogCanLeaveActive } from './catalog-dependency-checks.js';
interface StoredCatalog extends mongo.Document {
  _id: Types.ObjectId; name: string; status: string; version: number; createdAt: Date; updatedAt: Date;
  facilityId?: Types.ObjectId; departmentId?: Types.ObjectId | null;
}
const codeField = {departments:'departmentCode',specialties:'specialtyCode',rooms:'roomCode'} as const;
function mapped(kind: CatalogKind | 'facilities', record: StoredCatalog): CatalogWriteResult['item'] {
  // Mongoose hydrate giúp dùng cùng kiểu lưu trữ với API đọc; chỉ trả whitelist.
  const base = {id:record._id.toHexString(),name:record.name,version:Number(record.version)};
  if (kind === 'facilities') {
    const r = FacilityModel.hydrate(record);
    return {...base,facilityCode:r.facilityCode,address:{line:r.address.line,ward:r.address.ward,district:r.address.district,province:r.address.province,countryCode:r.address.countryCode},timezone:r.timezone,phone:r.phone ?? null,status:r.status};
  }
  const common = {...base,facilityId:record.facilityId!.toHexString()};
  if (kind === 'departments') { const r = DepartmentModel.hydrate(record); return {...common,departmentCode:r.departmentCode,description:r.description ?? null,status:r.status}; }
  if (kind === 'specialties') { const r = SpecialtyModel.hydrate(record); return {...common,specialtyCode:r.specialtyCode,departmentId:r.departmentId.toHexString(),description:r.description ?? null,status:r.status}; }
  const r = RoomModel.hydrate(record); return {...common,roomCode:r.roomCode,departmentId:r.departmentId?.toHexString() ?? null,roomType:r.roomType,status:r.status};
}
export class MongoCatalogWriteRepository implements CatalogWriteRepository {
  constructor(private readonly connection: Connection) {}
  async mutate(actor: CatalogActor, command: CatalogMutation, correlationId: string): Promise<CatalogWriteResult> {
    const db = this.connection.db;
    if (!db || db.databaseName !== 'shms_access') throw new CatalogError('CATALOG_STORAGE_NOT_READY','Storage S2 chưa sẵn sàng');
    const facilityId = new Types.ObjectId(actor.facilityId);
    const generatedCode = command.operation === 'CREATE' && !command.fields.code
      ? await reserveBusinessCode(db,facilityId,command.kind,codeField[command.kind],{departments:'DEP',specialties:'SPC',rooms:'ROOM'}[command.kind]) : null;
    try {
      const result = await this.connection.transaction<CatalogWriteResult>(async session => {
        // Mọi writer phụ thuộc catalog trong S2 phải chạm cùng guard trước khi đọc.
        // Write conflict khiến transaction cũ retry và đọc lại snapshot mới.
        const guard = await db.collection('catalog_write_guards').updateOne({_id:facilityId},{$set:{changeToken:randomUUID(),updatedAt:new Date()}},{session});
        if (guard.matchedCount !== 1) throw new CatalogError('CATALOG_STORAGE_NOT_READY','Chạy db:indexes để chuẩn bị guard cho cơ sở');
        const facility = await db.collection<StoredCatalog>('facilities').findOne({_id:facilityId,status:'ACTIVE'},{session});
        if (!facility) throw new CatalogError('FACILITY_NOT_AVAILABLE','Cơ sở chưa tồn tại hoặc không hoạt động');
        const kind = command.operation === 'UPDATE_FACILITY' ? 'facilities' : command.kind;
        const collection = db.collection<StoredCatalog>(kind);
        if (command.operation === 'CREATE') {
          const {fields} = command;
          const departmentId = fields.departmentId ? new Types.ObjectId(fields.departmentId) : null;
          await this.checkDepartment(db,session,facilityId,departmentId,command.kind === 'specialties');
          const now = new Date();
          const data = {_id:new Types.ObjectId(),facilityId,name:fields.name,status:'ACTIVE',version:0,createdAt:now,updatedAt:now,[codeField[command.kind]]:generatedCode ?? fields.code};
          const document = command.kind === 'departments' ? new DepartmentModel({...data,description:fields.description})
            : command.kind === 'specialties' ? new SpecialtyModel({...data,description:fields.description,departmentId})
            : new RoomModel({...data,departmentId,roomType:fields.roomType});
          await document.validate();
          const created = document.toObject() as StoredCatalog;
          await collection.insertOne(created,{session});
          await this.audit(db,session,actor,kind,created._id,command,correlationId,now,Object.keys(created).filter(key=>!['_id','createdAt','updatedAt','version','facilityId'].includes(key)),null,0,null,'ACTIVE');
          return {item:mapped(kind,created),changed:true};
        }
        const id = command.operation === 'UPDATE_FACILITY' ? facilityId : new Types.ObjectId(command.id);
        const filter = kind === 'facilities' ? {_id:id} : {_id:id,facilityId};
        const current = kind === 'facilities' ? facility : await collection.findOne(filter,{session});
        if (!current) throw new CatalogError('CATALOG_NOT_FOUND','Không tìm thấy dữ liệu trong cơ sở hiện tại');
        if (current.version !== command.expectedVersion) throw new CatalogError('VERSION_CONFLICT','Dữ liệu đã thay đổi. Hãy tải lại và áp dụng thay đổi của bạn.');
        if (!Number.isSafeInteger(current.version) || current.version >= 2147483647) throw new CatalogError('VERSION_LIMIT_REACHED','Version không hợp lệ hoặc đã đạt giới hạn');
        const changes = command.operation === 'SET_STATUS' ? {status:command.status} : command.fields;
        const changedFields = Object.entries(changes).filter(([key,value])=>JSON.stringify(current[key] ?? null)!==JSON.stringify(value)).map(([key])=>key);
        if (!changedFields.length) return {item:mapped(kind,current),changed:false};
        if (command.operation === 'SET_STATUS') {
          if (command.status !== 'ACTIVE') await assertCatalogCanLeaveActive(db,session,facilityId,command.kind,id);
          else await this.checkDepartment(db,session,facilityId,current.departmentId ?? null,command.kind === 'specialties');
        }
        const now = new Date();
        const updated = await collection.findOneAndUpdate({...filter,version:command.expectedVersion},{$set:{...changes,updatedAt:now},$inc:{version:1}},{session,returnDocument:'after',includeResultMetadata:false});
        if (!updated) throw new CatalogError('VERSION_CONFLICT','Dữ liệu đã được sửa; tải lại trước khi lưu');
        await this.audit(db,session,actor,kind,id,command,correlationId,now,changedFields,current.version,updated.version,current.status,updated.status);
        return {item:mapped(kind,updated),changed:true};
      },{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000});
      if (!result) throw new Error('Transaction không trả kết quả');
      return result;
    } catch (error: unknown) {
      // Chỉ unique code của đúng collection mới là trùng mã nghiệp vụ.
      if (command.operation === 'CREATE' && error instanceof mongo.MongoServerError && error.code === 11000 &&
        error.keyPattern?.facilityId === 1 && error.keyPattern?.[codeField[command.kind]] === 1) {
        throw new CatalogError('CATALOG_CODE_CONFLICT','Mã đã tồn tại trong cơ sở này, kể cả bản ghi ngừng hoạt động');
      }
      throw error;
    }
  }
  private async checkDepartment(db: mongo.Db, session: ClientSession, facilityId: Types.ObjectId, departmentId: Types.ObjectId | null, required: boolean) {
    if (!departmentId) { if (required) throw new CatalogError('INVALID_REFERENCE','Chuyên khoa phải thuộc một khoa'); return; }
    if (!await db.collection('departments').findOne({_id:departmentId,facilityId,status:'ACTIVE'},{session,projection:{_id:1}})) {
      throw new CatalogError('INVALID_REFERENCE','Khoa phải tồn tại, đang hoạt động và thuộc cùng cơ sở');
    }
  }
  private async audit(db: mongo.Db, session: ClientSession, actor: CatalogActor, kind: string, id: Types.ObjectId, command: CatalogMutation, correlationId: string, at: Date, changedFields: string[], beforeVersion: number | null, afterVersion: number, previousStatus: string | null, newStatus: string) {
    await db.collection('audit_events').insertOne({
      _id:new Types.ObjectId(),facilityId:new Types.ObjectId(actor.facilityId),actorId:new Types.ObjectId(actor.accountId),actorRoleSnapshot:'STAFF',
      action:`CATALOG_${command.operation}`,targetType:kind.toUpperCase(),targetId:id.toHexString(),outcome:'SUCCESS',
      reason:command.operation === 'SET_STATUS' ? command.reason : null,correlationId,occurredAt:at,createdAt:at,
      metadata:{staffId:actor.staffId,changedFields,beforeVersion,afterVersion,previousStatus,newStatus},
    },{session});
  }
}
