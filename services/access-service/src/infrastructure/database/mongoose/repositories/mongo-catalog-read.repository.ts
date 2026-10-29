import { QueryFilter, Types } from "mongoose";
import { CatalogActor, CatalogAuthorizationPort } from "../../../../application/ports/catalog-authorization.port.js";
import { CatalogItem, CatalogKind, CatalogPage, CatalogQuery, CatalogReadRepository, FacilityView } from "../../../../application/ports/catalog-read.repository.js";
import { S2CatalogPermission } from "../../../../domain/catalog/catalog-permisstion.js";
import { DepartmentModel, DepartmentRecord } from "../models/department.model.js";
import { RoomModel, RoomRecord } from "../models/room.model.js";
import { SpecialtyModel, SpecialtyRecord } from "../models/specialty.model.js";
import { FacilityModel } from "../models/facility.model.js";

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Các mapper chỉ trả trường công khai của catalog.
function mapDepartment(r: DepartmentRecord & { _id: Types.ObjectId }) {
  return {  id: r._id.toHexString(), 
            facilityId: r.facilityId.toHexString(), 
            name: r.name,
            status: r.status, 
            version: Number(r.version), 
            departmentCode: r.departmentCode, 
            description: r.description ?? null, };
}
function mapSpecialty(r: SpecialtyRecord & { _id: Types.ObjectId }) {
    return {
        id: r._id.toHexString(),
        facilityId: r.facilityId.toHexString(),
        name: r.name,
        status: r.status,
        version: Number(r.version),
        specialtyCode: r.specialtyCode,
        departmentId: r.departmentId.toHexString(),
        description: r.description ?? null, };
}
function mapRoom(r: RoomRecord & { _id: Types.ObjectId }) {
    return {
        id: r._id.toHexString(),
        facilityId: r.facilityId.toHexString(),
        name: r.name,
        status: r.status,
        version: Number(r.version),
        roomCode: r.roomCode,
        departmentId: r.departmentId?.toHexString() ?? null,
        roomType: r.roomType,
    };
}
export class MongoCatalogReadRepository implements CatalogReadRepository{
    async findFacility(facilityId: string): Promise<FacilityView | null> {
        const r = await FacilityModel.findOne({_id: new Types.ObjectId(facilityId)})
        .select('facilityCode name address timezone phone status version').maxTimeMS(2000).lean().exec()
        if(!r) return null;
        return({id: r._id.toHexString(), facilityCode: r.facilityCode, name: r.name,
          address: { line: r.address.line, ward:r.address.ward , district: r.address.district, province: r.address.province, countryCode: r.address.countryCode },
          timezone: r.timezone, phone: r.phone ?? null, status: r.status, version: Number(r.version)})
        
    }
    async list(kind: CatalogKind, facilityId: string, query: CatalogQuery): Promise<CatalogPage> {
    let items: CatalogItem[];
    if (kind === 'departments') {
      const filter: QueryFilter<DepartmentRecord> = { facilityId: new Types.ObjectId(facilityId) };
      if (query.status === 'MAINTENANCE') throw new Error('Invalid status for catalog');
      if (query.status) filter.status = query.status;
      if (query.q) { const re = new RegExp(escapeRegex(query.q), 'i'); filter.$or = [{ name: re }, { departmentCode: re }]; }
      const rows = await DepartmentModel.find(filter).select('facilityId name status version departmentCode description')
        .sort({ name: 1, _id: 1 }).skip((query.page - 1) * query.limit).limit(query.limit + 1).maxTimeMS(2000).lean().exec();
      items = rows.map(mapDepartment);
    }
    else if (kind === 'specialties') {
      const filter: QueryFilter<SpecialtyRecord> = { facilityId: new Types.ObjectId(facilityId) };
      if (query.status === 'MAINTENANCE') throw new Error('Invalid status for catalog');
      if (query.status) filter.status = query.status;
      if (query.q) { const re = new RegExp(escapeRegex(query.q), 'i'); filter.$or = [{ name: re }, { specialtyCode: re }]; }
      if (query.departmentId) filter.departmentId = new Types.ObjectId(query.departmentId);
      const rows = await SpecialtyModel.find(filter).select('facilityId name status version specialtyCode departmentId description')
        .sort({ name: 1, _id: 1 }).skip((query.page - 1) * query.limit).limit(query.limit + 1).maxTimeMS(2000).lean().exec();
      items = rows.map(mapSpecialty);
    }
    else {
      const filter: QueryFilter<RoomRecord> = { facilityId: new Types.ObjectId(facilityId) };
      if (query.status) filter.status = query.status;
      if (query.q) { const re = new RegExp(escapeRegex(query.q), 'i'); filter.$or = [{ name: re }, { roomCode: re }]; }
      if (query.departmentId) filter.departmentId = new Types.ObjectId(query.departmentId);
      if (query.roomType) filter.roomType = query.roomType;
      const rows = await RoomModel.find(filter).select('facilityId name status version roomCode departmentId roomType')
        .sort({ name: 1, _id: 1 }).skip((query.page - 1) * query.limit).limit(query.limit + 1).maxTimeMS(2000).lean().exec();
      items = rows.map(mapRoom);
    }
    return { items: items.slice(0, query.limit), page: query.page, limit: query.limit, hasMore: items.length > query.limit };
  }
  async findById(kind: CatalogKind, facilityId: string, id: string): Promise<CatalogItem | null> {
    const filter = { _id: new Types.ObjectId(id), facilityId: new Types.ObjectId(facilityId) };
    if (kind === 'departments') {
      const row = await DepartmentModel.findOne(filter).select('facilityId name status version departmentCode description').maxTimeMS(2000).lean().exec();
      return row ? mapDepartment(row) : null;
    }
    else if (kind === 'specialties') {
      const row = await SpecialtyModel.findOne(filter).select('facilityId name status version specialtyCode departmentId description').maxTimeMS(2000).lean().exec();
      return row ? mapSpecialty(row) : null;
    }
    else {
      const row = await RoomModel.findOne(filter).select('facilityId name status version roomCode departmentId roomType').maxTimeMS(2000).lean().exec();
      return row ? mapRoom(row) : null;
    }
  }
    

}