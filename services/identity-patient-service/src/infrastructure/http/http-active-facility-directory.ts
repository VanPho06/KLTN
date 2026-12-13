import type {ActiveFacilityDirectory} from '../../application/ports/patient-self-service.port.js';
import {fail} from '../../domain/patient/patient-portal.policy.js';
export class HttpActiveFacilityDirectory implements ActiveFacilityDirectory{
 constructor(private readonly baseUrl:string){}
 async assertActive(facilityId:string){try{const u=new URL('/access/patient/catalog/facilities',this.baseUrl);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error();u.searchParams.set('facilityId',facilityId);u.searchParams.set('limit','1');const r=await fetch(u,{redirect:'error',signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error();const text=await r.text();if(text.length>32768)throw Error();const data=JSON.parse(text) as {data?:{items?:{id:string}[]}};if(!Array.isArray(data.data?.items))throw Error();if(!data.data.items.some(x=>x.id===facilityId))return fail(409,'FACILITY_NOT_AVAILABLE','Cơ sở không hoạt động.');}catch(e){if(e instanceof Error&&'code' in e&&e.code==='FACILITY_NOT_AVAILABLE')throw e;return fail(503,'FACILITY_DIRECTORY_UNAVAILABLE','Chưa kiểm tra được cơ sở. Thử lại sau.');}}
}
