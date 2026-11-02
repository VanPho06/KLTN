
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import mongoose from "mongoose";

import { connectAccessDatabase } from
  "../../infrastructure/database/mongoose/connection.js";

import { buildOperationalSnapshot } from
  "../../application/ai-scheduling/build-operational-snapshot.js";

const FACILITY_ID = "7f528d010000000000000001";

function arg(name: string): string {
  const index = process.argv.indexOf(`--${name}`);
  const value =
    index < 0 ? undefined : process.argv[index + 1];

  if (!value || value.startsWith("--")) {
    throw new Error(`Thiếu --${name}`);
  }

  return value;
}

async function main() {
  if (!process.env.MONGODB_URI) {
    process.loadEnvFile(".env");
  }

  const uri = process.env.MONGODB_URI;

  if (!uri) {
    throw new Error("Thiếu MONGODB_URI");
  }

  const parsed = new URL(uri);

  if (
    parsed.protocol !== "mongodb:" ||
    !["localhost", "127.0.0.1", "[::1]"]
      .includes(parsed.hostname)
  ) {
    throw new Error("Chỉ chạy trên MongoDB local");
  }

  const serviceDate = arg("date");
  const apply = process.argv.includes("--apply");

  await connectAccessDatabase(uri);

  try {
    const s2 = mongoose.connection.db;
    const s1 = mongoose.connection
      .getClient()
      .db("shms_identity_patient");

    if (!s2) {
      throw new Error("S2 chưa kết nối");
    }

    const loadSnapshot = async () => {
      const session = await mongoose.startSession();

      try {
        return await session.withTransaction(
          () => buildOperationalSnapshot({
            s1,
            s2,
            session,
            facilityId: FACILITY_ID,
            serviceDate,
          }),
          {
            readConcern: { level: "snapshot" },
          }
        );
      } finally {
        await session.endSession();
      }
    };

    const snapshot = await loadSnapshot();

    if (!snapshot || !snapshot.readyForOptimization) {
      throw new Error(
        "Snapshot chưa sẵn sàng tối ưu"
      );
    }

    const requests =
      snapshot.demand.pendingRequests;

    // Chỉ lấy patientId nội bộ để kiểm tra
    // trùng thời gian của cùng bệnh nhân.
    // Python không nhận tên, email, số điện thoại.
    const requestIds = requests.map(
      request =>
        new mongoose.Types.ObjectId(
          request.requestId
        )
    );

    const rawRequests = await s2
      .collection("ai_schedule_requests")
      .find({
        _id: { $in: requestIds },
        status: "PENDING",
      })
      .toArray();

    const rawById = new Map(
      rawRequests.map(request => [
        String(request._id),
        request,
      ])
    );

    if (rawRequests.length !== requests.length) {
      throw new Error(
        "Danh sách yêu cầu đã thay đổi"
      );
    }

    const solverRequests = requests.map(request => {
      const raw = rawById.get(request.requestId);

      if (
        !raw ||
        String(raw.facilityId) !== FACILITY_ID ||
        raw.serviceDate !== serviceDate ||
        raw.version !== request.requestVersion ||
        String(raw.serviceId) !== request.serviceId
      ) {
        throw new Error(
          `Yêu cầu không đồng bộ: ${request.requestId}`
        );
      }

      return {
        requestId: request.requestId,
        patientKey: createHash("sha256")
          .update(
            `${FACILITY_ID}:${String(raw.patientId)}`
          )
          .digest("hex"),
        earliestStartMinute:
          request.earliestStartMinute,
        candidateSlotIds:
          request.candidateSlotIds,
      };
    });

    const root = path.resolve(
      process.cwd(),
      "../.."
    );

    const aiDirectory = path.join(
      root,
      "infrastructure",
      "ai-scheduling-service"
    );

    const python = process.env.SHMS_AI_PYTHON ||
      path.join(
        aiDirectory,
        ".venv",
        "Scripts",
        "python.exe"
      );

    const solverScript = path.join(
      aiDirectory,
      "scripts",
      "30_solve_operational_snapshot.py"
    );

    const payload = {
      requests: solverRequests,
      slots: snapshot.availableSlots.map(slot => ({
        slotId: slot.slotId,
        doctorId: slot.doctorId,
        roomId: slot.roomId,
        startMinute: slot.startMinute,
        endMinute: slot.endMinute,
        remainingCapacity:
          slot.remainingCapacity,
      })),
      maxSeconds: 5,
    };

    const result = spawnSync(
      python,
      [solverScript],
      {
        input: JSON.stringify(payload),
        encoding: "utf8",
        timeout: 15000,
        maxBuffer: 5 * 1024 * 1024,
        windowsHide: true,
      }
    );

    if (result.error || result.status !== 0) {
      throw new Error(
        result.error?.message ||
        result.stderr ||
        "Python CP-SAT thất bại"
      );
    }

    const solution = JSON.parse(
      result.stdout
    ) as {
      status: string;
      objectiveValue?: number;
      assignments: Array<{
        requestId: string;
        slotId: string;
      }>;
    };

    console.log("CP-SAT:", solution);

    if (
      !["OPTIMAL", "FEASIBLE"]
        .includes(solution.status)
    ) {
      console.log(
        "Không có phương án khả thi để lưu."
      );
      return;
    }

    // Kiểm tra độc lập kết quả Python.
    const requestMap = new Map(
      requests.map(request => [
        request.requestId,
        request,
      ])
    );

    const slotMap = new Map(
      snapshot.availableSlots.map(slot => [
        slot.slotId,
        slot,
      ])
    );

    if (
      solution.assignments.length !==
      requests.length
    ) {
      throw new Error(
        "Số lượng phân công không khớp"
      );
    }

    const usedRequests = new Set<string>();
    const usedSlots = new Set<string>();

    const assignments = solution.assignments.map(
      assignment => {
        const request = requestMap.get(
          assignment.requestId
        );

        const slot = slotMap.get(
          assignment.slotId
        );

        if (
          !request ||
          !slot ||
          usedRequests.has(assignment.requestId) ||
          usedSlots.has(assignment.slotId) ||
          !request.candidateSlotIds.includes(
            assignment.slotId
          ) ||
          slot.remainingCapacity !== 1
        ) {
          throw new Error(
            "CP-SAT trả về phân công không hợp lệ"
          );
        }

        usedRequests.add(assignment.requestId);
        usedSlots.add(assignment.slotId);

        return {
          requestId: assignment.requestId,
          requestVersion: request.requestVersion,
          slotId: slot.slotId,
          slotVersion: slot.slotVersion,
          scheduleId: slot.scheduleId,
          scheduleVersion: slot.scheduleVersion,
          doctorId: slot.doctorId,
          roomId: slot.roomId,
          startAt: slot.startAt,
          endAt: slot.endAt,
        };
      }
    );

    // Đối soát lại xung đột chồng thời gian
    // giữa các đề xuất.
    for (let i = 0; i < assignments.length; i++) {
      for (let j = i + 1; j < assignments.length; j++) {
        const a = assignments[i]!;
        const b = assignments[j]!;

        const overlap =
          a.startAt < b.endAt &&
          b.startAt < a.endAt;

        const patientA = rawById.get(
          a.requestId
        )?.patientId;

        const patientB = rawById.get(
          b.requestId
        )?.patientId;

        if (
          overlap &&
          (
            a.doctorId === b.doctorId ||
            a.roomId === b.roomId ||
            String(patientA) === String(patientB)
          )
        ) {
          throw new Error(
            "Đề xuất xung đột bác sĩ/phòng/bệnh nhân"
          );
        }
      }
    }

    // Snapshot được xây dựng lại sau khi
    // tối ưu để phát hiện thay đổi nguồn.
    const latest = await loadSnapshot();

    if (
      !latest ||
      latest.sourceHash !== snapshot.sourceHash
    ) {
      throw new Error(
        "Dữ liệu nguồn đã thay đổi khi tối ưu"
      );
    }

    const proposal = {
      facilityId: new mongoose.Types.ObjectId(
        FACILITY_ID
      ),
      serviceDate,
      sourceHash: snapshot.sourceHash,
      algorithm: "CP_SAT_SLOT_ASSIGNMENT_V1",
      solverStatus: solution.status,
      objectiveValue:
        solution.objectiveValue ?? null,
      status: "DRAFT",
      assignments,
      appliesToAppointments: false,
      productionReady: false,
      createdAt: new Date(),
    };

    console.log(JSON.stringify({
      mode: apply
        ? "APPLY_REQUESTED"
        : "DRY_RUN",
      proposal: {
        ...proposal,
        facilityId: FACILITY_ID,
      },
    }, null, 2));

    if (!apply) {
      console.log(
        "DRY-RUN: Chưa lưu đề xuất."
      );
      return;
    }

    if (
      process.env.SHMS_AI_PROPOSAL_CONFIRM !==
      "SAVE-LOCAL-AI-PROPOSAL"
    ) {
      throw new Error(
        "Thiếu xác nhận lưu đề xuất"
      );
    }

    const collection = s2.collection(
      "ai_schedule_proposals"
    );

    await collection.createIndex(
      {
        facilityId: 1,
        serviceDate: 1,
        sourceHash: 1,
        algorithm: 1,
      },
      {
        unique: true,
        name: "uq_ai_proposal_snapshot_algorithm",
      }
    );

    const key = {
      facilityId: proposal.facilityId,
      serviceDate,
      sourceHash: proposal.sourceHash,
      algorithm: proposal.algorithm,
    };

    const write = await collection.updateOne(
      key,
      {
        $setOnInsert: proposal,
      },
      { upsert: true }
    );

    console.log("AI_PROPOSAL_SAVED", {
      new: Boolean(write.upsertedId),
      existing: write.matchedCount,
    });

    // Chưa phê duyệt và chưa sửa Appointment.
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(error => {
  console.error("AI_PROPOSAL_FAILED:", error);
  process.exitCode = 1;
});
