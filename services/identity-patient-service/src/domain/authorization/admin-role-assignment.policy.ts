/** Pure policy for online administration. A role must remain within its profession allowlist. */
export type Scope = 'FACILITY'|'DEPARTMENT';
export type RoleLike = {roleCode:string;status:string;systemRole:boolean;permissionsCode:readonly string[]};
export type GrantLike = {status:string;effectiveFrom:Date;effectiveTo:Date|null;revokedAt:Date|null;revokedBy:unknown};
export const protectedRole=(code:string)=>code==='ADMIN'||code==='MANAGER';
export function targetMayChange(actorId:string,targetId:string,job:string,staffStatus:string,accountStatus:string){
 return actorId!==targetId&&!protectedRole(job)&&staffStatus==='ACTIVE'&&accountStatus==='ACTIVE';
}
export function permissionSubset(value:unknown,allowed:readonly string[]|undefined,allowEmpty=false):value is string[]{
 return !!allowed&&Array.isArray(value)&&(allowEmpty||value.length>0)&&value.length<=allowed.length&&new Set(value).size===value.length&&value.every(p=>typeof p==='string'&&allowed.includes(p));
}
export function editableRole(role:RoleLike,allowed:readonly string[]|undefined){return !protectedRole(role.roleCode)&&role.status==='ACTIVE'&&role.systemRole===false&&permissionSubset(role.permissionsCode,allowed,true);}
export function eligibleRole(role:RoleLike,job:string,expectedJob:string|undefined,allowed:readonly string[]|undefined){
 return editableRole(role,allowed)&&expectedJob===job&&role.permissionsCode.length>0;
}
export function validScope(scope:Scope,targetDept:string|null,requestedDept:string|null){
 return scope==='FACILITY'?requestedDept===null:scope==='DEPARTMENT'&&targetDept!==null&&targetDept===requestedDept&&/^[a-f0-9]{24}$/.test(targetDept);
}
export function activeGrant(g:GrantLike,now:Date){
 const n=+now,from=g.effectiveFrom instanceof Date?+g.effectiveFrom:NaN,to=g.effectiveTo===null?Infinity:g.effectiveTo instanceof Date?+g.effectiveTo:NaN;
 return g.status==='ACTIVE'&&g.revokedAt===null&&g.revokedBy===null&&Number.isFinite(n)&&Number.isFinite(from)&&from<=n&&from<to&&n<to;
}
export function reasonText(v:unknown):string|null{
 if(typeof v!=='string'||/[\x00-\x1f\x7f]/.test(v))return null;
 const s=v.trim();return s.length>=3&&s.length<=500?s:null;
}
export const validVersion=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=2147483646;
export const idText=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v);
