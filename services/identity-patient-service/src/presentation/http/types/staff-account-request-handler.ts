import type { Request, RequestHandler } from 'express';
import type { FacilityAuthorizationLocals } from './facility-authorized-request-handler.js';

export interface StaffAccountLocals extends FacilityAuthorizationLocals {
  staffCreateRequestId?: string;
}

export type StaffAccountRequestHandler = RequestHandler<
  Request['params'], unknown, unknown, Request['query'], StaffAccountLocals
>;
