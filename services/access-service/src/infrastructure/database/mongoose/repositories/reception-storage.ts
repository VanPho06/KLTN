import type { Connection } from 'mongoose';
const receiptKey={facilityId:1,actorAccountId:1,idempotencyKey:1} as const;
export async function initializeReceptionStorage(connection:Connection) {
  const db=connection.db;if(!db||db.databaseName!=='shms_access')throw new Error('Chỉ dùng shms_access');
  if(!(await db.listCollections({name:'appointment_checkin_requests'}).toArray()).length){
    try{await db.createCollection('appointment_checkin_requests');}
    catch(e){if(!(e&&typeof e==='object'&&'code' in e&&e.code===48))throw e;}
  }
  await db.collection('appointment_checkin_requests').createIndex(receiptKey,{unique:true});
  await db.collection('appointment_checkin_requests').createIndex({facilityId:1,appointmentId:1});
}
export async function assertReceptionStorage(connection:Connection) {
  const db=connection.db;if(!db||db.databaseName!=='shms_access')throw new Error('Thiếu database S2');
  for(const name of ['visits','appointment_checkin_requests'])if(!(await db.listCollections({name}).toArray()).length)throw new Error('Chạy db:indexes S2.9');
  const eq=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
  const visits=await db.collection('visits').indexes();
  if(!visits.some(i=>i.unique===true&&!i.sparse&&!i.partialFilterExpression&&eq(i.key,{facilityId:1,visitCode:1})))throw new Error('Thiếu unique visitCode index');
  if(!visits.some(i=>i.unique===true&&!i.sparse&&eq(i.key,{facilityId:1,appointmentId:1})&&eq(i.partialFilterExpression,{appointmentId:{$type:'objectId'}})))throw new Error('Thiếu unique appointment/visit index');
  const receipts=await db.collection('appointment_checkin_requests').indexes();
  if(!receipts.some(i=>i.unique===true&&!i.sparse&&!i.partialFilterExpression&&eq(i.key,receiptKey)))throw new Error('Thiếu unique check-in idempotency index');
}
