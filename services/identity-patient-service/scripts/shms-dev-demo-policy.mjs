/** Synthetic local accounts only. No passwords in source. */
export class SeedError extends Error { constructor(code){super(code);this.name='SeedError';} }
export const need=(ok,code)=>{if(!ok)throw new SeedError(code);};
export const id=v=>{need(typeof v==='string'&&/^[a-f0-9]{24}$/i.test(v),'INVALID_OBJECT_ID');return v.toLowerCase();};
export const phone=n=>String(n).padStart(10,'0');
export const roster=[
 [1,'Quản trị viên','ADMIN',null],
 [2,'Bác sĩ Nội tổng quát','DOCTOR','noi'],
 [3,'Bác sĩ Tim mạch','DOCTOR','tim'],
 [4,'Bác sĩ Tai Mũi Họng','DOCTOR','tmh'],
 [5,'Quản lý cơ sở','MANAGER',null],
 [6,'Lễ tân','RECEPTIONIST',null],
 [7,'Điều dưỡng','NURSE',null],
 [8,'Kỹ thuật viên CLS','DIAGNOS',null],
 [9,'Dược sĩ','PHARMACIST',null],
 [10,'Thu ngân','CASHIER',null],
 [11,'Trưởng tiếp nhận','RECEPTION_MANAGER',null],
 [12,'Trưởng khoa','CLINICAL_MANAGER','noi'],
 [13,'Điều dưỡng trưởng','NURSING_MANAGER',null],
 [14,'Trưởng CLS','MANAGER_DIAGNOS',null],
 [15,'Trưởng kho thuốc','PHARMACY_MANAGER',null],
 [16,'Trưởng thu ngân','BILLING_MANAGER',null],
];
export function selectedRoster(mode){need(['all','frontdesk'].includes(mode),'INVALID_MODE');return roster.filter(r=>mode==='all'||[1,6].includes(r[0]));}
export function localUri(raw,dbName){
 need(typeof raw==='string'&&raw.trim(),'MISSING_'+dbName);
 let u;try{u=new URL(raw);}catch{throw new SeedError('INVALID_URI_'+dbName);}
 need(u.protocol==='mongodb:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.pathname===`/${dbName}`&&!u.hash,'LOCAL_DEV_DATABASE_REQUIRED_'+dbName);
 // Deployment V1 uses dedicated database users. Reject them even through a forwarded port.
 need(!/^shms_s[1-6]$/i.test(decodeURIComponent(u.username)),'DEPLOYMENT_DATABASE_USER_REFUSED');
 return raw;
}
export function parsePasswords(raw){
 const passwords=new Map();let pending=null;
 const add=(p,v)=>{need(roster.some(r=>phone(r[0])===p),'UNEXPECTED_PHONE_IN_INPUT');need(!passwords.has(p),'DUPLICATE_PHONE_IN_INPUT');need(typeof v==='string'&&/^[A-Za-z0-9_-]{12,72}$/.test(v),'INVALID_SYNTHETIC_PASSWORD_'+p);passwords.set(p,v);};
 for(const line of raw.replace(/^\uFEFF/,'').split(/\r?\n/)){
  const t=line.trim(); if(!t)continue;
  let m=t.match(/^Phone:\s*(0\d{9})$/i);if(m){need(!pending,'INCOMPLETE_PHONE_PASSWORD');pending=m[1];continue;}
  m=t.match(/^Password:\s*(\S+)$/i);if(m){need(pending,'PASSWORD_WITHOUT_PHONE');add(pending,m[1]);pending=null;continue;}
  m=t.match(/^(0\d{9})\s*\|\s*(\S+)$/);if(m){add(m[1],m[2]);continue;}
  // Allow headers/descriptions and the separate numbered role table, not malformed credential rows.
  need(!/^0\d{9}\s*\|/.test(t)&&!/^Password:/i.test(t)&&!/^Phone:/i.test(t),'INVALID_CREDENTIAL_LINE');
 }
 need(!pending,'INCOMPLETE_PHONE_PASSWORD');return passwords;
}
export function validGrant(g,at){return g.status==='ACTIVE'&&g.revokedAt==null&&g.revokedBy==null&&g.effectiveFrom instanceof Date&&g.effectiveFrom<=at&&(g.effectiveTo==null||g.effectiveTo instanceof Date&&g.effectiveTo>at);}
export function exactGrants(actual,expected){const key=g=>JSON.stringify([g.roleId,g.type,g.departmentId]);return actual.length===expected.length&&new Set(actual.map(key)).size===actual.length&&expected.every(g=>actual.some(a=>key(a)===key(g)));}
