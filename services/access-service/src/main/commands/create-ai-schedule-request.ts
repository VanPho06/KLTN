
import { createHash } from "node:crypto";
import mongoose from "mongoose";

import { connectAccessDatabase } from
  "../../infrastructure/database/mongoose/connection.js";

import { buildOperationalSnapshot } from
  "../../application/ai-scheduling/build-operational-snapshot.js";

const FACILITY_ID = "7f528d010000000000000001";
const MANAGER_ACCOUNT_ID = "7f528d100000000000000001";

function arg(name: string): string {
  const index = process.argv.indexOf(`--${name}`);
  const value = index < 0 ? undefined : process.argv[index + 1];

  if (!value || value.startsWith("--")) {
    throw new Error(`Thiếu tham số --${name}`);
  }

  return value;
}

async function main() {
  if (!process.env.MONGODB_URI) {
    process.loadEnvFile(".env");
  }

  const uri = process.env.MONGODB_URI;

  if (!uri) throw new Error("Thiếu MONGODB_URI");

  const parsed = new URL(uri);

  if (
    parsed.protocol !== "mongodb:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname)
  ) {
    throw new Error("Chỉ chạy trên MongoDB local");
  }

  const serviceDate = arg("date");
  const patientCode = arg("patient-code");
  const serviceCode = arg("service-code");
  const earliestStartMinute = Number(arg("from"));
  const latestEndMinute = Number(arg("to"));

  const checkDate = new Date(`${serviceDate}T00:00:00Z`);

  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(serviceDate) ||
    Number.isNaN(checkDate.getTime()) ||
    checkDate.toISOString().slice(0, 10) !== serviceDate
  ) {
    throw new Error("serviceDate không hợp lệ");
  }

  if (
    !Number.isInteger(earliestStartMinute) ||
    !Number.isInteger(latestEndMinute) ||
    earliestStartMinute < 0 ||
    latestEndMinute > 1440 ||
    earliestStartMinute >= latestEndMinute
  ) {
    throw new Error("Khoảng thời gian yêu cầu không hợp lệ");
  }

  const apply = process.argv.includes("--apply");

  await connectAccessDatabase(uri);

  const s2 = mongoose.connection.db;
  const s1 = mongoose.connection.getClient()
    .db("shms_identity_patient");

  if (!s2) throw new Error("Không kết nối được S2");

  const facilityId = new mongoose.Types.ObjectId(FACILITY_ID);
  const dayStart = new Date(`${serviceDate}T00:00:00+07:00`);
  const dayEnd = new Date(dayStart.getTime() + 86400000);

  const patient = await s1.collection("patients").findOne({
    facilityId,
    patientCode,
    status: "ACTIVE",
  });

  const service = await s2.collection("service_catalogs").findOne({
    facilityId,
    serviceCode,
    serviceType: "EXAM",
    status: "ACTIVE",
  });

  if (!patient || !service) {
    throw new Error("Bệnh nhân hoặc dịch vụ không hợp lệ");
  }

  // Không tạo yêu cầu trùng với lịch đã xác nhận
  // của cùng bệnh nhân cho cùng dịch vụ trong ngày.
  const existingBooking = await s2.collection("appointments").findOne({
    facilityId,
    patientId: patient._id,
    serviceId: service._id,
    status: {
      $in: ["CONFIRMED", "CHECKED_IN", "COMPLETED", "NO_SHOW"],
    },
    startAt: { $gte: dayStart, $lt: dayEnd },
  });

  if (existingBooking) {
    throw new Error(
      "Bệnh nhân đã có Appointment cho dịch vụ này trong ngày"
    );
  }

  const session = await mongoose.startSession();

  let snapshot;

  try {
    snapshot = await session.withTransaction(
      () => buildOperationalSnapshot({
        s1,
        s2,
        session,
        facilityId: FACILITY_ID,
        serviceDate,
      }),
      { readConcern: { level: "snapshot" } }
    );
  } finally {
    await session.endSession();
  }

  if (!snapshot) throw new Error("Không tạo được snapshot");

  const existingPatientBookings = await s2
    .collection("appointments")
    .find({
      facilityId,
      patientId: patient._id,
      status: {
        $in: ["CONFIRMED", "CHECKED_IN", "COMPLETED", "NO_SHOW"],
      },
      startAt: { $lt: dayEnd },
      endAt: { $gt: dayStart },
    })
    .toArray();

  const candidates = snapshot.availableSlots.filter(slot => {
    if (!slot.compatibleServiceIds.includes(String(service._id))) {
      return false;
    }

    if (
      slot.startMinute < earliestStartMinute ||
      slot.endMinute > latestEndMinute
    ) {
      return false;
    }

    const from = new Date(slot.startAt).getTime();
    const to = new Date(slot.endAt).getTime();

    return existingPatientBookings.every(booking =>
      booking.endAt.getTime() <= from ||
      booking.startAt.getTime() >= to
    );
  });

  if (!candidates.length) {
    throw new Error(
      "Không có slot phù hợp với bệnh nhân, dịch vụ và khung giờ"
    );
  }

  const requestKey = createHash("sha256")
    .update(`${FACILITY_ID}:${patient._id}:${service._id}:${serviceDate}`)
    .digest("hex");

  const request = {
    facilityId,
    requestKey,
    requestCode: `AI-REQ-${requestKey.slice(0, 12).toUpperCase()}`,
    patientId: patient._id,
    serviceId: service._id,
    serviceDate,
    timeZone: "Asia/Ho_Chi_Minh",
    earliestStartMinute,
    latestEndMinute,
    status: "PENDING",
    source: "LOCAL_DEMO_BOOTSTRAP",
    createdBy: new mongoose.Types.ObjectId(MANAGER_ACCOUNT_ID),
    version: 0,
  };

  const collection = s2.collection("ai_schedule_requests");

  const existing = await collection.findOne({
    facilityId,
    requestKey,
  });

  if (existing) {
    const same =
      String(existing.patientId) === String(request.patientId) &&
      String(existing.serviceId) === String(request.serviceId) &&
      existing.serviceDate === request.serviceDate &&
      existing.earliestStartMinute === earliestStartMinute &&
      existing.latestEndMinute === latestEndMinute;

    if (!same) {
      throw new Error(
        "RequestKey đã tồn tại nhưng nội dung khác"
      );
    }

    console.log("Yêu cầu đã tồn tại:", String(existing._id));
    return;
  }

  console.log(JSON.stringify({
    mode: apply ? "APPLY_REQUESTED" : "DRY_RUN",
    patientCode,
    serviceCode,
    serviceDate,
    earliestStartMinute,
    latestEndMinute,
    candidateSlots: candidates.length,
  }, null, 2));

  if (!apply) {
    console.log("DRY-RUN: Chưa tạo yêu cầu.");
    return;
  }

  if (
    process.env.SHMS_AI_DEMAND_CONFIRM !==
    "CREATE-LOCAL-PENDING-DEMAND"
  ) {
    throw new Error("Thiếu xác nhận tạo yêu cầu");
  }

  await collection.createIndex(
    { facilityId: 1, requestKey: 1 },
    {
      unique: true,
      name: "uq_ai_schedule_requests_facility_key",
    }
  );

  const now = new Date();

  await collection.updateOne(
    { facilityId, requestKey },
    {
      $setOnInsert: {
        ...request,
        createdAt: now,
        updatedAt: now,
      },
    },
    { upsert: true }
  );

  const saved = await collection.findOne({
    facilityId,
    requestKey,
  });

  console.log("AI_REQUEST_CREATED_OR_EXISTS");
  console.log(JSON.stringify({
    requestId: String(saved?._id),
    status: saved?.status,
  }, null, 2));
}

main()
  .catch(error => {
    console.error("AI_REQUEST_FAILED:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
