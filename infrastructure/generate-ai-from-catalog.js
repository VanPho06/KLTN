
const access = db.getSiblingDB("shms_access");

// Đổi theo cơ sở STAFF và ngày có slot thực tế
const FACILITY_ID = "7f528d010000000000000001";
const SERVICE_DATE = "2026-11-02";
const PATIENT_COUNT = 3;

const facilityId = ObjectId(FACILITY_ID);

const facility = access.facilities.findOne({
  _id: facilityId,
  status: "ACTIVE"
});

if (!facility) {
  throw new Error("Không tìm thấy cơ sở ACTIVE");
}

if (facility.timezone !== "Asia/Ho_Chi_Minh") {
  throw new Error("Demo này chỉ hỗ trợ múi giờ Việt Nam");
}

const anchorLocal = `${SERVICE_DATE}T00:00:00+07:00`;
const dayStart = new Date(anchorLocal);

if (Number.isNaN(dayStart.getTime())) {
  throw new Error("SERVICE_DATE không hợp lệ");
}

const dayEnd = new Date(
  dayStart.getTime() + 24 * 60 * 60 * 1000
);

// 1. Đọc slot đang mở từ S2
const slots = access.appointment_slots.find({
  facilityId,
  startAt: {
    $gte: dayStart,
    $lt: dayEnd
  },
  status: "OPEN",
  reservedCount: 0,
  mode: "IN_PERSON",
  roomId: { $type: "objectId" }
}).sort({ startAt: 1 }).limit(500).toArray();

// 2. Tìm bác sĩ, phòng và dịch vụ tương thích
const groups = new Map();

for (const slot of slots) {
  const room = access.rooms.findOne({
    _id: slot.roomId,
    facilityId,
    status: "ACTIVE"
  });

  if (!room) continue;

  const duration = Math.round(
    (slot.endAt - slot.startAt) / 60000
  );

  const service = access.service_catalogs.findOne({
    facilityId,
    specialtyId: slot.specialtyId,
    serviceType: "EXAM",
    status: "ACTIVE",
    durationMinutes: { $lte: duration }
  });

  if (!service) continue;

  const key = [
    String(slot.practitionerId),
    String(slot.roomId),
    String(service._id)
  ].join(":");

  if (!groups.has(key)) {
    groups.set(key, {
      doctorId: slot.practitionerId,
      room,
      service,
      slots: []
    });
  }

  groups.get(key).slots.push(slot);
}

// 3. Chọn nhóm đủ slot cho demo
const candidates = [...groups.values()]
  .filter(group => group.slots.length >= PATIENT_COUNT)
  .sort((a, b) => b.slots.length - a.slots.length);

if (candidates.length === 0) {
  throw new Error(
    "Chưa đủ slot OPEN có dịch vụ EXAM và phòng ACTIVE " +
    "phù hợp. Kiểm tra SERVICE_DATE hoặc sinh thêm slot."
  );
}

const selected = candidates[0];

const toMinute = date =>
  Math.round(
    (new Date(date).getTime() - dayStart.getTime()) / 60000
  );

// 4. Lấy các khoảng thời gian khả dụng
const intervals = selected.slots
  .map(slot => ({
    start: toMinute(slot.startAt),
    end: toMinute(slot.endAt)
  }))
  .filter(w =>
    w.start >= 0 &&
    w.end <= 1440 &&
    w.start < w.end
  )
  .sort((a, b) => a.start - b.start);

const windows = [];

for (const current of intervals) {
  const last = windows[windows.length - 1];

  if (last && current.start <= last.end) {
    last.end = Math.max(last.end, current.end);
  } else {
    windows.push({ ...current });
  }
}

if (windows.length === 0) {
  throw new Error("Không có khoảng thời gian phù hợp");
}

// 5. Tạo resource IDs từ MongoDB
const doctorResource =
  "DOCTOR_" + String(selected.doctorId);

const roomResource =
  "ROOM_" + String(selected.room._id);

const scenarioId =
  "CATALOG_DEMO_" + SERVICE_DATE.replace(/-/g, "");

const firstMinute = windows[0].start;

// 6. Tạo kịch bản theo định dạng AI hiện tại
const scenario = {
  scenarioId,
  anchorLocal,
  horizonMinutes: 1440,

  resources: [
    {
      id: doctorResource,
      kind: "DOCTOR",
      windows
    },
    {
      id: roomResource,
      kind: "ROOM",
      windows
    }
  ],

  patients: Array.from(
    { length: PATIENT_COUNT },
    (_, index) => ({
      id: "DEMO_P" + String(index + 1).padStart(2, "0"),

      arriveAtMinute: Math.max(
        0,
        firstMinute - 10 + index * 5
      ),

      steps: [
        {
          id: "exam",
          serviceCode: selected.service.serviceCode,
          durationMinutes: selected.service.durationMinutes,

          allowedResourceIds: [
            doctorResource
          ],

          requiredResourceIds: [
            roomResource
          ]
        }
      ]
    })
  )
};

// 7. Lưu kịch bản nghiên cứu, không ghi vào appointments
const result = access.ai_research_scenarios.updateOne(
  {
    facilityId,
    scenarioId
  },
  {
    $set: {
      kind: "RESEARCH_SIMULATION",
      syntheticOnly: true,
      status: "ACTIVE",

      title:
        "[CATALOG DEMO] " +
        selected.service.name +
        " - " +
        SERVICE_DATE,

      scenario,

      sourceKind: "S2_CATALOG_SLOT_DEMO",

      sourceRefs: {
        serviceId: selected.service._id,
        roomId: selected.room._id,
        practitionerId: selected.doctorId,
        slotIds: selected.slots.map(s => s._id)
      },

      updatedAt: new Date()
    },

    $setOnInsert: {
      createdAt: new Date()
    }
  },
  { upsert: true }
);

print("=== KET QUA DATA ADAPTER ===");

printjson({
  scenarioId,
  service: selected.service.name,
  slotsRead: selected.slots.length,
  patients: PATIENT_COUNT,
  windows,
  upserted: result.upsertedCount,
  matched: result.matchedCount
});
