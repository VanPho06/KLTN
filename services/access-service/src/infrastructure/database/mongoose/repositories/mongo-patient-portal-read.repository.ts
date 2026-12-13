import { Types, type Connection, type mongo } from "mongoose";
import type {
  PatientPortalReadRepository,
  PatientDirectory,
  PatientContext,
  PortalPage,
  PublicKind,
} from "../../../../application/ports/patient-portal.port.js";
import type { AppointmentRepository } from "../../../../application/ports/appointment.repository.js";
import { CatalogError } from "../../../../application/errors/catalog.error.js";
import { parseAppointmentQuery } from "../../../../application/validation/appointment-input.js";
const oid = (v: string) => new Types.ObjectId(v);
const escaped = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export class MongoPatientPortalReadRepository
  implements PatientPortalReadRepository
{
  constructor(
    private readonly connection: Connection,
    private readonly directory: PatientDirectory,
    private readonly appointments: Pick<AppointmentRepository, "findById">,
  ) {}
  private db() {
    const db = this.connection.db;
    if (!db || db.databaseName !== "shms_access")
      throw new CatalogError(
        "CATALOG_STORAGE_NOT_READY",
        "Storage S2 chưa sẵn sàng",
      );
    return db;
  }
  private async facility(id: string, publicOnly = true) {
    // [DYNAMIC_DIRECTORY] Cơ sở tra cứu trực tiếp từ S2; ACTIVE mới hiển thị.
    const f = await this.db()
      .collection("facilities")
      .findOne(
        { _id: oid(id), ...(publicOnly ? { status: "ACTIVE" } : {}) },
        { maxTimeMS: 2000 },
      );
    if (!f || typeof f.timezone !== "string")
      throw new CatalogError("CATALOG_NOT_FOUND", "Không tìm thấy cơ sở");
    return f;
  }
  async facilityZone(id: string) {
    return (await this.facility(id, false)).timezone as string;
  }
  async ownedAppointment(c: PatientContext, id: string) {
    const x = await this.appointments.findById(c.facilityId, id);
    return x?.patientId === c.patientId ? x : null;
  }
  async hasVisit(facilityId: string, appointmentId: string) {
    return !!(await this.db()
      .collection("visits")
      .findOne(
        { facilityId: oid(facilityId), appointmentId: oid(appointmentId) },
        { projection: { _id: 1 }, maxTimeMS: 2000 },
      ));
  }
  async assertTarget(facilityId: string, slotId: string) {
    const facility = await this.facility(facilityId);
    const s = await this.db()
      .collection("appointment_slots")
      .findOne(
        { _id: oid(slotId), facilityId: oid(facilityId) },
        { maxTimeMS: 2000 },
      );
    if (
      !s ||
      !(s.practitionerId instanceof Types.ObjectId) ||
      !(s.specialtyId instanceof Types.ObjectId) ||
      !(s.scheduleId instanceof Types.ObjectId) ||
      s.status !== "OPEN"
    )
      throw new CatalogError(
        "SLOT_NOT_FOUND",
        "Slot không khả dụng tại cơ sở của hồ sơ",
      );
    // [DYNAMIC_DIRECTORY] Chỉ nhận slot thuộc lịch bác sĩ PUBLISHED còn đúng version.
    const publishedSchedule = await this.db()
      .collection("doctor_schedules")
      .findOne(
        {
          _id: s.scheduleId,
          facilityId: oid(facilityId),
          practitionerId: s.practitionerId,
          specialtyId: s.specialtyId,
          roomId: s.roomId,
          timeZone: facility.timezone,
          version: s.scheduleVersion,
          status: "PUBLISHED",
        },
        { projection: { _id: 1 }, maxTimeMS: 2000 },
      );
    if (!publishedSchedule)
      throw new CatalogError("SLOT_NOT_FOUND", "Slot chưa được phát hành trên lịch bác sĩ");
    return {
      practitionerId: s.practitionerId.toHexString(),
      specialtyId: s.specialtyId.toHexString(),
    };
  }
  private parents(): mongo.Document[] {
    return [
      {
        $lookup: {
          from: "specialties",
          localField: "specialtyId",
          foreignField: "_id",
          as: "specialty",
        },
      },
      { $unwind: "$specialty" },
      {
        $lookup: {
          from: "departments",
          localField: "specialty.departmentId",
          foreignField: "_id",
          as: "department",
        },
      },
      { $unwind: "$department" },
      {
        $match: {
          "specialty.status": "ACTIVE",
          "department.status": "ACTIVE",
          $expr: {
            $and: [
              { $eq: ["$facilityId", "$specialty.facilityId"] },
              { $eq: ["$facilityId", "$department.facilityId"] },
            ],
          },
        },
      },
    ];
  }
  private async services(q: PortalPage, all = false) {
    const filter: mongo.Document = {
      facilityId: oid(q.facilityId!),
      status: "ACTIVE",
      serviceType: { $in: ["EXAM", "TELECONSULT"] },
    };
    if (q.specialtyId) filter.specialtyId = oid(q.specialtyId);
    if (q.serviceId) filter._id = oid(q.serviceId);
    if (q.q) filter.name = { $regex: escaped(q.q), $options: "i" };
    const pipe: mongo.Document[] = [
      { $match: filter },
      ...this.parents(),
      {
        $match: {
          $expr: { $eq: ["$departmentId", "$specialty.departmentId"] },
        },
      },
      { $sort: { name: 1, _id: 1 } },
    ];
    if (!all)
      pipe.push({ $skip: (q.page - 1) * q.limit }, { $limit: q.limit + 1 });
    else pipe.push({ $limit: 2 });
    return this.db()
      .collection("service_catalogs")
      .aggregate(pipe, { maxTimeMS: 2000 })
      .toArray();
  }
  async publicList(kind: PublicKind, q: PortalPage) {
    const page = (items: unknown[]) => ({
      items: items.slice(0, q.limit),
      page: q.page,
      limit: q.limit,
      hasMore: items.length > q.limit,
    });
    if (kind === "facilities") {
      const filter: mongo.Document = {
        // [DYNAMIC_DIRECTORY] Không lấy facilityId từ .env, chỉ lấy cơ sở ACTIVE.
        status: "ACTIVE",
        ...(q.facilityId?{_id:oid(q.facilityId)}:{}),
      };
      if (q.q)
        filter.$or = [
          "name",
          "address.line",
          "address.ward",
          "address.district",
          "address.province",
        ].map((k) => ({ [k]: { $regex: escaped(q.q!), $options: "i" } }));
      const rows = await this.db()
        .collection("facilities")
        .find(filter, {
          projection: { name: 1, address: 1, phone: 1, timezone: 1 },
          maxTimeMS: 2000,
        })
        .sort({ name: 1, _id: 1 })
        .skip((q.page - 1) * q.limit)
        .limit(q.limit + 1)
        .toArray();
      return page(
        rows.map((r) => ({
          id: r._id.toHexString(),
          name: r.name,
          address: r.address ?? null,
          phone: r.phone ?? null,
          timeZone: r.timezone,
        })),
      );
    }
    const facility = await this.facility(q.facilityId!);
    if (kind === "specialties") {
      const match: mongo.Document = {
        facilityId: facility._id,
        status: "ACTIVE",
      };
      if (q.q) match.name = { $regex: escaped(q.q), $options: "i" };
      const rows = await this.db()
        .collection("specialties")
        .aggregate(
          [
            { $match: match },
            {
              $lookup: {
                from: "departments",
                localField: "departmentId",
                foreignField: "_id",
                as: "d",
              },
            },
            { $unwind: "$d" },
            {
              $match: {
                "d.status": "ACTIVE",
                $expr: { $eq: ["$facilityId", "$d.facilityId"] },
              },
            },
            { $sort: { name: 1, _id: 1 } },
            { $skip: (q.page - 1) * q.limit },
            { $limit: q.limit + 1 },
          ],
          { maxTimeMS: 2000 },
        )
        .toArray();
      return page(
        rows.map((r) => ({
          id: r._id.toHexString(),
          name: r.name,
          description: r.description ?? null,
          facilityId: q.facilityId,
        })),
      );
    }
    if (kind === "services")
      return page(
        (await this.services(q)).map((r) => ({
          id: r._id.toHexString(),
          name: r.name,
          serviceType: r.serviceType,
          specialtyId: r.specialtyId.toHexString(),
          durationMinutes: r.durationMinutes,
          facilityId: q.facilityId,
        })),
      );
    let specialtyId = q.specialtyId;
    let service: mongo.Document | undefined;
    if (q.serviceId) {
      service = (
        await this.services(
          {
            facilityId: q.facilityId!,
            serviceId: q.serviceId,
            page: 1,
            limit: 1,
          },
          true,
        )
      )[0];
      if (!service)
        throw new CatalogError("SERVICE_NOT_BOOKABLE", "Dịch vụ chưa công bố");
      if (specialtyId && specialtyId !== service.specialtyId.toHexString())
        return page([]);
      specialtyId = service.specialtyId.toHexString();
    }
    const activeSpecialties = await this.db()
      .collection("specialties")
      .aggregate(
        [
          { $match: { facilityId: facility._id, status: "ACTIVE" } },
          {
            $lookup: {
              from: "departments",
              localField: "departmentId",
              foreignField: "_id",
              as: "d",
            },
          },
          { $unwind: "$d" },
          {
            $match: {
              "d.status": "ACTIVE",
              $expr: { $eq: ["$facilityId", "$d.facilityId"] },
            },
          },
          { $project: { _id: 1 } },
        ],
        { maxTimeMS: 2000 },
      )
      .toArray();
    const activeIds = new Set(
      activeSpecialties.map((s) => s._id.toHexString()),
    );
    // [DYNAMIC_DIRECTORY] Bác sĩ tra cứu động qua endpoint nội bộ S1.
    let doctors = (await this.directory.listDoctors(q.facilityId!))
      .map((d) => ({
        ...d,
        specialtyIds: d.specialtyIds.filter((id) => activeIds.has(id)),
      }))
      .filter((d) => d.specialtyIds.length > 0);
    if (specialtyId)
      doctors = doctors.filter((d) => d.specialtyIds.includes(specialtyId!));
    if (q.practitionerId)
      doctors = doctors.filter((d) => d.practitionerId === q.practitionerId);
    if (kind === "doctors") {
      if (q.q)
        doctors = doctors.filter((d) =>
          d.fullName
            .toLocaleLowerCase("vi")
            .includes(q.q!.toLocaleLowerCase("vi")),
        );
      doctors.sort(
        (a, b) =>
          a.fullName.localeCompare(b.fullName, "vi") ||
          a.practitionerId.localeCompare(b.practitionerId),
      );
      return page(
        doctors
          .slice((q.page - 1) * q.limit, q.page * q.limit + 1)
          .map((d) => ({
            id: d.practitionerId,
            fullName: d.fullName,
            specialtyIds: d.specialtyIds,
            facilityId: q.facilityId,
          })),
      );
    }
    if (!service) throw new CatalogError("INVALID_QUERY", "Cần serviceId");
    const range = parseAppointmentQuery(
      { fromDate: q.fromDate, toDate: q.toDate },
      facility.timezone,
    );
    if (Date.parse(q.toDate!) - Date.parse(q.fromDate!) > 30 * 86400000)
      throw new CatalogError("INVALID_QUERY", "Chỉ tìm slot tối đa 31 ngày");
    const now = new Date();
    const rows = await this.db()
      .collection("appointment_slots")
      .aggregate(
        [
          {
            $match: {
              facilityId: facility._id,
              status: "OPEN",
              specialtyId: service.specialtyId,
              practitionerId: {
                $in: doctors.map((d) => oid(d.practitionerId)),
              },
              mode: service.serviceType === "EXAM" ? "IN_PERSON" : "ONLINE",
              startAt: { $gte: range.fromAt, $lt: range.toAt, $gt: now },
              $expr: {
                $and: [
                  { $lt: ["$reservedCount", "$capacity"] },
                  {
                    $gte: [
                      { $subtract: ["$endAt", "$startAt"] },
                      service.durationMinutes * 60000,
                    ],
                  },
                ],
              },
            },
          },
          {
            $lookup: {
              from: "doctor_schedules",
              localField: "scheduleId",
              foreignField: "_id",
              as: "schedule",
            },
          },
          { $unwind: "$schedule" },
          {
            $match: {
              "schedule.status": "PUBLISHED",
              $expr: {
                $and: [
                  { $eq: ["$schedule.facilityId", "$facilityId"] },
                  { $eq: ["$schedule.version", "$scheduleVersion"] },
                  { $eq: ["$schedule.practitionerId", "$practitionerId"] },
                  { $eq: ["$schedule.specialtyId", "$specialtyId"] },
                  { $eq: ["$schedule.roomId", "$roomId"] },
                  { $eq: ["$schedule.timeZone", facility.timezone] },
                ],
              },
            },
          },
          {
            $lookup: {
              from: "rooms",
              localField: "roomId",
              foreignField: "_id",
              as: "rooms",
            },
          },
          {
            $match:
              service.serviceType === "EXAM"
                ? {
                    rooms: {
                      $elemMatch: {
                        status: "ACTIVE",
                        roomType: "CONSULTATION",
                        facilityId: facility._id,
                        $or: [
                          { departmentId: null },
                          { departmentId: service.departmentId },
                        ],
                      },
                    },
                  }
                : { roomId: null },
          },
          { $sort: { startAt: 1, _id: 1 } },
          { $skip: (q.page - 1) * q.limit },
          { $limit: q.limit + 1 },
        ],
        { maxTimeMS: 3000 },
      )
      .toArray();
    return {
      ...page(
        rows.map((s) => ({
          id: s._id.toHexString(),
          practitionerId: s.practitionerId.toHexString(),
          serviceId: q.serviceId,
          facilityId: q.facilityId,
          startAt: s.startAt.toISOString(),
          endAt: s.endAt.toISOString(),
          mode: s.mode,
          remainingCapacity: s.capacity - s.reservedCount,
          timeZone: facility.timezone,
        })),
      ),
      checkedAt: now.toISOString(),
      timeZone: facility.timezone,
    };
  }
}
