import type {NurseScope} from '../../domain/nursing-dashboard.policy.js';
export interface NursingDashboardAuthority{authorize(token:string):Promise<NurseScope>}
export interface NursingDashboardRepository{read(scope:NurseScope,from:Date,to:Date):Promise<{inProgress:number;createdToday:number;completedToday:number}>}
