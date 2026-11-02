import { ClinicalError } from '../errors/clinical.error.js';

import type {
  NursingIntakeInput,
  NursingContent,
  Vital,
} from '../ports/nursing-intake.port.js';

function obj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function validText(v: unknown, max: number): v is string {
  return typeof v === 'string'
    && v.length <= max
    && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v);
}

const vitalRanges: Record<Vital, [number, number]> = {
  heartRate: [20, 250],
  systolic: [40, 300],
  diastolic: [20, 200],
  temperature: [30, 45],
  spo2: [40, 100],
  respiratoryRate: [4, 70],
  height: [30, 250],
  weight: [1, 400],
};

export function parseNursingIntakeInput(
  input: unknown,
): NursingIntakeInput {
  if (
    !obj(input) ||
    Object.keys(input).sort().join(',') !==
    ['content', 'expectedVersion', 'status'].sort().join(',')
  ) {
    throw new ClinicalError(
      'INVALID_INPUT',
      'Body tiếp nhận không hợp lệ',
    );
  }

  const { expectedVersion, status, content } = input;

  if (
    !Number.isSafeInteger(expectedVersion) ||
    (expectedVersion as number) < 0 ||
    (expectedVersion as number) > 2147483646 ||
    (status !== 'IN_PROGRESS' && status !== 'COMPLETED') ||
    !obj(content)
  ) {
    throw new ClinicalError(
      'INVALID_INPUT',
      'Version/trạng thái/nội dung không hợp lệ',
    );
  }

  if (
    Object.keys(content).sort().join(',') !==
    [
      'chiefComplaint',
      'medicalHistory',
      'notes',
      'warningNotes',
      'vitals',
      'measuredAt',
    ].sort().join(',')
  ) {
    throw new ClinicalError(
      'INVALID_INPUT',
      'Trường tiếp nhận không hợp lệ',
    );
  }

  for (const [key, max] of [
    ['chiefComplaint', 1000],
    ['medicalHistory', 2000],
    ['notes', 2000],
    ['warningNotes', 1000],
  ] as const) {
    if (!validText(content[key], max)) {
      throw new ClinicalError(
        'INVALID_INPUT',
        `${key} không hợp lệ`,
      );
    }
  }

  if (
    !obj(content.vitals) ||
    Object.keys(content.vitals).sort().join(',') !==
    Object.keys(vitalRanges).sort().join(',')
  ) {
    throw new ClinicalError(
      'INVALID_INPUT',
      'Sinh hiệu không hợp lệ',
    );
  }

  for (
    const [key, [min, max]] of
    Object.entries(vitalRanges) as [Vital, [number, number]][]
  ) {
    const val = content.vitals[key];

    if (
      val !== null &&
      (
        typeof val !== 'number' ||
        !Number.isFinite(val) ||
        val < min ||
        val > max
      )
    ) {
      throw new ClinicalError(
        'INVALID_INPUT',
        `Giá trị ${key} ngoài giới hạn kỹ thuật`,
      );
    }
  }

  if (
    (content.vitals.systolic === null) !==
    (content.vitals.diastolic === null)
  ) {
    throw new ClinicalError(
      'INVALID_INPUT',
      'Huyết áp cần đủ tâm thu và tâm trương',
    );
  }

  if (
    content.vitals.systolic !== null &&
    (content.vitals.systolic as number) <=
    (content.vitals.diastolic as number)
  ) {
    throw new ClinicalError(
      'INVALID_INPUT',
      'Huyết áp tâm thu phải lớn hơn tâm trương',
    );
  }

  if (
    content.measuredAt !== null &&
    (
      typeof content.measuredAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(content.measuredAt) ||
      !Number.isFinite(Date.parse(content.measuredAt))
    )
  ) {
    throw new ClinicalError(
      'INVALID_INPUT',
      'Thời gian đo phải là ISO UTC',
    );
  }

  const values = Object.values(content.vitals);

  if (
    values.some(x => x !== null) &&
    content.measuredAt === null
  ) {
    throw new ClinicalError(
      'INVALID_INPUT',
      'Cần ghi thời gian đo sinh hiệu',
    );
  }

  if (
    status === 'COMPLETED' &&
    !String(content.chiefComplaint).trim() &&
    values.every(x => x === null)
  ) {
    throw new ClinicalError(
      'INVALID_INPUT',
      'Cần lý do khám hoặc ít nhất một chỉ số khi hoàn tất',
    );
  }

  return {
    expectedVersion: expectedVersion as number,
    status,
    content: content as unknown as NursingContent,
  };
}