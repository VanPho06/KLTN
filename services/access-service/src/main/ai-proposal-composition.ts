
import type { Connection } from "mongoose";

import type {
  CatalogAuthorizationPort,
} from "../application/ports/catalog-authorization.port.js";

import type {
  BookingPatientDirectory,
} from "../application/ports/appointment.repository.js";

import type {
  PractitionerDirectory,
} from "../application/ports/doctor-schedule.repository.js";

import type {
  AppointmentSlotRepository,
} from "../application/ports/appointment-slot.repository.js";

import { CatalogError } from
  "../application/errors/catalog.error.js";

import {
  runAiProposalAction,
  type AiProposalApplicationDependencies,
} from "../application/ai-scheduling/ai-proposal-application.js";

import {
  createAiAppointmentBookingAdapter,
} from "../infrastructure/database/mongoose/repositories/mongo-ai-appointment-booking.adapter.js";

import type {
  MongoAppointmentRepository,
} from "../infrastructure/database/mongoose/repositories/mongo-appointment.repository.js";
import mongoose from "mongoose";
import { createAiProposalGenerator } from "./ai-proposal-generator.js";

type Action = "APPROVE" | "APPLY";

type Dependencies = {
  authorization: CatalogAuthorizationPort;
  patients: BookingPatientDirectory;
  doctors: PractitionerDirectory;
  slots: Pick<AppointmentSlotRepository, "findById">;
  appointments: Pick<
    MongoAppointmentRepository,
    "createInSession"
  >;
  connection: Connection;
};

function forbidden(): never {
  throw new CatalogError(
    "FORBIDDEN",
    "Không có quyền thao tác trên đề xuất AI"
  );
}

export function createAiProposalUseCases(
  deps: Dependencies
) {
  async function execute(
    token: string,
    proposalId: string,
    action: Action
  ) {
    if (!/^[a-f0-9]{24}$/i.test(proposalId)) {
      throw new CatalogError(
        "INVALID_INPUT",
        "proposalId không hợp lệ"
      );
    }

    // Chỉ nhân viên có quyền quản lý lịch được
    // phê duyệt hoặc áp dụng đề xuất AI.
    const actor = await deps.authorization.authorize(
      token,
      "apt.schedule.publish"
    );

    // APPLY còn cần quyền tạo Appointment.
    if (action === "APPLY") {
      const bookingActor =
        await deps.authorization.authorize(
          token,
          "apt.appointment.create"
        );

      if (
        bookingActor.accountId !== actor.accountId ||
        bookingActor.staffId !== actor.staffId ||
        bookingActor.facilityId !== actor.facilityId
      ) {
        forbidden();
      }
    }

    const s2 = deps.connection.db;

    if (
      !s2 ||
      s2.databaseName !== "shms_access"
    ) {
      throw new Error(
        "S2_DATABASE_NOT_READY"
      );
    }

    const s1 = deps.connection
      .getClient()
      .db("shms_identity_patient");

    
    // Resolver sử dụng chính IAM/Directories
    // mà AppointmentUseCases.create() đang dùng.
    const booking = createAiAppointmentBookingAdapter(
      deps.appointments,
      async input => {
        if (
          input.actorAccountId !== actor.accountId ||
          input.facilityId !== actor.facilityId
        ) {
          forbidden();
        }

        const slot = await deps.slots.findById(
          actor.facilityId,
          input.slotId
        );

        if (!slot) {
          throw new CatalogError(
            "SLOT_NOT_FOUND",
            "Không tìm thấy slot cần đặt"
          );
        }

        const patient = await deps.patients.check(
          token,
          actor,
          input.patientId,
          "apt.appointment.create"
        );

        const doctor = await deps.doctors.check(
          token,
          actor,
          "apt.appointment.create",
          slot.practitionerId,
          slot.specialtyId
        );

        return {
          actor,
          patient,
          doctor,
        };
      }
    );

    const applicationDependencies:
      AiProposalApplicationDependencies = {
        s1,
        s2,

        authorize: async input => {
          // Không tin facilityId / actorAccountId
          // do caller bên ngoài tự cung cấp.
          if (
            input.actorAccountId !== actor.accountId ||
            input.facilityId !== actor.facilityId ||
            input.action !== action
          ) {
            forbidden();
          }
        },

        ...(action === "APPLY" ? { booking } : {}),
      };

    return runAiProposalAction(
      applicationDependencies,
      {
        proposalId,
        facilityId: actor.facilityId,
        actorAccountId: actor.accountId,
        action,
      }
    );
  }

  
  async function overview(
    token: string,
    serviceDate: string
  ) {
    // Chỉ nhân viên có quyền quản lý lịch
    // mới được xem danh sách đề xuất AI.
    const actor = await deps.authorization.authorize(
      token,
      "apt.schedule.publish"
    );

    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)
    ) {
      throw new CatalogError(
        "INVALID_INPUT",
        "serviceDate không hợp lệ"
      );
    }

    const parsedDate = new Date(
      `${serviceDate}T00:00:00Z`
    );

    if (
      Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !==
        serviceDate
    ) {
      throw new CatalogError(
        "INVALID_INPUT",
        "serviceDate không hợp lệ"
      );
    }

    const s2 = deps.connection.db;

    if (!s2 || s2.databaseName !== "shms_access") {
      throw new Error("S2_DATABASE_NOT_READY");
    }

    const facilityId = new mongoose.Types.ObjectId(
      actor.facilityId
    );

    const filter = { facilityId, serviceDate };

    const [proposals, requests] = await Promise.all([
      s2.collection("ai_schedule_proposals")
        .find(filter, {
          projection: {
            _id: 1,
            serviceDate: 1,
            status: 1,
            algorithm: 1,
            solverStatus: 1,
            objectiveValue: 1,
            sourceHash: 1,
            assignments: 1,
            appointmentIds: 1,
            createdAt: 1,
            approvedAt: 1,
            appliedAt: 1,
          },
          maxTimeMS: 3000,
        })
        .sort({ createdAt: -1, _id: -1 })
        .limit(101)
        .toArray(),

      s2.collection("ai_schedule_requests")
        .find(filter, {
          projection: {
            _id: 1,
            requestCode: 1,
            serviceId: 1,
            status: 1,
            earliestStartMinute: 1,
            latestEndMinute: 1,
            appointmentId: 1,
          },
          maxTimeMS: 3000,
        })
        .sort({ _id: -1 })
        .limit(101)
        .toArray(),
    ]);

    return {
      serviceDate,
      timeZone: "Asia/Ho_Chi_Minh",

      proposals: proposals.slice(0, 100),
      requests: requests.slice(0, 100),

      truncated: {
        proposals: proposals.length > 100,
        requests: requests.length > 100,
      },
    };
  }
  const generate = createAiProposalGenerator({
      authorization: deps.authorization,
      connection: deps.connection,
    });

  return {
  approve(token: string, proposalId: string) {
    return execute(token, proposalId, "APPROVE");
  },

  apply(token: string, proposalId: string) {
    return execute(token, proposalId, "APPLY");
  },

  overview,
  generate,
};
}
