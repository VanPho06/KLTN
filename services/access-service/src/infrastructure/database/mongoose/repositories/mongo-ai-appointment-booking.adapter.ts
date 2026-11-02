
import { randomUUID } from "node:crypto";

import {
  isPatientActor,
  type BookingActor,
} from "../../../../application/ports/booking-actor.js";

import type {
  BookingPatient,
} from "../../../../application/ports/appointment.repository.js";

import type {
  PractitionerView,
} from "../../../../application/ports/doctor-schedule.repository.js";

import type {
  BookingPort,
} from "../../../../application/ai-scheduling/ai-proposal-application.js";

import type {
  MongoAppointmentRepository,
} from "./mongo-appointment.repository.js";

type BookingInput = Parameters<
  BookingPort["bookForPatientInTransaction"]
>[0];

export type VerifiedAiBookingContext = {
  actor: BookingActor;
  patient: BookingPatient;
  doctor: PractitionerView;
};

export type ResolveAiBookingContext = (
  input: BookingInput
) => Promise<VerifiedAiBookingContext>;

export function createAiAppointmentBookingAdapter(
  repository: Pick<
    MongoAppointmentRepository,
    "createInSession"
  >,
  resolveContext: ResolveAiBookingContext
): BookingPort {
  return {
    async bookForPatientInTransaction(input) {
      if (!input.session.inTransaction()) {
        throw new Error(
          "AI_BOOKING_REQUIRES_ACTIVE_TRANSACTION"
        );
      }

      // Phải lấy context từ IAM/S1 đã xác thực,
      // không được tự tạo actor từ dữ liệu request.
      const context = await resolveContext(input);

      if (
        isPatientActor(context.actor) ||
        context.actor.accountId !== input.actorAccountId ||
        context.actor.facilityId !== input.facilityId
      ) {
        throw new Error(
          "AI_BOOKING_ACTOR_NOT_AUTHORIZED"
        );
      }

      if (
        context.patient.patientId !== input.patientId
      ) {
        throw new Error(
          "AI_BOOKING_PATIENT_MISMATCH"
        );
      }

      const result = await repository.createInSession(
        context.actor,
        {
          patientId: input.patientId,
          slotId: input.slotId,
          serviceId: input.serviceId,
          reason: input.reason,
          idempotencyKey: input.idempotencyKey,
        },
        context.patient,
        context.doctor,
        randomUUID(),
        input.session
      );

      return {
        appointmentId: result.booking.appointmentId,
      };
    },
  };
}
