import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DiagnosticTask,type DiagnosticTaskSnapshot} from './diagnostic-task.entity.js';
import {DiagnosticConfiguration} from './diagnostic-configuration.entity.js';
import {DiagnosticOrder} from './diagnostic-order.entity.js';
import {DiagnosticResult} from './diagnostic-result.entity.js';
import {DiagnosticRoomShift} from './diagnostic-room-shift.entity.js';
import {DiagnosticDuration} from '../value-objects/diagnostic-duration.vo.js';
import {DiagnosticResultContent} from '../value-objects/result-content.vo.js';
const ID='0123456789abcdef01234567';
function task():DiagnosticTaskSnapshot{return {id:ID,orderId:ID,orderItemId:'item',visitId:ID,patientId:ID,
 doctorId:ID,serviceId:ID,serviceSnapshot:{serviceType:'LAB',name:'Test',serviceCode:'LAB'},
 status:'ACCEPTED',paymentStatus:'PENDING',requiresPayment:true,
 roomId:ID,assignedTo:ID,version:1,configurationVersion:0,priority:'ROUTINE',
 preparationMinutes:5,procedureMinutes:10,turnaroundMinutes:30,
 acceptedAt:null,startedAt:null,performedAt:null,releasedAt:null};}
test('DiagnosticTask: hành vi thuộc Domain và không thay đổi snapshot ngoài',()=>{
 const original=task(), entity=DiagnosticTask.restore(original);
 original.status='RELEASED';
 assert.equal(entity.status,'ACCEPTED');
 assert.throws(()=>entity.assertPaymentVerified(),{code:'PAYMENT_NOT_VERIFIED'});
 entity.assertTransition(1,'ACCEPTED',ID);
 assert.throws(()=>entity.assertTransition(2,'ACCEPTED'),{code:'VERSION_CONFLICT'});
 assert.throws(()=>entity.assertTransition(1,'ACCEPTED','abcdefabcdefabcdefabcdef'),{code:'FORBIDDEN'});
});
test('DiagnosticDuration: tách thời gian chiếm phòng và thời gian ra kết quả',()=>{
 const v=DiagnosticDuration.create({preparationMinutes:5,procedureMinutes:15,turnaroundMinutes:30});
 assert.equal(v.roomOccupancyMinutes,20);assert.equal(v.expectedResultMinutes,50);
 assert.throws(()=>DiagnosticDuration.create({preparationMinutes:0,procedureMinutes:0,turnaroundMinutes:1}));
});
test('DiagnosticConfiguration: chỉ chọn phòng đã cấu hình',()=>{
 const c=DiagnosticConfiguration.restore({id:ID,serviceId:ID,serviceCode:'CBC',name:'CBC',serviceType:'LAB',
 roomIds:[ID],preparationMinutes:5,procedureMinutes:15,turnaroundMinutes:30,
 roomCapacity:2,requiresPayment:false,status:'ACTIVE',version:1});
 c.assertCanUseRoom(ID);
 assert.throws(()=>c.assertCanUseRoom('abcdefabcdefabcdefabcdef'),{code:'ROOM_NOT_CONFIGURED'});
});
test('DiagnosticResult: chỉ cho đính chính bản đã công bố',()=>{
 const r=DiagnosticResult.restore({id:ID,taskId:ID,status:'DRAFT',version:0,criticalFlag:false,doctorAcknowledgedAt:null});
 r.assertEditable();assert.throws(()=>r.assertAmendable(0),{code:'VERSION_CONFLICT'});
 const released=DiagnosticResult.restore({id:ID,taskId:ID,status:'RELEASED',version:2,criticalFlag:false,doctorAcknowledgedAt:null});
 released.assertAmendable(2);assert.throws(()=>released.assertAcknowledgeable(1),{code:'VERSION_CONFLICT'});
});
test('DiagnosticOrder: không cho hạng mục chỉ định trùng',()=>{
 const item={itemId:'i',serviceId:ID,serviceCode:'CBC',serviceType:'LAB' as const};
 assert.throws(()=>DiagnosticOrder.restore({id:ID,facilityId:ID,visitId:ID,patientId:ID,doctorId:ID,status:'SUBMITTED',items:[item,item]}),{code:'ORDER_INCONSISTENT'});
});
test('DiagnosticRoomShift: khoảng ca trực không chồng biên',()=>{
 const shift=DiagnosticRoomShift.create({roomId:ID,staffId:ID,role:'TECHNICIAN',startAt:new Date('2026-11-17T00:00:00.000Z'),endAt:new Date('2026-11-17T01:00:00.000Z')});
 assert.equal(shift.covers(new Date('2026-11-17T00:59:59.000Z')),true);
 assert.equal(shift.covers(new Date('2026-11-17T01:00:00.000Z')),false);
});
test('DiagnosticResultContent không nhận empty conclusion',()=>{
 assert.throws(()=>DiagnosticResultContent.parse({conclusion:'',notes:'',items:[]}));
});
