// Tạo danh mục DEMO vào cơ sở đã có. Không tạo cơ sở hoặc sửa facilityId của IAM.
import 'dotenv/config';
import mongoose from 'mongoose';
import { createHash } from 'node:crypto';
import { connectAccessDatabase } from '../../infrastructure/database/mongoose/connection.js';
import { DepartmentModel } from '../../infrastructure/database/mongoose/models/department.model.js';
import { SpecialtyModel } from '../../infrastructure/database/mongoose/models/specialty.model.js';
import { RoomModel } from '../../infrastructure/database/mongoose/models/room.model.js';
const oid = (facility: string, code: string) => new mongoose.Types.ObjectId(createHash('sha256').update(`shms-s2-2:${facility}:${code}`).digest('hex').slice(0,24));
async function main() {
  if (process.env.NODE_ENV === 'production' || process.env.SHMS_DEMO_SEED !== 'local-only') throw new Error('Cần SHMS_DEMO_SEED=local-only ở môi trường phát triển');
  const raw = process.argv[2]; if (!raw || !/^[a-f0-9]{24}$/i.test(raw)) throw new Error('Truyền facilityId 24 hex');
  const uri = process.env.MONGODB_URI ?? ''; const u = new URL(uri);
  if (u.protocol !== 'mongodb:' || !['127.0.0.1','localhost','[::1]'].includes(u.hostname)) throw new Error('Chỉ dùng MongoDB local');
  await connectAccessDatabase(uri);
  const db = mongoose.connection.db!, facilityId = new mongoose.Types.ObjectId(raw);
  const fid=facilityId.toHexString();
  const noi=oid(fid,'D-NOI'), cls=oid(fid,'D-CLS');
  const groups = [
    {collection:'departments',codeKey:'departmentCode',rows:[
      {_id:noi,facilityId,departmentCode:'DEMO-S2-NOI',name:'[DEMO] Khoa Nội',description:null,status:'ACTIVE'},
      {_id:cls,facilityId,departmentCode:'DEMO-S2-CLS',name:'[DEMO] Khoa Cận lâm sàng',description:null,status:'ACTIVE'}]},
    {collection:'specialties',codeKey:'specialtyCode',rows:[
      {_id:oid(fid,'S-NOI'),facilityId,specialtyCode:'DEMO-S2-NOI',name:'[DEMO] Nội tổng quát',departmentId:noi,description:null,status:'ACTIVE'},
      {_id:oid(fid,'S-CDHA'),facilityId,specialtyCode:'DEMO-S2-CDHA',name:'[DEMO] Chẩn đoán hình ảnh',departmentId:cls,description:null,status:'ACTIVE'}]},
    {collection:'rooms',codeKey:'roomCode',rows:[
      {_id:oid(fid,'R-01'),facilityId,roomCode:'DEMO-S2-P01',name:'[DEMO] Phòng khám 01',departmentId:noi,roomType:'CONSULTATION',status:'ACTIVE'},
      {_id:oid(fid,'R-02'),facilityId,roomCode:'DEMO-S2-P02',name:'[DEMO] Phòng chụp',departmentId:cls,roomType:'IMAGING',status:'MAINTENANCE'},
      {_id:oid(fid,'R-03'),facilityId,roomCode:'DEMO-S2-P03',name:'[DEMO] Phòng xét nghiệm',departmentId:cls,roomType:'LAB',status:'INACTIVE'}]},
  ];
  // Validate bằng model trước khi dùng raw collection trong transaction.
  for (const group of groups) for (const row of group.rows) {
    const document = group.collection === 'departments' ? new DepartmentModel(row) : group.collection === 'specialties' ? new SpecialtyModel(row) : new RoomModel(row);
    await document.validate();
  }
  for (const name of ['departments','specialties','rooms','audit_events']) {
    if (!(await db.listCollections({name}).toArray()).length) await db.createCollection(name);
  }
  const result = await mongoose.connection.transaction(async session => {
    const facility = await db.collection('facilities').findOne({_id:facilityId,status:'ACTIVE'}, {session});
    if (!facility) throw new Error('Cơ sở chưa có hoặc không ACTIVE; không tự tạo cơ sở thay thế');
    let created = 0;
    for (const group of groups) for (const row of group.rows) {
      const r=row as unknown as Record<string, unknown>;
      const collection = db.collection(group.collection);
      const matches = await collection.find({$or:[{_id:row._id},{facilityId,[group.codeKey]:r[group.codeKey]}]}, {session}).toArray();
      if (matches.length) {
        const existing=matches[0];
        if(matches.length !== 1 || !existing || Object.entries(r).some(([key,value])=>JSON.stringify(existing[key]) !== JSON.stringify(value))) throw new Error(`Danh mục ${group.collection} đã thay đổi; không ghi đè`);
      } else {
        await collection.insertOne({...row,createdAt:new Date(),updatedAt:new Date(),version:0}, {session});created++;
      }
    }
    if(created) await db.collection('audit_events').insertOne({facilityId,actorId:null,actorRoleSnapshot:'SYSTEM_BOOTSTRAP',
      action:'S2_CATALOG_DEMO_CREATED',targetType:'FACILITY',targetId:fid,outcome:'SUCCESS',reason:'Dữ liệu giả học S2',
      correlationId:new mongoose.Types.ObjectId().toHexString(),occurredAt:new Date(),createdAt:new Date(),metadata:{fixture:'shms-s2-2',created}}, {session});
    return {created};
  });
  console.log({facilityId:fid,...result,departmentId:noi.toHexString(),specialtyId:oid(fid,'S-NOI').toHexString(),roomId:oid(fid,'R-01').toHexString()});
}
main().catch((error: unknown)=>{console.error(error instanceof Error ? error.message : 'Seed thất bại');process.exitCode=1;}).finally(()=>mongoose.disconnect());
