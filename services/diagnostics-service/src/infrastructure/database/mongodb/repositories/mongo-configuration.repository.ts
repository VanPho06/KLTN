import type {DiagnosticConfigurationDocument} from '../models/diagnostic-configuration.document.js';
import {ObjectId,type ClientSession} from 'mongodb';
import type {Actor} from '../../../../application/dto/actor.dto.js';
import type {ConfigurationInput, ConfigurationView, ShiftInput} from '../../../../application/dto/configuration.dto.js';
import type {ServiceReference} from '../../../../application/dto/directory.dto.js';
import { AppError,oid,int,obj,str,stamp,hex,N,now,scope,transaction,col,audit,requireRow,type D } from '../connection.js';
import {configView} from '../mappers/diagnostic-configuration.mapper.js';
export async function listConfigs(a: Actor) { const rows = await col('diagnostic_service_configs').find(scope(a)).sort({ serviceCode: 1 }).limit(500).toArray(); return rows.map(d=>configView(d as unknown as DiagnosticConfigurationDocument)); }

export async function saveConfig(a:Actor, service:ServiceReference, input:ConfigurationInput) {
    const serviceId=service.id;
    const b=input;
    const patch={ serviceId:oid(serviceId),serviceCode:service.serviceCode,name:service.name,serviceType:service.serviceType,
      roomIds:input.roomIds.map(x=>oid(x)),preparationMinutes:input.preparationMinutes,
      procedureMinutes:input.procedureMinutes,turnaroundMinutes:input.turnaroundMinutes,
      roomCapacity:input.roomCapacity,requiresPayment:input.requiresPayment,status:input.status };
    return transaction(async (s) => {
        // One write-guard per facility prevents write-skew in config and room shifts.
        await col('facility_config_guards').updateOne({_id:N(a.facilityId)},
          {$inc:{version:1},$set:{updatedAt:now()}},{upsert:true,session:s});
        // A physical room has one shared capacity, independent of the service used there.
        const others=await col('diagnostic_service_configs').find({ ...scope(a),status:'ACTIVE',
          serviceId:{$ne:oid(serviceId)},roomIds:{$in:b.roomIds.map(x=>oid(x))}},{session:s}).toArray();
        if(others.some(other=>other.roomCapacity!==b.roomCapacity))
          throw new AppError('ROOM_CAPACITY_MISMATCH','Các dịch vụ cùng phòng phải có cùng sức chứa',409);
        const old = await col('diagnostic_service_configs').findOne({ ...scope(a), serviceId: oid(serviceId) }, { session: s });
        if (old && int(b.expectedVersion, 'expectedVersion') !== old.version)
            throw new AppError('VERSION_CONFLICT', 'Cấu hình đã thay đổi', 409);
        if (!old && b.expectedVersion !== undefined)
            throw new AppError('VERSION_CONFLICT', 'Cấu hình chưa tồn tại; không gửi expectedVersion', 409);
        if (old) {
            const active = await col('diagnostic_tasks').findOne({ ...scope(a), serviceId: oid(serviceId), status: { $in: ['ACCEPTED', 'IN_PROGRESS', 'RESULT_READY'] } }, { session: s });
            if (active && (patch.status === 'INACTIVE' || JSON.stringify(old.roomIds) !== JSON.stringify(patch.roomIds) || old.roomCapacity !== patch.roomCapacity))
                throw new AppError('CONFIG_IN_USE', 'Còn tác vụ đang thực hiện, không đổi phòng hoặc sức chứa', 409);
            const after = await col('diagnostic_service_configs').findOneAndUpdate({ _id: old._id, version: old.version }, { $set: { ...patch, updatedAt: now() }, $inc: { version: 1 } }, { session: s, returnDocument: 'after' });
            await audit(s, a, 'S4_CONFIG_UPDATED', String(old._id));
            return configView(requireRow(after) as unknown as DiagnosticConfigurationDocument);
        }
        const doc = { _id: new ObjectId(), facilityId: N(a.facilityId), ...patch, version: 0, createdAt: now(), updatedAt: now() };
        await col('diagnostic_service_configs').insertOne(doc, { session: s });
        await audit(s, a, 'S4_CONFIG_CREATED', String(doc._id));
        return configView(doc as unknown as DiagnosticConfigurationDocument);
    });
}
export async function listShifts(a: Actor) { const rows = await col('diagnostic_room_shifts').find(scope(a)).sort({ startAt: -1 }).limit(200).toArray(); return rows.map(r => ({ id: hex(r._id), roomId: hex(r.roomId), staffId: hex(r.staffId), role: r.role, startAt: r.startAt, endAt: r.endAt, version: r.version })); }
export async function addShift(a: Actor, input:ShiftInput) {
    const b=input, roomId=oid(input.roomId),staffId=oid(input.staffId);
    const startAt=new Date(input.startAt),endAt=new Date(input.endAt),role=input.role;
    // S1 ACTIVE/jobType was verified in Application before calling this repository; IAM re-verifies actor permissions on each request.
    return transaction(async (s) => {
      await col('facility_config_guards').updateOne({_id:N(a.facilityId)},{$inc:{version:1},$set:{updatedAt:now()}},{upsert:true,session:s});
      const clash = await col('diagnostic_room_shifts').findOne({ ...scope(a), staffId, startAt: { $lt: endAt }, endAt: { $gt: startAt } }, { session: s }); if (clash)
        throw new AppError('SHIFT_OVERLAP', 'Nhân viên đã trực phòng này trong khoảng đó', 409); const d = { _id: new ObjectId(), facilityId: N(a.facilityId), roomId, staffId, role, startAt, endAt, version: 0, createdAt: now(), updatedAt: now() }; await col('diagnostic_room_shifts').insertOne(d, { session: s }); await audit(s, a, 'S4_SHIFT_CREATED', String(d._id)); return { id: hex(d._id) }; });
}

export async function configFor(a:Actor,serviceId:string):Promise<ConfigurationView|null>{
 const c=await col('diagnostic_service_configs').findOne({...scope(a),serviceId:oid(serviceId)});
 return c?configView(c as unknown as DiagnosticConfigurationDocument):null;
}
export async function isOnShift(a:Actor,roomId:string,at:Date):Promise<boolean>{
 return !!await col('diagnostic_room_shifts').findOne({...scope(a),staffId:N(a.staffId),roomId:oid(roomId),startAt:{$lte:at},endAt:{$gt:at}});
}
