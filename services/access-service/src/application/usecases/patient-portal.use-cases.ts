import type {PatientPriceDirectory} from "../ports/patient-price-directory.port.js";
import type {
  PatientDirectory,
  PatientPortalReadRepository,
  PatientContext,
  PublicKind,
} from "../ports/patient-portal.port.js";
import type {
  AppointmentRepository,
  AppointmentView,
} from "../ports/appointment.repository.js";
import type { AppointmentRescheduleRepository } from "../ports/appointment-reschedule.repository.js";
import type { PatientBookingActor } from "../ports/booking-actor.js";
import { portalQuery } from "../validation/patient-portal-input.js";
import { strictObject } from "../validation/doctor-schedule-input.js";
import { mutationId } from "../validation/catalog-mutation.js";
import {
  parseAppointmentCreate,
  parseAppointmentCancel,
  parseAppointmentQuery,
} from "../validation/appointment-input.js";
import { parseRescheduleAppointment } from "../validation/appointment-reschedule-input.js";
import { CatalogError } from "../errors/catalog.error.js";
export class PatientPortalUseCases {
  constructor(
    private readonly directory: PatientDirectory,
    private readonly reads: PatientPortalReadRepository,
    private readonly appointments: AppointmentRepository &
      AppointmentRescheduleRepository,
    private readonly prices?:PatientPriceDirectory,
  ) {}
  publicList(kind: PublicKind, q: unknown) {
    return this.reads.publicList(kind, portalQuery(kind, q));
  }
  async price(raw:unknown){
    const b=strictObject(raw,["facilityId","serviceId"]),facilityId=mutationId(b.facilityId),serviceId=mutationId(b.serviceId);
    const catalog=await this.reads.publicList("services",{facilityId,serviceId,page:1,limit:1}) as {items?:{id:string;serviceType:string}[]};
    if(!Array.isArray(catalog.items)||catalog.items.length!==1||catalog.items[0]?.id!==serviceId||catalog.items[0]?.serviceType!=="EXAM")throw new CatalogError("SERVICE_NOT_BOOKABLE","Dịch vụ khám chưa công bố");
    if(!this.prices)throw new CatalogError("CATALOG_STORAGE_NOT_READY","Dịch vụ giá chưa sẵn sàng");
    return this.prices.quote(facilityId,serviceId);
  }
  private view(a: AppointmentView) {
    const { rescheduledBy, patientSnapshot, serviceSnapshot, ...rest } = a;
    return {
      ...rest,
      patientSnapshot: {
        patientCode: patientSnapshot.patientCode,
        fullName: patientSnapshot.fullName,
      },
      serviceSnapshot: {
        serviceCode: serviceSnapshot.serviceCode,
        name: serviceSnapshot.name,
        durationMinutes: serviceSnapshot.durationMinutes,
      },
    };
  }
  private actor(c: PatientContext): PatientBookingActor {
    return {
      accountId: c.accountId,
      facilityId: c.facilityId,
      patientId: c.patientId,
      staffId: null,
    };
  }
  private async owned(c: PatientContext, id: string) {
    const a = await this.reads.ownedAppointment(c, id);
    if (!a)
      throw new CatalogError(
        "APPOINTMENT_NOT_FOUND",
        "Không tìm thấy lịch hẹn",
      );
    return a;
  }
  private async doctor(c: PatientContext, slotId: string) {
    const target = await this.reads.assertTarget(c.facilityId, slotId);
    const docs = await this.directory.doctors(c.facilityId, [
      target.practitionerId,
    ]);
    const d = docs.find(
      (d) =>
        d.practitionerId === target.practitionerId &&
        d.specialtyIds.includes(target.specialtyId),
    );
    if (!d)
      throw new CatalogError("INVALID_REFERENCE", "Bác sĩ không còn nhận lịch");
    return d;
  }
  async create(
    token: string,
    body: unknown,
    key: unknown,
    correlationId: string,
  ) {
    const b = strictObject(body, ["slotId", "serviceId", "reason"]);
    const c = await this.directory.context(token);
    const command = parseAppointmentCreate(
        { ...b, patientId: c.patientId },
        key,
      ),
      actor = this.actor(c);
    const replay = await this.appointments.replay(actor, command);
    if (replay) return replay;
    const doctor = await this.doctor(c, command.slotId);
    return this.appointments.create(actor, command, c, doctor, correlationId);
  }
  async list(token: string, input: unknown) {
    const b = strictObject(input, [
      "fromDate",
      "toDate",
      "page",
      "limit",
      "status",
      "appointmentCode",
    ]);
    const c = await this.directory.context(token);
    const zone = await this.reads.facilityZone(c.facilityId);
    const q = parseAppointmentQuery({ ...b, patientId: c.patientId }, zone);
    const result = await this.appointments.list(c.facilityId, q);
    return {
      ...result,
      items: result.items.map((a) => this.view(a)),
      timeZone: zone,
    };
  }
  async detail(token: string, id: unknown) {
    const c = await this.directory.context(token);
    const a = await this.owned(c, mutationId(id));
    const can =
      a.status === "CONFIRMED" &&
      !a.checkedInAt &&
      new Date(a.startAt) > new Date() &&
      !(await this.reads.hasVisit(c.facilityId, a.id));
    return {
      ...this.view(a),
      allowedActions: { canCancel: can, canReschedule: can },
    };
  }
  async cancel(
    token: string,
    id: unknown,
    body: unknown,
    correlationId: string,
  ) {
    const c = await this.directory.context(token),
      appointmentId = mutationId(id);
    const command = { appointmentId, ...parseAppointmentCancel(body) };
    await this.owned(c, appointmentId);
    const result = await this.appointments.cancel(
      this.actor(c),
      command,
      correlationId,
    );
    return { ...result, item: this.view(result.item) };
  }
  async reschedule(
    token: string,
    id: unknown,
    body: unknown,
    key: unknown,
    correlationId: string,
  ) {
    const c = await this.directory.context(token),
      command = parseRescheduleAppointment(id, body, key),
      actor = this.actor(c);
    await this.owned(c, command.appointmentId);
    const old = await this.appointments.replayReschedule(actor, command);
    if (old) return old;
    const doctor = await this.doctor(c, command.newSlotId);
    return this.appointments.reschedule(
      actor,
      command,
      c,
      doctor,
      correlationId,
    );
  }
}
