export type NursingIntent =
  | 'NURSING_READ'
  | 'NURSING_WRITE'
  | 'NURSING_DOCTOR_READ';

export type IntakeState = 'IN_PROGRESS' | 'COMPLETED';

export type Vital =
  | 'heartRate'
  | 'systolic'
  | 'diastolic'
  | 'temperature'
  | 'spo2'
  | 'respiratoryRate'
  | 'height'
  | 'weight';

export type NursingContent = {
  chiefComplaint: string;
  medicalHistory: string;
  notes: string;
  warningNotes: string;
  vitals: Record<Vital, number | null>;
  measuredAt: string | null;
};

export type NursingActor = {
  accountId: string;
  staffId: string;
  facilityId: string;
  jobType: 'NURSE' | 'DOCTOR';
};

export type NursingVisit = {
  id: string;
  facilityId: string;
  doctorId: string;
  patientId: string;
  visitCode: string;
  status: string;
  version: number;
  serviceDate: string;
  patientSnapshot: {
    fullName: string;
    patientCode: string;
  };
};

export type NursingContext = {
  actor: NursingActor;
  visit: NursingVisit;
};

export type NursingIntakeInput = {
  expectedVersion: number;
  status: IntakeState;
  content: NursingContent;
};

export type NursingIntakeView = {
  id: string;
  visitId: string;
  version: number;
  status: IntakeState;
  content: NursingContent;
  recordedBy: string;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export interface NursingContextPort {
  resolve(
    token: string,
    visitId: string,
    intent: NursingIntent,
  ): Promise<NursingContext>;
}

export interface NursingIntakeRepository {
  find(
    context: NursingContext,
  ): Promise<NursingIntakeView | null>;

  write(
    context: NursingContext,
    input: NursingIntakeInput,
    idempotencyKey: string,
    correlationId: string,
  ): Promise<{
    data: NursingIntakeView;
    replayed: boolean;
  }>;
}