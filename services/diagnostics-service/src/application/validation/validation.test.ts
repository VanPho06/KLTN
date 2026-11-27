import {test} from 'node:test';
import assert from 'node:assert/strict';
import {requirePayment,requireTransition} from '../../domain/policies.js';
import {configInput,shiftInput} from './configuration.input.js';
import {reportContent} from './result.input.js';
import type {TaskView} from '../dto/task.dto.js';
import type {Actor} from '../dto/actor.dto.js';
const ID='0123456789abcdef01234567';
const actor:Actor={accountId:ID,staffId:ID,facilityId:ID,permission:'dia.task.perform'};
const task:TaskView={id:ID,orderId:ID,orderItemId:'i',visitId:ID,patientId:ID,doctorId:ID,
 serviceId:ID,serviceSnapshot:{name:'Test',serviceType:'LAB',serviceCode:'LAB'},roomId:ID,assignedTo:ID,
 status:'ACCEPTED',paymentStatus:'PENDING',requiresPayment:true,version:2,configurationVersion:0,priority:'ROUTINE',
 preparationMinutes:0,procedureMinutes:15,turnaroundMinutes:45,acceptedAt:null,startedAt:null,performedAt:null,releasedAt:null};
test('cấu hình có phòng duy nhất và thời lượng hợp lệ',()=>{
 const r=configInput({roomIds:[ID],preparationMinutes:5,procedureMinutes:15,turnaroundMinutes:30,roomCapacity:1,requiresPayment:true,status:'ACTIVE'});
 assert.equal(r.procedureMinutes,15);
 assert.throws(()=>configInput({...r,roomIds:[ID,ID]}));
 assert.throws(()=>configInput({...r,procedureMinutes:0}));
});
test('không được bắt đầu khi thanh toán chưa xác minh',()=>{
 assert.throws(()=>requirePayment(task),{code:'PAYMENT_NOT_VERIFIED'});
 assert.doesNotThrow(()=>requirePayment({...task,paymentStatus:'VERIFIED'}));
 assert.doesNotThrow(()=>requirePayment({...task,requiresPayment:false,paymentStatus:'NOT_REQUIRED'}));
});
test('kiểm tra trạng thái, version và nhân viên thực hiện',()=>{
 requireTransition(task,2,'ACCEPTED',actor);
 assert.throws(()=>requireTransition(task,1,'ACCEPTED'),{code:'VERSION_CONFLICT'});
 assert.throws(()=>requireTransition({...task,assignedTo:'abcdefabcdefabcdefabcdef'},2,'ACCEPTED',actor),{code:'FORBIDDEN'});
});
test('bắt buộc thời gian ca trực hợp lệ',()=>{
 assert.throws(()=>shiftInput({roomId:ID,staffId:ID,role:'TECHNICIAN',startAt:'2026-11-14T10:00:00.000Z',endAt:'2026-11-14T09:00:00.000Z'}));
});
test('kết quả cho phép ghi chú trống nhưng không cho nội dung rỗng',()=>{
 assert.equal(reportContent({conclusion:'Bình thường',notes:'',items:[]}).notes,'');
 assert.throws(()=>reportContent({conclusion:'',notes:'',items:[]}));
});
