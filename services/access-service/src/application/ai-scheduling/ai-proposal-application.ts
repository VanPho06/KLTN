
import mongoose from "mongoose";
import { buildOperationalSnapshot } from "./build-operational-snapshot.js";

type Db = NonNullable<typeof mongoose.connection.db>;
type Session = Awaited<ReturnType<typeof mongoose.startSession>>;

type Action = "APPROVE" | "APPLY";

type Assignment = {
  requestId: string;
  requestVersion: number;
  slotId: string;
  slotVersion: number;
  scheduleId: string;
  scheduleVersion: number;
  doctorId: string;
  roomId: string;
  startAt: string;
  endAt: string;
};

export type BookingPort = {
  bookForPatientInTransaction(input: {
    facilityId: string;
    patientId: string;
    slotId: string;
    serviceId: string;
    reason: string;
    actorAccountId: string;
    idempotencyKey: string;
    session: Session;
  }): Promise<{ appointmentId: string }>;
};

export type AiProposalApplicationDependencies = {
  s1: Db;
  s2: Db;

  // Bắt buộc lấy actor từ JWT/IAM đã xác thực.
  authorize(input: {
    actorAccountId: string;
    facilityId: string;
    action: Action;
  }): Promise<void>;

  // Chỉ được cung cấp khi đã nối Booking Use Case S2.
  booking?: BookingPort;
};

export type AiProposalActionInput = {
  proposalId: string;
  facilityId: string;
  actorAccountId: string;
  action: Action;
};

function fail(message: string): never {
  throw new Error(`AI_PROPOSAL_CONFLICT: ${message}`);
}

function requireCondition(
  condition: unknown,
  message: string
): asserts condition {
  if (!condition) fail(message);
}

function objectId(value: string): mongoose.Types.ObjectId {
  requireCondition(
    /^[a-f0-9]{24}$/i.test(value),
    `ObjectId không hợp lệ: ${value}`
  );

  return new mongoose.Types.ObjectId(value);
}

function isAssignment(value: unknown): value is Assignment {
  if (!value || typeof value !== "object") return false;

  const a = value as Record<string, unknown>;

  return (
    typeof a.requestId === "string" &&
    typeof a.requestVersion === "number" &&
    typeof a.slotId === "string" &&
    typeof a.slotVersion === "number" &&
    typeof a.scheduleId === "string" &&
    typeof a.scheduleVersion === "number" &&
    typeof a.doctorId === "string" &&
    typeof a.roomId === "string" &&
    typeof a.startAt === "string" &&
    typeof a.endAt === "string"
  );
}

function overlaps(a: Assignment, b: Assignment): boolean {
  return a.startAt < b.endAt && b.startAt < a.endAt;
}

