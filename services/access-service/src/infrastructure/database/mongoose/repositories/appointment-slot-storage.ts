import type { Connection } from 'mongoose';
const requestKey={facilityId:1,actorAccountId:1,idempotencyKey:1} as const;
const slotKey={facilityId:1,practitionerId:1,startAt:1,endAt:1} as const;
export async function initializeAppointmentSlotStorage(connection: Connection) {
  const db=connection.db;
  if (!db || db.databaseName!=='shms_access') throw new Error('Chỉ dùng shms_access');
  if (!(await db.listCollections({name:'slot_generation_requests'}).toArray()).length) {
    try {await db.createCollection('slot_generation_requests');}
    catch(e){if (!(e && typeof e==='object' && 'code' in e && e.code===48)) throw e;}
  }
  await db.collection('slot_generation_requests').createIndex(requestKey,{unique:true});
  await db.collection('slot_generation_requests').createIndex({facilityId:1,scheduleId:1,generatedAt:-1});
}
export async function assertAppointmentSlotStorage(connection: Connection) {
  const db=connection.db;
  if (!db || db.databaseName!=='shms_access') throw new Error('Thiếu database S2');
  for (const [name,key] of [['appointment_slots',slotKey],['slot_generation_requests',requestKey]] as const) {
    if (!(await db.listCollections({name}).toArray()).length) throw new Error('Chạy db:indexes S2.6 để chuẩn bị slot');
    const indexes=await db.collection(name).indexes();
    if (!indexes.some(i=>i.unique===true&&!i.partialFilterExpression&&!i.sparse&&JSON.stringify(i.key)===JSON.stringify(key))) throw new Error(`Thiếu unique index ${name}; chạy db:indexes`);
  }
}
