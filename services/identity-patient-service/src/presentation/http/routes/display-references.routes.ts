import { Router,json,type ErrorRequestHandler } from 'express';
import {timingSafeEqual} from 'node:crypto';
import mongoose,{Types} from 'mongoose';
import {AuthorizeS2CatalogUseCase,type S2CatalogAuthorizationDependencies} from '../../../application/usecases/authorize-s2-catalog.use-case.js';
import {AccessAuthenticationError} from '../../../application/errors/access-authentication.error.js';
import {PermissionDeniedError} from '../../../application/errors/permission-denied.error.js';
const ID=/^[a-f0-9]{24}$/;
function ids(v:unknown):string[]|null {return Array.isArray(v)&&v.length<=200&&v.every(x=>typeof x==='string'&&ID.test(x))&&new Set(v).size===v.length?v:null;}
/** Internal trust boundary: only S4/S5/S6 can derive IDs from scoped source records. Never expose through gateway. */
export function createDisplayReferencesRouter(deps:S2CatalogAuthorizationDependencies,secret:string,service:'S4'|'S5'|'S6'){
 if(!/^[a-f0-9]{64}$/i.test(secret))throw Error('DISPLAY_REFERENCE_KEY_INVALID');
 const router=Router(),authorize=new AuthorizeS2CatalogUseCase(deps);
 router.post('/',(q,r,next)=>{r.set('Cache-Control','no-store');const key=q.get('x-shms-service-key')??'';if(!/^[a-f0-9]{64}$/i.test(key)||!timingSafeEqual(Buffer.from(secret,'hex'),Buffer.from(key,'hex'))){r.status(401).json({error:{code:'INTERNAL_CALLER_UNAUTHORIZED'}});return;}if(!q.is('application/json')||q.body!==undefined){r.status(400).json({error:{code:'INVALID_BODY'}});return;}next();},json({limit:'16kb',strict:true,inflate:false}),async(q,r)=>{
  const token=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(q.get('authorization')??'')?.[1];
  if(!token||token.length>8192)throw new AccessAuthenticationError('AUTHENTICATION_REQUIRED');
  const b=q.body,patientIds=ids(b?.patientIds),staffIds=ids(b?.staffIds);
  const permission=service==='S4'?(b?.permission==='dia.order.read'?'dia.order.read':b?.permission==='dia.catalog.read'?'dia.catalog.read':null):service==='S5'?(b?.permission==='pha.reservation.read'?'pha.reservation.read':null):b?.permission==='bil.invoice.read'?'bil.invoice.read':null;
  if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==4||typeof b.facilityId!=='string'||!ID.test(b.facilityId)||!permission||!patientIds||!staffIds||(permission==='dia.catalog.read'&&patientIds.length)){r.status(400).json({error:{code:'INVALID_INPUT'}});return;}
  const a=await authorize.execute(token,permission);if(a.facilityId!==b.facilityId)throw new PermissionDeniedError();const db=mongoose.connection.db;
  if(!db||db.databaseName!=='shms_identity_patient')throw Error('IDENTITY_DATABASE_UNAVAILABLE');
  const facilityId=new Types.ObjectId(a.facilityId);
  const [patients,staff]=await Promise.all([
   db.collection('patients').find({facilityId,_id:{$in:patientIds.map(x=>new Types.ObjectId(x))}},{projection:{_id:1,fullName:1,patientCode:1},maxTimeMS:3000}).toArray(),
   db.collection('staff').find({facilityId,[service==='S6'?'userAccountId':'_id']:{$in:staffIds.map(x=>new Types.ObjectId(x))}},{projection:{_id:1,userAccountId:1,fullName:1,staffCode:1},maxTimeMS:3000}).toArray(),
  ]);
  const view=(rows:typeof patients,field:'patientCode'|'staffCode')=>rows.filter(x=>typeof x.fullName==='string'&&x.fullName.trim()&&typeof x[field]==='string'&&x[field].trim()).map(x=>({id:field==='staffCode'&&service==='S6'?x.userAccountId.toHexString():x._id.toHexString(),name:x.fullName,code:x[field]}));
  r.json({data:{patients:view(patients,'patientCode'),staff:view(staff,'staffCode')}});
 });
 const errors:ErrorRequestHandler=(e,_q,r,_n)=>{if(e instanceof AccessAuthenticationError){r.status(401).json({error:{code:e.code}});return;}if(e instanceof PermissionDeniedError){r.status(403).json({error:{code:'FORBIDDEN'}});return;}const type=e?.type;r.status(type==='entity.too.large'?413:type==='entity.parse.failed'?400:503).json({error:{code:'DISPLAY_REFERENCES_UNAVAILABLE'}});};router.use(errors);return router;
}
