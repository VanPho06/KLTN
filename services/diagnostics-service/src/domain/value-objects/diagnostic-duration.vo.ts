import { boundedInteger } from './validation.vo.js';
/** Three different durations; turnaround is NOT always room occupancy. */
export interface DiagnosticDurationSnapshot {
  preparationMinutes: number;
  procedureMinutes: number;
  turnaroundMinutes: number;
}
export class DiagnosticDuration {
  private constructor(readonly values: Readonly<DiagnosticDurationSnapshot>) {}
  static create(raw: DiagnosticDurationSnapshot): DiagnosticDuration {
    return new DiagnosticDuration(Object.freeze({
      preparationMinutes: boundedInteger(raw.preparationMinutes, 'preparationMinutes', 0, 240),
      procedureMinutes: boundedInteger(raw.procedureMinutes, 'procedureMinutes', 1, 1440),
      turnaroundMinutes: boundedInteger(raw.turnaroundMinutes, 'turnaroundMinutes', 0, 10080),
    }));
  }
  get roomOccupancyMinutes(): number {
    return this.values.preparationMinutes + this.values.procedureMinutes;
  }
  get expectedResultMinutes(): number {
    return this.roomOccupancyMinutes + this.values.turnaroundMinutes;
  }
  toSnapshot(): DiagnosticDurationSnapshot { return { ...this.values }; }
}
