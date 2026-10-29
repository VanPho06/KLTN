import { QueueEntryModel } from '../../infrastructure/database/mongoose/models/queue-entry.model.js';
import { initializeQueueStorage } from '../../infrastructure/database/mongoose/repositories/queue-storage.js';
import { VisitModel } from '../../infrastructure/database/mongoose/models/visit.model.js';
import { initializeReceptionStorage } from '../../infrastructure/database/mongoose/repositories/reception-storage.js';
import { initializeAppointmentRescheduleStorage } from '../../infrastructure/database/mongoose/repositories/appointment-reschedule-storage.js';
import { AppointmentModel } from '../../infrastructure/database/mongoose/models/appointment.model.js';
import { initializeAppointmentStorage } from '../../infrastructure/database/mongoose/repositories/appointment-storage.js';
import { AppointmentSlotModel } from '../../infrastructure/database/mongoose/models/appointment-slot.model.js';
import { initializeAppointmentSlotStorage } from '../../infrastructure/database/mongoose/repositories/appointment-slot-storage.js';
import { DoctorScheduleModel } from '../../infrastructure/database/mongoose/models/doctor-schedule.model.js';
import { ServiceCatalogModel } from '../../infrastructure/database/mongoose/models/service-catalog.model.js';
import { initializeCatalogWriteStorage } from '../../infrastructure/database/mongoose/repositories/catalog-write-storage.js';
import 'dotenv/config';
import mongoose from 'mongoose';
import { loadConfig } from '../config.js';
import { connectAccessDatabase } from '../../infrastructure/database/mongoose/connection.js';
import { FacilityModel } from '../../infrastructure/database/mongoose/models/facility.model.js';
import { DepartmentModel } from '../../infrastructure/database/mongoose/models/department.model.js';
import { SpecialtyModel } from '../../infrastructure/database/mongoose/models/specialty.model.js';
import { RoomModel } from '../../infrastructure/database/mongoose/models/room.model.js';

async function main() {
  await connectAccessDatabase(loadConfig().mongoUri);
  // Tuần tự, không xóa index cũ và không xóa dữ liệu.
  for (const item of [FacilityModel, DepartmentModel, SpecialtyModel, RoomModel, ServiceCatalogModel, DoctorScheduleModel, AppointmentSlotModel, AppointmentModel, VisitModel, QueueEntryModel]) {
    await item.createCollection();
    await item.createIndexes();
    console.log(`Đã bảo đảm index: ${item.collection.collectionName}`);
  }
  await initializeCatalogWriteStorage(mongoose.connection);
  await initializeAppointmentSlotStorage(mongoose.connection);
  await initializeAppointmentStorage(mongoose.connection);
  await initializeAppointmentRescheduleStorage(mongoose.connection);
  await initializeReceptionStorage(mongoose.connection);
  await initializeQueueStorage(mongoose.connection);
  console.log('Đã chuẩn bị audit_events và catalog_write_guards cho các cơ sở hiện có');
}
main().catch((error: unknown) => {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  console.error('Tạo index thất bại:', { errorName: error instanceof Error ? error.name : 'UnknownError', code });
  console.error('Nếu trùng dữ liệu/index, kiểm tra trước; không drop database hoặc syncIndexes để né lỗi.');
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
