import type { Types, ClientSession, mongo } from 'mongoose';
import type { CatalogKind } from '../../../../application/ports/catalog-read.repository.js';
import { CatalogError } from '../../../../application/errors/catalog.error.js';
const liveVisits = ['CHECKED_IN','WAITING','IN_EXAMINATION','WAITING_RESULTS','CLINICALLY_COMPLETED'];
const liveAppointments = ['REQUESTED','CONFIRMED','CHECKED_IN'];
// Gọi sau khi lấy guard cơ sở trong cùng transaction. Chỉ đọc dữ liệu S2.
export async function assertCatalogCanLeaveActive(db: mongo.Db, session: ClientSession, facilityId: Types.ObjectId, kind: CatalogKind, id: Types.ObjectId) {
  const options = {session,projection:{_id:1},maxTimeMS:3000};
  async function rejectIf(collection: string, filter: mongo.Document, label: string) {
    if (await db.collection(collection).findOne({facilityId,...filter},options)) {
      throw new CatalogError('CATALOG_IN_USE',`Chưa thể ngừng sử dụng: còn ${label}. Hãy xử lý dữ liệu liên quan trước.`);
    }
  }
  let specialtyIds = [id];
  if (kind === 'departments') {
    await rejectIf('specialties',{departmentId:id,status:'ACTIVE'},'chuyên khoa hoạt động');
    await rejectIf('rooms',{departmentId:id,status:{$in:['ACTIVE','MAINTENANCE']}},'phòng đang hoạt động hoặc bảo trì');
    await rejectIf('service_catalogs',{departmentId:id,status:'ACTIVE'},'dịch vụ hoạt động');
    const children = await db.collection('specialties').find({facilityId,departmentId:id},options).toArray();
    specialtyIds = children.map(row => row._id);
  }
  if (kind !== 'rooms') {
    await rejectIf('service_catalogs',{specialtyId:{$in:specialtyIds},status:'ACTIVE'},'dịch vụ của chuyên khoa');
  }
  const resource = kind === 'rooms' ? {roomId:id} : {specialtyId:{$in:specialtyIds}};
  // Thận trọng: cả lịch DRAFT/SUSPENDED còn phải được xử lý; không tự xóa lịch cũ.
  await rejectIf('doctor_schedules',{...resource,status:{$in:['DRAFT','PUBLISHED','SUSPENDED']}},'lịch bác sĩ chưa kết thúc');
  await rejectIf('appointment_slots',{...resource,status:{$in:['OPEN','FULL','BLOCKED']},endAt:{$gt:new Date()}},'khung giờ tương lai');
  if (kind !== 'rooms') {
    await rejectIf('appointments',{specialtyId:{$in:specialtyIds},status:{$in:liveAppointments}},'lịch hẹn chưa kết thúc');
  } else {
    // Appointment không có roomId: tra phòng qua slot, đúng data dictionary.
    const found = await db.collection('appointments').aggregate([
      {$match:{facilityId,status:{$in:liveAppointments}}},
      {$lookup:{from:'appointment_slots',localField:'slotId',foreignField:'_id',as:'slot'}},
      {$match:{'slot.facilityId':facilityId,'slot.roomId':id}},{$limit:1},{$project:{_id:1}},
    ],{session,maxTimeMS:3000}).next();
    if (found) throw new CatalogError('CATALOG_IN_USE','Phòng còn lịch hẹn chưa kết thúc');
  }
  const field = {departments:'assignment.departmentId',specialties:'assignment.specialtyId',rooms:'assignment.roomId'}[kind];
  await rejectIf('visits',{[field]:id,status:{$in:liveVisits}},'lượt khám chưa đóng');
}
