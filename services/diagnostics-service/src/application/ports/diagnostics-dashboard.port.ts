import type {Actor} from '../dto/actor.dto.js';
export interface DiagnosticsDashboardRepository{read(a:Actor,from:Date,to:Date):Promise<{requested:number;accepted:number;inProgress:number;resultReady:number;releasedToday:number}>}
