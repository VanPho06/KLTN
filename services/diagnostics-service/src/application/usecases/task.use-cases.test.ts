import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DiagnosticTaskUseCases} from './task.use-cases.js';
import type {ConfigurationRepository,DiagnosticTaskRepository} from '../ports/repositories.js';
import type {Actor} from '../dto/actor.dto.js';
import type {TaskView} from '../dto/task.dto.js';
const ID='0123456789abcdef01234567';
const actor:Actor={accountId:ID,staffId:ID,facilityId:ID,permission:'dia.task.perform'};
const task:TaskView={id:ID,orderId:ID,orderItemId:'item',visitId:ID,patientId:ID,doctorId:ID,serviceId:ID,
 serviceSnapshot:{name:'Test',serviceCode:'LAB',serviceType:'LAB'},roomId:ID,assignedTo:ID,
 status:'ACCEPTED',paymentStatus:'PENDING',requiresPayment:true,version:1,configurationVersion:0,priority:'ROUTINE',
 preparationMinutes:0,procedureMinutes:10,turnaroundMinutes:20,acceptedAt:null,startedAt:null,performedAt:null,releasedAt:null};
test('Use Case chặn start nếu chưa xác minh thanh toán, không gọi repository mutation',async()=>{
 let writes=0;
 const tasks={getTask:async()=>task,start:async()=>{writes++;return task;}} as unknown as DiagnosticTaskRepository;
 const configs={isOnShift:async()=>true} as unknown as ConfigurationRepository;
 const uc=new DiagnosticTaskUseCases(tasks,configs);
 await assert.rejects(()=>uc.start(actor,ID,{expectedVersion:1}),{code:'PAYMENT_NOT_VERIFIED'});
 assert.equal(writes,0);
});
test('Use Case chặn accept vào phòng chưa cấu hình, không ghi task',async()=>{
 let writes=0;
 const tasks={getTask:async()=>({...task,status:'REQUESTED',assignedTo:null,version:0}),
  accept:async()=>{writes++;return task;}} as unknown as DiagnosticTaskRepository;
 const configs={configFor:async()=>null,isOnShift:async()=>true} as unknown as ConfigurationRepository;
 const uc=new DiagnosticTaskUseCases(tasks,configs);
 await assert.rejects(()=>uc.accept(actor,ID,{expectedVersion:0,roomId:ID}),{code:'ROOM_NOT_CONFIGURED'});
 assert.equal(writes,0);
});
