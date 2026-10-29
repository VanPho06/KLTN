import { randomUUID } from 'node:crypto';
import { Types, type Connection } from 'mongoose';
export async function initializeCatalogWriteStorage(connection: Connection) {
  const db = connection.db;
  if (!db || db.databaseName !== 'shms_access') throw new Error('Chỉ chuẩn bị storage trong shms_access');
  for (const name of ['catalog_write_guards','audit_events']) {
    if (!(await db.listCollections({name}).toArray()).length) {
      try { await db.createCollection(name); }
      catch (error) { if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 48)) throw error; }
    }
  }
  await db.collection('audit_events').createIndex({facilityId:1,targetType:1,targetId:1,occurredAt:-1});
  await db.collection('audit_events').createIndex({actorId:1,occurredAt:-1});
  await db.collection('audit_events').createIndex({correlationId:1});
  await db.collection('audit_events').createIndex({action:1,outcome:1,occurredAt:-1});
  for await (const facility of db.collection('facilities').find({}, {projection:{_id:1}})) {
    await db.collection('catalog_write_guards').updateOne({_id:facility._id}, {$setOnInsert:{changeToken:randomUUID(),updatedAt:new Date()}}, {upsert:true});
  }
}
export async function assertCatalogWriteStorage(connection: Connection) {
  const db = connection.db;
  if (!db || db.databaseName !== 'shms_access') throw new Error('Thiếu database shms_access');
  const hello = await db.admin().command({hello:1});
  if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('S2.4 cần MongoDB replica set để chạy transaction');
  for (const name of ['catalog_write_guards','audit_events']) {
    if (!(await db.listCollections({name}).toArray()).length) throw new Error('Chạy db:indexes trước S2.4');
  }
  const codes = {departments:'departmentCode',specialties:'specialtyCode',rooms:'roomCode',service_catalogs:'serviceCode'};
  for (const [collection, code] of Object.entries(codes)) {
    const indexes = await db.collection(collection).indexes();
    if (!indexes.some(index => index.unique === true && !index.partialFilterExpression && !index.sparse &&
      JSON.stringify(index.key) === JSON.stringify({facilityId:1,[code]:1}))) {
      throw new Error(`Thiếu unique index ${collection}; chạy db:indexes trước`);
    }
  }
}
export async function assertDoctorScheduleStorage(connection: Connection) {
  const db = connection.db;
  if (!db || !(await db.listCollections({name:'doctor_schedules'}).toArray()).length) throw new Error('Chạy db:indexes để tạo doctor_schedules');
  const indexes = await db.collection('doctor_schedules').indexes();
  for (const key of [{facilityId:1,practitionerId:1,validFrom:1,validTo:1,status:1},{facilityId:1,roomId:1,status:1,validFrom:1,validTo:1}]) {
    if (!indexes.some(i=>JSON.stringify(i.key)===JSON.stringify(key))) throw new Error('Thiếu index lịch bác sĩ; chạy db:indexes');
  }
}