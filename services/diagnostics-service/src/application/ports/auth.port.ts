import type {Actor, Permission} from '../dto/actor.dto.js';
export interface AuthorizationPort { authorize(token:string, permission:Permission):Promise<Actor>; }
