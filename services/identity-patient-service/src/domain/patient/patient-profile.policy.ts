import { digest, normalizeBookingPhone, type Registration, type Review } from './booking-patient-registration.policy.js';
import { normalizeEmail } from '../../application/validation/account-identifiers.js';
export const validVersion=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<2147483647;
export const validId=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v);
export function updateReason(v:unknown):string|null {return typeof v==='string'&&!/\p{Cc}/u.test(v)&&v.trim().length>=3&&v.trim().length<=500?v.trim():null;}
export type Contact={type:string;value:string;normalizedValue:string;isPrimary?:boolean};
export type Address={line?:string;ward?:string;district?:string;province?:string;countryCode?:string};
export type ProfileData={fullName:string;dateOfBirth:string;sex:string;contacts:Contact[];addresses:Address[]|null};
export type Change={field:'fullName'|'dateOfBirth'|'sex'|'phone'|'email'|'address';before:string|null;after:string|null};
const primaryIndex=(cs:Contact[],type:string)=>{const i=cs.findIndex(c=>c.type===type&&c.isPrimary===true);return i>=0?i:cs.findIndex(c=>c.type===type);};
const textOrNull=(v:unknown)=>typeof v==='string'&&v.trim()?v.trim():null;
export function primaryFields(p:ProfileData){
 const phone=p.contacts[primaryIndex(p.contacts,'PHONE')];const email=p.contacts[primaryIndex(p.contacts,'EMAIL')];
 return {fullName:p.fullName,dateOfBirth:p.dateOfBirth,sex:p.sex,phone:phone?(normalizeBookingPhone(phone.value)??textOrNull(phone.value)):null,email:email?(textOrNull(email.value)?.toLowerCase()??null):null,address:textOrNull(p.addresses?.[0]?.line)};
}
function replacePrimary(cs:Contact[],type:'PHONE'|'EMAIL',value:string|null):Contact[]{
 const i=primaryIndex(cs,type);
 if(value===null){return i<0?cs:cs.filter((_,n)=>n!==i);}
 // Keep other contacts intact; never silently delete secondary or OTHER entries.
 const previous=cs[i];const next:Contact={type,value,normalizedValue:value,isPrimary:previous?.isPrimary??(type==='PHONE')};
 // If the proposed value is already a secondary contact, move that entry into
 // the selected position. This does not introduce a second copy of the same contact.
 const canonical=(v:string)=>type==='PHONE'?(normalizeBookingPhone(v)??v.trim()):v.trim().toLowerCase();
 const same=cs.findIndex((c,n)=>n!==i&&c.type===type&&(canonical(c.value)===value||canonical(c.normalizedValue)===value));
 if(i>=0&&same>=0)return cs.flatMap((c,n)=>n===same?[]:n===i?[{...cs[same],...next}]:[c]);
 return i<0?[...cs,next]:cs.map((c,n)=>n===i?{...c,...next}:c);
}
export function planProfile(current:ProfileData,requested:Registration){
 const old=primaryFields(current),changes:Change[]=[];
 for(const field of ['fullName','dateOfBirth','sex','phone','email','address'] as const){if(old[field]!==requested[field])changes.push({field,before:old[field],after:requested[field]});}
 const has=(field:Change['field'])=>changes.some(c=>c.field===field);
 let contacts=current.contacts;
 if(has('phone'))contacts=replacePrimary(contacts,'PHONE',requested.phone);
 if(has('email'))contacts=replacePrimary(contacts,'EMAIL',requested.email);
 let addresses=current.addresses;
 if(has('address')){
   const rest=(addresses??[]).slice(1),first={...(addresses?.[0]??{})};
   if(requested.address===null)delete first.line;else first.line=requested.address;
   if(Object.keys(first).some(k=>k!=='countryCode'&&Boolean(first[k as keyof Address])))addresses=[{countryCode:'VN',...first},...rest];
   else addresses=rest.length?rest:null;
 }
 return {changes,contacts,addresses,identityChanged:changes.some(c=>c.field!=='address'),contactLimit:contacts.length>10};
}
export function extraContacts(cs:Contact[],accounts:{phone?:unknown;email?:unknown}[]=[]){
 const phones=new Set<string>(),emails=new Set<string>();
 const phone=(v:unknown)=>{const p=normalizeBookingPhone(v);if(p)phones.add(p);};
 const email=(v:unknown)=>{if(typeof v==='string'){const e=normalizeEmail(v);if(e)emails.add(e.toLowerCase());}};
 for(const c of cs){if(c.type==='PHONE'){phone(c.value);phone(c.normalizedValue);}if(c.type==='EMAIL'){email(c.value);email(c.normalizedValue);}}
 for(const a of accounts){phone(a.phone);email(a.email);}
 return {phones:[...phones].sort(),emails:[...emails].sort()};
}
export function bindReview(review:Review,patientId:string,version:number,p:Registration,identityChanged:boolean):Review {
 return {...review,token:digest({purpose:'patient-profile-update-v1',patientId,version,p,identityChanged,reviewToken:review.token})};
}
export function additivePermissions(before:readonly string[],add:readonly string[]):string[]{return [...new Set([...before,...add])];}
