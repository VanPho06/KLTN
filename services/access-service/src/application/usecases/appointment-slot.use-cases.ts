import type { CatalogAuthorizationPort } from '../ports/catalog-authorization.port.js';
import type { CatalogReadRepository } from '../ports/catalog-read.repository.js';
import type { DoctorScheduleRepository, PractitionerDirectory, PractitionerView } from '../ports/doctor-schedule.repository.js';
import type { AppointmentSlotRepository, SlotStatusCommand } from '../ports/appointment-slot.repository.js';
import type { S2CatalogPermission } from '../../domain/catalog/catalog-permisstion.js';
import { CatalogError } from '../errors/catalog.error.js';
import { mutationId } from '../validation/catalog-mutation.js';
import { strictObject } from '../validation/doctor-schedule-input.js';
import { parseSlotPreview, parseSlotGeneration, parseSlotQuery, parseSlotStatus } from '../validation/appointment-slot-input.js';
import { planAppointmentSlots } from '../../domain/scheduling/appointment-slot.js';
export class AppointmentSlotUseCases {
  constructor(private readonly authorization: CatalogAuthorizationPort,
    private readonly facilities: Pick<CatalogReadRepository,'findFacility'>,
    private readonly practitioners: PractitionerDirectory,
    private readonly schedules: Pick<DoctorScheduleRepository,'findById'>,
    private readonly repository: AppointmentSlotRepository) {}
  private async scope(token: string, permission: S2CatalogPermission) {
    const a=await this.authorization.authorize(token,permission);
    const actor={accountId:mutationId(a.accountId),staffId:mutationId(a.staffId),facilityId:mutationId(a.facilityId)};
    const facility=await this.facilities.findFacility(actor.facilityId);
    if (!facility || facility.status!=='ACTIVE' || typeof facility.timezone!=='string' || !facility.timezone) throw new CatalogError('FACILITY_NOT_AVAILABLE','Cơ sở chưa hoạt động');
    return {actor,timeZone:facility.timezone};
  }
  private async schedule(facilityId: string, id: string) {
    const s=await this.schedules.findById(facilityId,id);
    if (!s) throw new CatalogError('SCHEDULE_NOT_FOUND','Không tìm thấy lịch trong cơ sở');
    return s;
  }
  async preview(token: string, id: unknown, query: unknown) {
    const {actor}=await this.scope(token,'apt.slot.read'),r=parseSlotPreview(query);
    const s=await this.schedule(actor.facilityId,mutationId(id));
    if (s.status!=='PUBLISHED') throw new CatalogError('INVALID_SCHEDULE_STATE','Chỉ xem phương án sinh slot từ lịch PUBLISHED');
    const cutoff=new Date(),plan=planAppointmentSlots(s,s.timeZone,r,cutoff);
    const availability=await this.repository.previewAvailability(actor.facilityId,s.id,s.version,plan.slots);
    if(availability.length!==plan.slots.length)throw new CatalogError('SLOT_DATA_INCONSISTENT','Kết quả đối chiếu slot không đầy đủ');
    const slots=plan.slots.map((p,i)=>({...p,...availability[i]!}));
    return {scheduleId:s.id,scheduleVersion:s.version,timeZone:s.timeZone,...r,previewOnly:true as const,cutoffAt:cutoff.toISOString(),...plan,slots,
      newCount:slots.filter(p=>p.state==='NEW').length,
      existingCount:slots.filter(p=>p.state==='EXISTING').length,
      conflictCount:slots.filter(p=>p.state==='CONFLICT').length,
      newCapacity:slots.reduce((sum,p)=>sum+(p.state==='NEW'?p.capacity:0),0)};
  }
  async generate(token: string, id: unknown, body: unknown, key: unknown, correlationId: string) {
    const {actor}=await this.scope(token,'apt.slot.generate');
    const command={scheduleId:mutationId(id),...parseSlotGeneration(body,key)};
    // Replay chỉ đọc kết quả đã commit; vẫn xác thực người gọi và quyền hiện tại.
    const previous=await this.repository.replay(actor,command);
    if (previous) return previous;
    const s=await this.schedule(actor.facilityId,command.scheduleId);
    const doctor=await this.practitioners.check(token,actor,'apt.slot.generate',s.practitionerId,s.specialtyId);
    return this.repository.generate(actor,command,doctor,correlationId);
  }
  async list(token: string, query: unknown) {
    const {actor,timeZone}=await this.scope(token,'apt.slot.read');
    return {...await this.repository.list(actor.facilityId,parseSlotQuery(query,timeZone)),timeZone};
  }
  async detail(token: string, id: unknown, query: unknown) {
    const {actor,timeZone}=await this.scope(token,'apt.slot.read');strictObject(query,[]);
    const item=await this.repository.findById(actor.facilityId,mutationId(id));
    if (!item) throw new CatalogError('SLOT_NOT_FOUND','Không tìm thấy slot trong cơ sở');
    return {item,timeZone};
  }
  async setStatus(action: SlotStatusCommand['action'], token: string, id: unknown, body: unknown, correlationId: string) {
    const permissions={BLOCK:'apt.slot.block',UNBLOCK:'apt.slot.unblock',CLOSE:'apt.slot.close'} as const;
    const {actor}=await this.scope(token,permissions[action]);
    const command={slotId:mutationId(id),action,...parseSlotStatus(body)};
    let doctor: PractitionerView|null=null;
    if (action==='UNBLOCK') {
      const slot=await this.repository.findById(actor.facilityId,command.slotId);
      if (!slot) throw new CatalogError('SLOT_NOT_FOUND','Không tìm thấy slot trong cơ sở');
      const s=await this.schedule(actor.facilityId,slot.scheduleId);
      doctor=await this.practitioners.check(token,actor,'apt.slot.unblock',s.practitionerId,s.specialtyId);
    }
    return this.repository.setStatus(actor,command,doctor,correlationId);
  }
}
