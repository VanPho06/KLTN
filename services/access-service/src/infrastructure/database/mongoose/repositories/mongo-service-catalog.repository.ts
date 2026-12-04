import { randomUUID } from 'node:crypto';
import { reserveBusinessCode } from './business-code.js';
import { Types, mongo, type Connection, type ClientSession, type QueryFilter } from 'mongoose';
import type { CatalogActor } from '../../../../application/ports/catalog-authorization.port.js';
import type { ServiceCatalogRepository, ServiceCatalogView, ServiceCatalogQuery, ServiceCatalogCommand, ServiceCatalogWriteResult } from '../../../../application/ports/service-catalog.repository.js';
import { CatalogError } from '../../../../application/errors/catalog.error.js';
import { ServiceCatalogModel, type ServiceCatalogRecord } from '../models/service-catalog.model.js';
type StoredService = ServiceCatalogRecord & {_id:Types.ObjectId};
function view(r:StoredService):ServiceCatalogView {
  return {id:r._id.toHexString(),facilityId:r.facilityId.toHexString(),serviceCode:r.serviceCode,name:r.name,serviceType:r.serviceType,
    departmentId:r.departmentId?.toHexString() ?? null,specialtyId:r.specialtyId?.toHexString() ?? null,
    durationMinutes:Number(r.durationMinutes),requiresRoom:r.requiresRoom,status:r.status,version:Number(r.version)};
}
const projection = 'facilityId serviceCode name serviceType departmentId specialtyId durationMinutes requiresRoom status version';
const escapeRegex = (value:string)=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
export class MongoServiceCatalogRepository implements ServiceCatalogRepository {
  constructor(private readonly connection:Connection) {}
  async list(facilityId:string,query:ServiceCatalogQuery) {
    const filter:QueryFilter<ServiceCatalogRecord> = {facilityId:new Types.ObjectId(facilityId)};
    if (query.status) filter.status = query.status;
    if (query.serviceType) filter.serviceType = query.serviceType;
    if (query.departmentId) filter.departmentId = new Types.ObjectId(query.departmentId);
    if (query.specialtyId) filter.specialtyId = new Types.ObjectId(query.specialtyId);
    if (query.requiresRoom !== undefined) filter.requiresRoom = query.requiresRoom;
    if (query.q) {const re = new RegExp(escapeRegex(query.q),'i');filter.$or = [{name:re},{serviceCode:re}];}
    const rows = await ServiceCatalogModel.find(filter).select(projection).sort({name:1,_id:1})
      .skip((query.page-1)*query.limit).limit(query.limit+1).maxTimeMS(2000).lean().exec();
    return {items:rows.slice(0,query.limit).map(view),page:query.page,limit:query.limit,hasMore:rows.length>query.limit};
  }
  async findById(facilityId:string,id:string) {
    const row = await ServiceCatalogModel.findOne({_id:new Types.ObjectId(id),facilityId:new Types.ObjectId(facilityId)})
      .select(projection).maxTimeMS(2000).lean().exec();
    return row ? view(row) : null;
  }
  async mutate(actor:CatalogActor,command:ServiceCatalogCommand,correlationId:string):Promise<ServiceCatalogWriteResult> {
    const db = this.connection.db;
    if (!db || db.databaseName !== 'shms_access') throw new CatalogError('CATALOG_STORAGE_NOT_READY','Storage S2 chưa sẵn sàng');
    const facilityId = new Types.ObjectId(actor.facilityId);
    const generatedCode = command.operation === 'CREATE' && !command.fields.serviceCode
      ? await reserveBusinessCode(db,facilityId,'service_catalogs','serviceCode','SVC') : null;
    try {
      return await this.connection.transaction<ServiceCatalogWriteResult>(async session=>{
        // Cùng guard với S2.3: tạo dịch vụ và ngừng khoa/chuyên khoa phải cạnh tranh cùng điểm ghi.
        const guard = await db.collection('catalog_write_guards').updateOne({_id:facilityId},{$set:{changeToken:randomUUID(),updatedAt:new Date()}},{session});
        if (guard.matchedCount !== 1) throw new CatalogError('CATALOG_STORAGE_NOT_READY','Chạy db:indexes để chuẩn bị guard cho cơ sở');
        if (!await db.collection('facilities').findOne({_id:facilityId,status:'ACTIVE'},{session,projection:{_id:1}})) throw new CatalogError('FACILITY_NOT_AVAILABLE','Cơ sở chưa hoạt động');
        const collection = db.collection<StoredService>('service_catalogs');
        if (command.operation === 'CREATE') {
          const fields = command.fields;
          const refs = await this.resolveReferences(db,session,facilityId,
            fields.departmentId ? new Types.ObjectId(fields.departmentId) : null,
            fields.specialtyId ? new Types.ObjectId(fields.specialtyId) : null);
          const now = new Date();
          const document = new ServiceCatalogModel({...fields,serviceCode:generatedCode ?? fields.serviceCode,...refs,_id:new Types.ObjectId(),facilityId,status:'ACTIVE',version:0,createdAt:now,updatedAt:now});
          await document.validate();
          const created = document.toObject();
          await collection.insertOne(created,{session});
          await this.audit(db,session,actor,command,created,null,Object.keys(fields),correlationId,now);
          return {item:view(created),changed:true};
        }
        const id = new Types.ObjectId(command.id);
        const current = await collection.findOne({_id:id,facilityId},{session});
        if (!current) throw new CatalogError('CATALOG_NOT_FOUND','Không tìm thấy dịch vụ trong cơ sở');
        if (current.version !== command.expectedVersion) throw new CatalogError('VERSION_CONFLICT','Dịch vụ đã thay đổi; tải lại trước khi lưu');
        if (!Number.isSafeInteger(current.version) || current.version >= 2147483647) throw new CatalogError('VERSION_LIMIT_REACHED','Version không hợp lệ hoặc đã đạt giới hạn');
        const fields = command.operation === 'SET_STATUS' ? {status:command.status} : command.fields;
        const changed = Object.entries(fields).filter(([key,value])=>current[key as keyof StoredService]!==value).map(([key])=>key);
        if (!changed.length) return {item:view(current),changed:false};
        // Duy trì policy TELECONSULT kể cả khi PATCH chỉ gửi requiresRoom.
        const candidate = new ServiceCatalogModel({...current,...fields});
        await candidate.validate().catch(error=>{
          if (error && typeof error === 'object' && 'name' in error && error.name === 'ValidationError') throw new CatalogError('INVALID_INPUT','Cấu hình dịch vụ không hợp lệ; TELECONSULT yêu cầu requiresRoom=false');
          throw error;
        });
        if (candidate.status === 'ACTIVE') {
          await this.resolveReferences(db,session,facilityId,current.departmentId,current.specialtyId);
        }
        if (changed.includes('durationMinutes') || changed.includes('requiresRoom') || (command.operation === 'SET_STATUS' && command.status === 'INACTIVE')) {
          await this.assertNoLiveUse(db,session,facilityId,id);
        }
        const now = new Date();
        const updated = await collection.findOneAndUpdate({_id:id,facilityId,version:command.expectedVersion},
          {$set:{...fields,updatedAt:now},$inc:{version:1}},{session,returnDocument:'after',includeResultMetadata:false});
        if (!updated) throw new CatalogError('VERSION_CONFLICT','Dịch vụ đã thay đổi; tải lại trước khi lưu');
        await this.audit(db,session,actor,command,updated,current,changed,correlationId,now);
        return {item:view(updated),changed:true};
      },{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000});
    } catch (error:unknown) {
      if (command.operation === 'CREATE' && error instanceof mongo.MongoServerError && error.code === 11000 &&
        error.keyPattern?.facilityId === 1 && error.keyPattern?.serviceCode === 1) {
        throw new CatalogError('CATALOG_CODE_CONFLICT','Mã dịch vụ đã tồn tại trong cơ sở, kể cả dịch vụ INACTIVE');
      }
      throw error;
    }
  }
  private async resolveReferences(db:mongo.Db,session:ClientSession,facilityId:Types.ObjectId,departmentId:Types.ObjectId|null,specialtyId:Types.ObjectId|null) {
    let resolvedDepartment = departmentId;
    if (specialtyId) {
      const specialty = await db.collection('specialties').findOne({_id:specialtyId,facilityId,status:'ACTIVE'},{session,projection:{departmentId:1}});
      if (!specialty || !(specialty.departmentId instanceof Types.ObjectId)) throw new CatalogError('INVALID_REFERENCE','Chuyên khoa phải ACTIVE và thuộc cùng cơ sở');
      if (resolvedDepartment && !resolvedDepartment.equals(specialty.departmentId)) throw new CatalogError('INVALID_REFERENCE','Chuyên khoa không thuộc khoa đã chọn');
      resolvedDepartment = specialty.departmentId;
    }
    if (resolvedDepartment && !await db.collection('departments').findOne({_id:resolvedDepartment,facilityId,status:'ACTIVE'},{session,projection:{_id:1}})) {
      throw new CatalogError('INVALID_REFERENCE','Khoa phải ACTIVE và thuộc cùng cơ sở');
    }
    return {departmentId:resolvedDepartment,specialtyId};
  }
  private async assertNoLiveUse(db:mongo.Db,session:ClientSession,facilityId:Types.ObjectId,serviceId:Types.ObjectId) {
    if (await db.collection('appointments').findOne({facilityId,serviceId,status:{$in:['REQUESTED','CONFIRMED','CHECKED_IN']}},{session,projection:{_id:1},maxTimeMS:3000})) {
      throw new CatalogError('CATALOG_IN_USE','Dịch vụ còn lịch hẹn chưa kết thúc; chưa thể thay cấu hình thời lượng/phòng hoặc ngừng dịch vụ');
    }
    // Visit không có serviceId: tra qua appointment. Không truy cập DB của CLS/Billing.
    const live = await db.collection('visits').aggregate([
      {$match:{facilityId,status:{$in:['CHECKED_IN','WAITING','IN_EXAMINATION','WAITING_RESULTS','CLINICALLY_COMPLETED']}}},
      {$lookup:{from:'appointments',localField:'appointmentId',foreignField:'_id',as:'appointment'}},
      {$match:{'appointment.facilityId':facilityId,'appointment.serviceId':serviceId}},{$limit:1},{$project:{_id:1}},
    ],{session,maxTimeMS:3000}).next();
    if (live) throw new CatalogError('CATALOG_IN_USE','Dịch vụ còn lượt khám theo lịch hẹn chưa đóng');
  }
  private async audit(db:mongo.Db,session:ClientSession,actor:CatalogActor,command:ServiceCatalogCommand,current:StoredService,previous:StoredService|null,changedFields:string[],correlationId:string,at:Date) {
    await db.collection('audit_events').insertOne({_id:new Types.ObjectId(),facilityId:new Types.ObjectId(actor.facilityId),
      actorId:new Types.ObjectId(actor.accountId),actorRoleSnapshot:'STAFF',action:`SERVICE_CATALOG_${command.operation}`,targetType:'SERVICE_CATALOGS',targetId:current._id.toHexString(),
      outcome:'SUCCESS',reason:command.operation === 'SET_STATUS' ? command.reason : null,correlationId,createdAt:at,occurredAt:at,
      metadata:{staffId:actor.staffId,changedFields,beforeVersion:previous?.version ?? null,afterVersion:current.version,
        previousStatus:previous?.status ?? null,newStatus:current.status}}, {session});
  }
}
