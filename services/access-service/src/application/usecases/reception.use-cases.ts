import type { CatalogAuthorizationPort } from '../ports/catalog-authorization.port.js';
import type { CatalogReadRepository } from '../ports/catalog-read.repository.js';
import type { BookingPatientDirectory, AppointmentRepository } from '../ports/appointment.repository.js';
import type { PractitionerDirectory } from '../ports/doctor-schedule.repository.js';
import type { ReceptionRepository } from '../ports/reception.repository.js';
import { CatalogError } from '../errors/catalog.error.js';
import { assertAssignedDoctor, scopeDoctorFilter } from './front-desk-scope.js';
import { mutationId } from '../validation/catalog-mutation.js';
import { strictObject } from '../validation/doctor-schedule-input.js';
import { parseCheckIn, parseVisitQuery } from '../validation/reception-input.js';
import { assessVisitCompletion } from './visit-completion-evidence.use-case.js';
import {parseClosureCommand} from '../../domain/reception/visit-closure.policy.js';
import {parseCancellationCommand} from '../../domain/reception/visit-cancellation.policy.js';
export class ReceptionUseCases {
  constructor(
    private readonly authorization: CatalogAuthorizationPort,
    private readonly facilities: Pick<CatalogReadRepository,'findFacility'>,
    private readonly appointments: Pick<AppointmentRepository,'findById'>,
    private readonly patients: BookingPatientDirectory,
    private readonly doctors: PractitionerDirectory,
    private readonly visits: ReceptionRepository,
  ) {}
  private async context(token: string, permission:'apt.appointment.check-in'|'vis.visit.read'|'vis.visit.close'|'vis.visit.cancel') {
    const a=await this.authorization.authorize(token,permission);
    const actor={accountId:mutationId(a.accountId),staffId:mutationId(a.staffId),facilityId:mutationId(a.facilityId),...(a.jobType?{jobType:a.jobType}:{})};
    const facility=await this.facilities.findFacility(actor.facilityId);
    if(!facility || facility.status!=='ACTIVE' || !facility.timezone) throw new CatalogError('FACILITY_NOT_AVAILABLE','Cơ sở chưa hoạt động');
    return {actor,facility};
  }
  async checkIn(token:string,id:unknown,body:unknown,key:unknown,correlationId:string) {
    const {actor}=await this.context(token,'apt.appointment.check-in');
    const command=parseCheckIn(id,body,key);
    // Replay vẫn yêu cầu quyền hiện tại, nhưng không kiểm tra lại trạng thái/directory đã đổi sau commit.
    const replay=await this.visits.replay(actor,command); if(replay) { assertAssignedDoctor(actor,replay.summary.assignment.doctorId); return replay; }
    const appointment=await this.appointments.findById(actor.facilityId,command.appointmentId);
    if(!appointment) throw new CatalogError('APPOINTMENT_NOT_FOUND','Không tìm thấy lịch hẹn trong cơ sở');
    assertAssignedDoctor(actor,appointment.practitionerId);
    if(appointment.status==='CHECKED_IN') {
      const existing=await this.visits.findByAppointment(actor.facilityId,command.appointmentId);
      if(!existing || existing.patientId!==appointment.patientId) throw new CatalogError('VISIT_DATA_INCONSISTENT','Lịch đã check-in nhưng liên kết lượt khám không hợp lệ');
      throw new CatalogError('APPOINTMENT_ALREADY_CHECKED_IN','Lịch đã tiếp nhận. Dùng GET lượt khám theo appointmentId; không tạo lượt mới');
    }
    if(appointment.version!==command.expectedVersion) throw new CatalogError('VERSION_CONFLICT','Lịch hẹn đã thay đổi; tải lại trước khi tiếp nhận');
    if(appointment.status!=='CONFIRMED') throw new CatalogError('INVALID_APPOINTMENT_STATE','Chỉ tiếp nhận lịch CONFIRMED');
    if(appointment.mode!=='IN_PERSON') throw new CatalogError('CHECKIN_MODE_UNSUPPORTED','S2.9 chỉ tiếp nhận khám trực tiếp');
    const patient=await this.patients.check(token,actor,appointment.patientId,'apt.appointment.check-in');
    const doctor=await this.doctors.check(token,actor,'apt.appointment.check-in',appointment.practitionerId,appointment.specialtyId);
    return this.visits.checkIn(actor,command,patient,doctor,correlationId);
  }
  async completionReadiness(token:string,id:unknown,query:unknown){
    const {actor}=await this.context(token,'vis.visit.read');strictObject(query,[]);
    if(!this.visits.completionReadiness)throw new CatalogError('CATALOG_STORAGE_NOT_READY','Chưa hỗ trợ kiểm tra hoàn tất');
    return this.visits.completionReadiness(actor,mutationId(id));
  }
  async completionEvidence(token:string,id:unknown,query:unknown){
    const {actor}=await this.context(token,'vis.visit.read');strictObject(query,[]);
    // This aggregate reveals only operational status; no prices or clinical content. Limit it to front desk/management.
    if(!['RECEPTIONIST','MANAGER'].includes(actor.jobType??''))throw new CatalogError('FORBIDDEN','Chỉ lễ tân hoặc quản lý được đối chiếu hoàn tất liên phân hệ');
    const visitId=mutationId(id),read=this.visits.completionReadiness?.bind(this.visits);
    if(!read)throw new CatalogError('CATALOG_STORAGE_NOT_READY','Chưa hỗ trợ đối chiếu hoàn tất');
    return assessVisitCompletion(()=>read(actor,visitId,true),actor.facilityId,visitId,actor.accountId);
  }
  async closeVisit(token:string,id:unknown,raw:unknown,correlationId:string){
    const {actor}=await this.context(token,'vis.visit.close');
    if(!['RECEPTIONIST','MANAGER'].includes(actor.jobType??''))throw new CatalogError('FORBIDDEN','Chỉ lễ tân hoặc quản lý được đóng lượt khám');
    const visitId=mutationId(id);let command:ReturnType<typeof parseClosureCommand>;try{command=parseClosureCommand(raw);}catch{throw new CatalogError('INVALID_INPUT','Yêu cầu cần operationId 32 hex và expectedVersion hợp lệ');}
    if(!this.visits.closeVisit)throw new CatalogError('CATALOG_STORAGE_NOT_READY','Chưa hỗ trợ đóng lượt khám');
    return this.visits.closeVisit(actor,visitId,command,correlationId);
  }
  async cancelVisit(token:string,id:unknown,raw:unknown,correlationId:string){
    const {actor}=await this.context(token,'vis.visit.cancel');
    if(actor.jobType!=='RECEPTIONIST')throw new CatalogError('FORBIDDEN','Chỉ lễ tân có quyền hủy lượt khám trước khi bắt đầu');
    const visitId=mutationId(id);let command:ReturnType<typeof parseCancellationCommand>;try{command=parseCancellationCommand(raw);}catch{throw new CatalogError('INVALID_INPUT','Cần operationId 32 hex, expectedVersion và lý do hủy 3–500 ký tự');}
    if(!this.visits.cancelVisit)throw new CatalogError('CATALOG_STORAGE_NOT_READY','Chưa hỗ trợ hủy lượt khám');
    return this.visits.cancelVisit(actor,visitId,command,correlationId);
  }
  async displayReferences(token:string,raw:unknown){
    const {actor}=await this.context(token,'vis.visit.read');const b=strictObject(raw,['ids']);
    if(!Array.isArray(b.ids)||b.ids.length<1||b.ids.length>100)throw new CatalogError('INVALID_INPUT','Danh sách lượt khám không hợp lệ');
    const ids=b.ids.map(mutationId);if(new Set(ids).size!==ids.length)throw new CatalogError('INVALID_INPUT','ID trùng');
    if(!this.visits.displayReferences)throw new CatalogError('CATALOG_STORAGE_NOT_READY','Chưa hỗ trợ tra cứu');
    const rows=await this.visits.displayReferences(actor,ids);
    return {visits:rows.map(v=>{assertAssignedDoctor(actor,v.assignment.doctorId);return {id:v.id,patientId:v.patientId,visitCode:v.visitCode,patientSnapshot:v.patientSnapshot};})};
  }
  async detail(token:string,id:unknown,query:unknown) {
    const {actor}=await this.context(token,'vis.visit.read');strictObject(query,[]);
    const item=await this.visits.findById(actor.facilityId,mutationId(id));
    if(!item) throw new CatalogError('VISIT_NOT_FOUND','Không tìm thấy lượt khám trong cơ sở');
    assertAssignedDoctor(actor,item.assignment.doctorId);
    return item;
  }
  async byAppointment(token:string,id:unknown,query:unknown) {
    const {actor}=await this.context(token,'vis.visit.read');strictObject(query,[]);
    const item=await this.visits.findByAppointment(actor.facilityId,mutationId(id));
    if(!item) throw new CatalogError('VISIT_NOT_FOUND','Lịch chưa có lượt khám trong cơ sở');
    assertAssignedDoctor(actor,item.assignment.doctorId);
    return item;
  }
  async list(token:string,query:unknown) {
    const {actor,facility}=await this.context(token,'vis.visit.read');
    const q=parseVisitQuery(query,facility.timezone);
    const doctorId=scopeDoctorFilter(actor,q.doctorId); if(doctorId)q.doctorId=doctorId;
    return {...await this.visits.list(actor.facilityId,q),timeZone:facility.timezone};
  }
}
