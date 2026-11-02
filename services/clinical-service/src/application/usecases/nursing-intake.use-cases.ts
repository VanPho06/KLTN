import { ClinicalError } from '../errors/clinical.error.js';

import type {
  NursingContextPort,
  NursingIntakeRepository,
} from '../ports/nursing-intake.port.js';

import { object, id } from '../validation/clinical-input.js';

import { parseNursingIntakeInput } from '../validation/nursing-intake-input.js';

export class NursingIntakeUseCases {
  constructor(
    private readonly contexts: NursingContextPort,
    private readonly nursingIntakes: NursingIntakeRepository,
  ) {}

  async read(
    token: string,
    visitId: unknown,
    query: unknown,
  ) {
    object(query, []);

    const context = await this.contexts.resolve(
      token,
      id(visitId),
      'NURSING_READ',
    );

    const intake = await this.nursingIntakes.find(context);

    return {
      visit: context.visit,
      intake,
    };
  }

  async doctorRead(
    token: string,
    visitId: unknown,
    query: unknown,
  ) {
    object(query, []);

    const context = await this.contexts.resolve(
      token,
      id(visitId),
      'NURSING_DOCTOR_READ',
    );

    const intake = await this.nursingIntakes.find(context);

    return { intake };
  }

  async write(
    token: string,
    visitId: unknown,
    body: unknown,
    query: unknown,
    key: unknown,
    correlationId: string,
  ) {
    object(query, []);

    if (
      typeof key !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key)
    ) {
      throw new ClinicalError(
        'INVALID_INPUT',
        'Thiếu Idempotency-Key UUIDv4',
      );
    }

    const input = parseNursingIntakeInput(body);

    const context = await this.contexts.resolve(
      token,
      id(visitId),
      'NURSING_WRITE',
    );

    if (
      input.content.measuredAt &&
      Date.parse(input.content.measuredAt) > Date.now() + 5 * 60_000
    ) {
      throw new ClinicalError(
        'INVALID_INPUT',
        'Thời gian đo nằm trong tương lai',
      );
    }

    return this.nursingIntakes.write(
      context,
      input,
      key.toLowerCase(),
      correlationId,
    );
  }
}