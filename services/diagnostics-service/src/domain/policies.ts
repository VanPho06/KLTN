import type { DiagnosticTaskSnapshot } from './entities/diagnostic-task.entity.js';
import { DiagnosticTask } from './entities/diagnostic-task.entity.js';
import type { TaskStatus } from './value-objects/diagnostic-status.vo.js';
export { parseObjectId as identifier, OBJECT_ID_PATTERN as ID } from './value-objects/object-id.vo.js';
export {
  boundedInteger as integer, nonEmptyText as text, plainObject as object,
  allowedKeys as keys, isoUtcTimestamp as isoUtc,
} from './value-objects/validation.vo.js';
/** Stable policy functions; their real implementation is the Domain Entity. */
export function requireTransition(task:DiagnosticTaskSnapshot, expectedVersion:number,status:TaskStatus,actor?:{staffId:string}):void {
  DiagnosticTask.restore(task).assertTransition(expectedVersion,status,actor?.staffId);
}
export function requirePayment(task:DiagnosticTaskSnapshot):void {
  DiagnosticTask.restore(task).assertPaymentVerified();
}
export function requireTaskFinalized(task:DiagnosticTaskSnapshot):void {
  DiagnosticTask.restore(task).assertReleased();
}
