import type { Connection } from 'mongoose';
const receipt={facilityId:1,actorAccountId:1,idempotencyKey:1} as const;
export async function initializeQueueStorage(connection:Connection){
  const db=connection.db;if(!db||db.databaseName!=='shms_access')throw new Error('Chỉ dùng shms_access');
  for(const name of ['queue_counters','queue_events','queue_operation_requests']){
    if(!(await db.listCollections({name}).toArray()).length){try{await db.createCollection(name);}catch(e){if(!(e&&typeof e==='object'&&'code'in e&&e.code===48))throw e;}}
  }
  await db.collection('queue_counters').createIndex({facilityId:1,queueId:1,serviceDate:1},{unique:true});
  await db.collection('queue_events').createIndex({facilityId:1,queueEntryId:1,occurredAt:1,_id:1});
  await db.collection('queue_events').createIndex({facilityId:1,eventType:1,occurredAt:-1});
  await db.collection('queue_operation_requests').createIndex(receipt,{unique:true});
}
export async function assertQueueStorage(connection:Connection){
  const db=connection.db;if(!db||db.databaseName!=='shms_access')throw new Error('Thiếu shms_access');
  for(const name of ['queue_entries','queue_counters','queue_events','queue_operation_requests'])if(!(await db.listCollections({name}).toArray()).length)throw new Error('Chạy db:indexes S2.10');
  const need=async(name:string,key:object,partial?:object)=>{
    const rows=await db.collection(name).indexes();
    if(!rows.some(i=>i.unique===true&&!i.sparse&&JSON.stringify(i.key)===JSON.stringify(key)&&JSON.stringify(i.partialFilterExpression)===JSON.stringify(partial)))throw new Error(`Thiếu unique index ${name}`);
  };
  await need('queue_entries',{facilityId:1,visitId:1,active:1},{active:true});
  await need('queue_entries',{facilityId:1,serviceDate:1,queueId:1,ticketNumber:1});
  await need('queue_entries',{facilityId:1,serviceDate:1,queueId:1,serving:1},{serving:true});
  await need('queue_entries',{facilityId:1,serviceDate:1,doctorId:1,status:1},{status:'IN_SERVICE'});
  await need('queue_counters',{facilityId:1,queueId:1,serviceDate:1});
  await need('queue_operation_requests',receipt);
}
