export type ClosureState='PREPARING'|'COMMITTED'|'ABORTED';
export const CLOSURE_SERVICES=['S3','S4','S6'] as const;
export function parseClosureCommand(raw:unknown){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('INVALID_CLOSURE_COMMAND');
 const b=raw as Record<string,unknown>;
 if(Object.keys(b).length!==2||typeof b.operationId!=='string'||!/^[a-f0-9]{32}$/.test(b.operationId)||typeof b.expectedVersion!=='number'||!Number.isSafeInteger(b.expectedVersion)||b.expectedVersion<0||b.expectedVersion>2147483646)throw Error('INVALID_CLOSURE_COMMAND');
 return {operationId:b.operationId,expectedVersion:b.expectedVersion};
}
export function mayCommit(state:ClosureState,actualVersion:number,expectedVersion:number,visitStatus:string,localReady:boolean){return state==='PREPARING'&&actualVersion===expectedVersion&&visitStatus==='CLINICALLY_COMPLETED'&&localReady;}
export function mayRelease(state:ClosureState){return state==='COMMITTED'||state==='ABORTED';}
export function shouldAbortStale(state:ClosureState,startedAt:number,now:number,maxAge=120000){return state==='PREPARING'&&Number.isFinite(startedAt)&&Number.isFinite(now)&&now-startedAt>=maxAge;}
export function allServicesPassed(checks:readonly {service:string;state:string;blockers:readonly string[]}[]){const expected=['S2',...CLOSURE_SERVICES];return checks.length===expected.length&&expected.every(s=>checks.filter(c=>c.service===s&&c.state==='PASSED'&&Array.isArray(c.blockers)&&c.blockers.length===0).length===1);}
