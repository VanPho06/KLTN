import type { ObjectIdString } from '../../domain/value-objects/object-id.vo.js';
export type Permission =
  | 'dia.catalog.read' | 'dia.catalog.manage' | 'dia.order.read'
  | 'dia.task.accept' | 'dia.task.perform' | 'dia.result.write'
  | 'dia.result.release' | 'dia.result.amend'
  | 'dia.result.doctor-read' | 'dia.result.acknowledge';
/** Identity/facility obtained from S1, NEVER accepted from request body. */
export interface Actor {
  readonly accountId: ObjectIdString;
  readonly staffId: ObjectIdString;
  readonly facilityId: ObjectIdString;
  readonly permission: Permission;
}
