import { createHash } from 'node:crypto';
import { normalizePatientName } from '../../application/usecases/booking-patient-search-query.js';
import { normalizeEmail } from '../../application/validation/account-identifiers.js';
export const SEXES = ['MALE','FEMALE','OTHER','UNKNOWN'] as const;
export type PatientSex = typeof SEXES[number];
export type Registration = {fullName:string;dateOfBirth:string;sex:PatientSex;phone:string;email:string|null;address:string|null};
export type Candidate = {patientId:string;patientCode:string;fullName:string;dateOfBirth:string|null;sex:string;status:string;mergedIntoId:string|null;version:number|null;phoneMatch:boolean;emailMatch:boolean;phoneHint:string|null};
export type Match = Candidate & {reasons:string[];level:'BLOCK'|'REVIEW'|'CONTACT';selectable:boolean};
export type Review = {token:string;level:'CLEAR'|'CONTACT'|'REVIEW'|'BLOCK';matches:Match[];overflow:boolean};
const clean=(v:unknown,max:number):string|null=>typeof v==='string'&&v.trim().length<=max&&!/\p{Cc}/u.test(v)?v.trim():null;
export function normalizeBookingPhone(v:unknown):string|null {
 if(typeof v!=='string'||v.length>40)return null;
 const p=v.trim().replace(/[\s().-]/g,'');
 if(/^0\d{9}$/.test(p))return p;
 if(/^\+?84\d{9}$/.test(p))return '0'+p.slice(-9);
 return null;
}
export function phoneAliases(p:string):string[]{return [p,'+84'+p.slice(1),'84'+p.slice(1)];}
export function normalizeRegistration(raw:unknown,today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date())):Registration|null {
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
 const r=raw as Record<string,unknown>;
 if(Object.keys(r).length!==6||!['fullName','dateOfBirth','sex','phone','email','address'].every(k=>Object.hasOwn(r,k)))return null;
 const name=clean(r.fullName,200),dob=r.dateOfBirth,phone=normalizeBookingPhone(r.phone);
 const email=r.email===null?null:clean(r.email,254),address=r.address===null?null:clean(r.address,500);
 if(!name||!/[\p{L}]/u.test(name)||typeof dob!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(dob)||dob<'1900-01-01'||dob>today||!phone||!SEXES.includes(r.sex as PatientSex))return null;
 const d=new Date(dob+'T00:00:00.000Z');if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==dob)return null;
 if((r.email!==null&&email===null)||(r.address!==null&&address===null)||(email&&!normalizeEmail(email)))return null;
 return {fullName:name.normalize('NFC').replace(/\s+/g,' '),dateOfBirth:dob,sex:r.sex as PatientSex,phone,email:email?.toLowerCase()||null,address:address||null};
}
export function classify(p:Registration,c:Candidate):Match|null {
 const name=normalizePatientName(p.fullName)===normalizePatientName(c.fullName),dob=p.dateOfBirth===c.dateOfBirth,sex=p.sex===c.sex&&p.sex!=='UNKNOWN';
 const reasons:string[]=[];
 if(name&&dob)reasons.push('NAME_DOB');
 if(c.phoneMatch)reasons.push('PHONE');
 if(c.emailMatch)reasons.push('EMAIL');
 if(!reasons.length)return null;
 if(name&&(c.phoneMatch||c.emailMatch)&&!dob)reasons.push('NAME_CONTACT');
 if(name&&dob&&sex)reasons.push('SEX');
 if(name&&dob&&p.sex!=='UNKNOWN'&&['MALE','FEMALE','OTHER'].includes(c.sex)&&p.sex!==c.sex)reasons.push('SEX_DIFF');
 const selectable=c.status==='ACTIVE'&&c.mergedIntoId===null;
 const strong=name&&dob&&(c.phoneMatch||c.emailMatch);
 const demographic=name&&dob;
 const identity=demographic||(name&&(c.phoneMatch||c.emailMatch));
 const level=strong||(!selectable&&identity)?'BLOCK':identity?'REVIEW':'CONTACT';
 if(!selectable)reasons.push(c.status==='MERGED'?'MERGED':c.status==='INACTIVE'?'INACTIVE':'UNAVAILABLE');
 return {...c,reasons,level,selectable};
}
export const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function buildReview(p:Registration,candidates:Candidate[],overflow:boolean):Review {
 const rank={BLOCK:0,REVIEW:1,CONTACT:2};
 const matches=candidates.map(c=>classify(p,c)).filter((x):x is Match=>x!==null).sort((a,b)=>rank[a.level]-rank[b.level]||a.patientId.localeCompare(b.patientId));
 const level=overflow||matches.some(x=>x.level==='BLOCK')?'BLOCK':matches.some(x=>x.level==='REVIEW')?'REVIEW':matches.length?'CONTACT':'CLEAR';
 return {token:digest({p,overflow,matches}),level,matches,overflow};
}
export function confirmationAllowed(review:Review,token:string,confirmed:boolean,reason:string|null):boolean {
 if(token!==review.token||review.level==='BLOCK')return false;
 if(review.level==='CLEAR')return !confirmed&&reason===null;
 return confirmed&&typeof reason==='string'&&reason.trim().length>=10&&reason.trim().length<=500&&!/\p{Cc}/u.test(reason);
}