export async function runAiProposalAction(
  deps: AiProposalApplicationDependencies,
  input: AiProposalActionInput
) {
  const { s1, s2 } = deps;
  const { facilityId, actorAccountId, proposalId, action } = input;

  // Phân quyền trước khi mở transaction.
  // authorize phải sử dụng IAM/RBAC thực tế của S2.
  await deps.authorize({
    actorAccountId,
    facilityId,
    action,
  });

  // Không bao giờ tự ghi Appointment khi BookingPort chưa nối.
  if (action === "APPLY" && !deps.booking) {
    fail("BOOKING_PORT_NOT_CONFIGURED");
  }

  const F = objectId(facilityId);
  const P = objectId(proposalId);

  const session = await mongoose.startSession();

  try {
    const result = await session.withTransaction(
      async () => {
        const proposals = s2.collection("ai_schedule_proposals");
        const requests = s2.collection("ai_schedule_requests");

        const proposal = await proposals.findOne(
          { _id: P, facilityId: F },
          { session }
        );

        requireCondition(
          proposal,
          "Proposal không tồn tại"
        );

        if (action === "APPROVE" && proposal.status === "APPROVED") {
          return {
            status: "ALREADY_APPROVED",
            proposalId,
          };
        }

        if (action === "APPLY" && proposal.status === "APPLIED") {
          return {
            status: "ALREADY_APPLIED",
            proposalId,
            appointmentIds: proposal.appointmentIds ?? [],
          };
        }

        requireCondition(
          proposal.status === (
            action === "APPROVE" ? "DRAFT" : "APPROVED"
          ),
          `Trạng thái proposal không hợp lệ: ${proposal.status}`
        );

        requireCondition(
          proposal.solverStatus === "OPTIMAL" ||
            proposal.solverStatus === "FEASIBLE",
          "Solver chưa tạo phương án hợp lệ"
        );

        requireCondition(
          proposal.algorithm === "CP_SAT_SLOT_ASSIGNMENT_V1",
          "Phiên bản thuật toán không hỗ trợ"
        );

        requireCondition(
          typeof proposal.serviceDate === "string",
          "Thiếu serviceDate"
        );

        // Đọc snapshot mới nhất trong transaction.
        const snapshot = await buildOperationalSnapshot({
          s1,
          s2,
          session,
          facilityId,
          serviceDate: proposal.serviceDate,
        });

        requireCondition(
          snapshot.readyForOptimization,
          "Không còn yêu cầu có thể tối ưu"
        );

        requireCondition(
          snapshot.sourceHash === proposal.sourceHash,
          "Snapshot nguồn đã thay đổi, cần chạy lại AI"
        );

        requireCondition(
          Array.isArray(proposal.assignments) &&
            proposal.assignments.length > 0 &&
            proposal.assignments.every(isAssignment),
          "Assignments không hợp lệ"
        );

        const assignments: Assignment[] = proposal.assignments;

        const pendingById = new Map(
          snapshot.demand.pendingRequests.map(r => [
            r.requestId,
            r,
          ])
        );

        const availableById = new Map(
          snapshot.availableSlots.map(s => [
            s.slotId,
            s,
          ])
        );

        requireCondition(
          assignments.length === pendingById.size,
          "Proposal không bao phủ đầy đủ yêu cầu"
        );

        const usedRequests = new Set<string>();
        const usedSlots = new Set<string>();

        for (const assignment of assignments) {
          const request = pendingById.get(assignment.requestId);
          const slot = availableById.get(assignment.slotId);

          requireCondition(
            request && slot,
            "Request hoặc slot không tồn tại trong snapshot"
          );

          requireCondition(
            !usedRequests.has(assignment.requestId),
            "Một request được phân công nhiều lần"
          );

          requireCondition(
            !usedSlots.has(assignment.slotId),
            "Hai request được phân vào cùng slot"
          );

          requireCondition(
            request.candidateSlotIds.includes(assignment.slotId),
            "Slot không phù hợp với yêu cầu"
          );

          requireCondition(
            request.requestVersion === assignment.requestVersion &&
              slot.slotVersion === assignment.slotVersion &&
              slot.scheduleVersion === assignment.scheduleVersion,
            "Version không còn khớp"
          );

          requireCondition(
            slot.scheduleId === assignment.scheduleId &&
              slot.doctorId === assignment.doctorId &&
              slot.roomId === assignment.roomId &&
              slot.startAt === assignment.startAt &&
              slot.endAt === assignment.endAt,
            "Dữ liệu assignment bị thay đổi"
          );

          requireCondition(
            slot.remainingCapacity === 1,
            "Phiên bản AI hiện chỉ hỗ trợ capacity = 1"
          );

          requireCondition(
            new Date(assignment.startAt).getTime() > Date.now(),
            "Không được áp dụng lịch trong quá khứ"
          );

          usedRequests.add(assignment.requestId);
          usedSlots.add(assignment.slotId);
        }

        const rawRequests = await requests.find(
          {
            _id: {
              $in: assignments.map(a => objectId(a.requestId)),
            },
            facilityId: F,
            status: "PENDING",
          },
          { session }
        ).toArray();

        requireCondition(
          rawRequests.length === assignments.length,
          "Có yêu cầu đã thay đổi trạng thái"
        );

        const rawById = new Map(
          rawRequests.map(r => [String(r._id), r])
        );

        for (const assignment of assignments) {
          const raw = rawById.get(assignment.requestId);
          const pending = pendingById.get(assignment.requestId);

          requireCondition(
            raw && pending &&
              raw.version === assignment.requestVersion &&
              String(raw.serviceId) === pending.serviceId &&
              raw.serviceDate === proposal.serviceDate,
            "Dữ liệu request đã thay đổi"
          );

          // Kiểm tra lịch khác của cùng bệnh nhân,
          // kể cả lịch nằm ngoài tập slot snapshot.
          const conflict = await s2.collection("appointments").findOne(
            {
              facilityId: F,
              patientId: raw.patientId,
              status: {
                $in: [
                  "CONFIRMED",
                  "CHECKED_IN",
                  "COMPLETED",
                  "NO_SHOW",
                ],
              },
              startAt: {
                $lt: new Date(assignment.endAt),
              },
              endAt: {
                $gt: new Date(assignment.startAt),
              },
            },
            { session }
          );

          requireCondition(
            !conflict,
            `Bệnh nhân có lịch xung đột: ${assignment.requestId}`
          );
        }

        // Kiểm tra xung đột giữa các assignment.
        for (let i = 0; i < assignments.length; i++) {
          for (let j = i + 1; j < assignments.length; j++) {
            const a = assignments[i]!;
            const b = assignments[j]!;

            if (!overlaps(a, b)) continue;

            const patientA = rawById.get(a.requestId)?.patientId;
            const patientB = rawById.get(b.requestId)?.patientId;

            requireCondition(
              a.doctorId !== b.doctorId &&
                a.roomId !== b.roomId &&
                String(patientA) !== String(patientB),
              "Phương án bị xung đột tài nguyên"
            );
          }
        }

        const now = new Date();

        if (action === "APPROVE") {
          const update = await proposals.updateOne(
            {
              _id: P,
              facilityId: F,
              status: "DRAFT",
              sourceHash: snapshot.sourceHash,
            },
            {
              $set: {
                status: "APPROVED",
                approvedBy: objectId(actorAccountId),
                approvedAt: now,
                updatedAt: now,
              },
            },
            { session }
          );

          requireCondition(
            update.modifiedCount === 1,
            "Không thể phê duyệt proposal"
          );

          await s2.collection("ai_schedule_proposal_events").insertOne(
            {
              facilityId: F,
              proposalId: P,
              action: "APPROVED",
              actorAccountId: objectId(actorAccountId),
              sourceHash: snapshot.sourceHash,
              occurredAt: now,
            },
            { session }
          );

          return {
            status: "APPROVED",
            proposalId,
            assignments: assignments.length,
          };
        }

        // APPLY chỉ chạy sau APPROVE.
        const booking = deps.booking;

        requireCondition(
          booking,
          "BOOKING_PORT_NOT_CONFIGURED"
        );

        const appointmentIds: string[] = [];

        for (const assignment of assignments) {
          const raw = rawById.get(assignment.requestId);

          requireCondition(
            raw,
            "Thiếu request khi áp dụng"
          );

          // Gọi nghiệp vụ Booking S2 hiện có.
          // Booking phải dùng đúng transaction session.
          const result = await booking.bookForPatientInTransaction({
            facilityId,
            patientId: String(raw.patientId),
            slotId: assignment.slotId,
            serviceId: String(raw.serviceId),
            reason: "Đặt lịch theo đề xuất AI đã phê duyệt",
            actorAccountId,
            idempotencyKey:
              `AI:${proposalId}:${assignment.requestId}`,
            session,
          });

          requireCondition(
            /^[a-f0-9]{24}$/i.test(result.appointmentId),
            "Booking không trả về appointmentId hợp lệ"
          );

          const requestUpdate = await requests.updateOne(
            {
              _id: raw._id,
              facilityId: F,
              status: "PENDING",
              version: assignment.requestVersion,
            },
            {
              $set: {
                status: "SCHEDULED",
                appointmentId: objectId(result.appointmentId),
                proposalId: P,
                scheduledAt: now,
                updatedAt: now,
              },
              $inc: { version: 1 },
            },
            { session }
          );

          requireCondition(
            requestUpdate.modifiedCount === 1,
            "Request bị thay đổi đồng thời"
          );

          appointmentIds.push(result.appointmentId);
        }

        const update = await proposals.updateOne(
          {
            _id: P,
            facilityId: F,
            status: "APPROVED",
            sourceHash: snapshot.sourceHash,
          },
          {
            $set: {
              status: "APPLIED",
              appointmentIds: appointmentIds.map(objectId),
              appliedBy: objectId(actorAccountId),
              appliedAt: now,
              appliesToAppointments: true,
              updatedAt: now,
            },
          },
          { session }
        );

        requireCondition(
          update.modifiedCount === 1,
          "Proposal bị thay đổi đồng thời"
        );

        await s2.collection("ai_schedule_proposal_events").insertOne(
          {
            facilityId: F,
            proposalId: P,
            action: "APPLIED",
            actorAccountId: objectId(actorAccountId),
            appointmentIds: appointmentIds.map(objectId),
            occurredAt: now,
          },
          { session }
        );

        return {
          status: "APPLIED",
          proposalId,
          appointmentIds,
        };
      },
      {
        readConcern: { level: "snapshot" },
        writeConcern: { w: "majority" },
      }
    );

    requireCondition(result, "Transaction không trả về kết quả");

    return result;
  } finally {
    await session.endSession();
  }
}
