import { Router } from 'express';
import { Types, type Connection } from 'mongoose';
import type { IamCatalogConfig } from '../../infrastructure/iam/http-catalog-authorization.js';
import { supervisionFilter, validServiceDate } from '../../domain/supervision/supervision-policy.js';
const id=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v);
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const permissions={department:'vis.department.overview',reception:'vis.reception.overview',nursing:'vis.nursing.overview'} as const;
export function createSupervisionRouter(config:IamCatalogConfig,connection:Connection,operationsRouter?:Router) {
  const router=Router();
  if(operationsRouter)router.use('/operations',operationsRouter);
  router.get('/:kind', async (req,res)=>{
    const kind=req.params.kind;
    if(kind!=='department'&&kind!=='reception'&&kind!=='nursing'){res.status(404).json({error:{code:'NOT_FOUND'}});return;}
    const departmentId=req.query.departmentId, date=req.query.date;
    if(!validServiceDate(date)||Object.keys(req.query).some(k=>!['departmentId','date'].includes(k))||(kind==='department'?!id(departmentId):departmentId!==undefined)) {res.status(400).json({error:{code:'INVALID_SUPERVISION_QUERY'}});return;}
    const token=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(req.get('authorization')??'')?.[1];
    if(!token||token.length>8192){res.status(401).json({error:{code:'AUTHENTICATION_REQUIRED'}});return;}
    const permission=permissions[kind];
    try {
      const upstream=await fetch(`${config.baseUrl}/internal/s2/catalog/authorize`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(config.timeoutMs),headers:{'Content-Type':'application/json','Authorization':`Bearer ${token}`,'X-SHMS-Service-Key':config.sharedKey},body:JSON.stringify({permission,...(kind==='department'?{departmentId}:{})})});
      if(upstream.status===401||upstream.status===403){res.status(upstream.status).json({error:{code:upstream.status===403?'FORBIDDEN':'AUTHENTICATION_REQUIRED'}});return;}
      if(!upstream.ok||!upstream.headers.get('content-type')?.includes('application/json'))throw Error('IAM_UNAVAILABLE');
      const reader=upstream.body?.getReader();if(!reader)throw Error('INVALID_IAM_DECISION');
      const chunks:Uint8Array[]=[];let size=0;
      try{for(;;){const next=await reader.read();if(next.done)break;size+=next.value.byteLength;if(size>8192){await reader.cancel();throw Error('IAM_RESPONSE_TOO_LARGE');}chunks.push(next.value);}}finally{reader.releaseLock();}
      const data:unknown=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if(!obj(data)||!obj(data.data))throw Error('INVALID_IAM_DECISION');
      const actor=data.data;
      if(actor.contractVersion!==1||actor.allowed!==true||actor.permission!==permission||!id(actor.facilityId)||!id(actor.staffId)||!id(actor.accountId)||actor.departmentId!==departmentId)throw Error('INVALID_IAM_DECISION');
      if(kind==='department'&&actor.jobType!=='DOCTOR'||kind==='nursing'&&actor.jobType!=='NURSE'||kind==='reception'&&!['RECEPTIONIST','MANAGER'].includes(String(actor.jobType)))throw Error('INVALID_IAM_DECISION');
      const db=connection.db;if(!db||db.databaseName!=='shms_access')throw Error('STORAGE_UNAVAILABLE');
      const facilityId=new Types.ObjectId(actor.facilityId);
      const facility=await db.collection('facilities').findOne({_id:facilityId,status:'ACTIVE'},{projection:{name:1},maxTimeMS:3000});
      if(!facility){res.status(404).json({error:{code:'FACILITY_NOT_AVAILABLE'}});return;}
      let name=String(facility.name);
      if(kind==='department'){
        const dept=await db.collection('departments').findOne({_id:new Types.ObjectId(String(departmentId)),facilityId,status:'ACTIVE'},{projection:{name:1},maxTimeMS:3000});
        if(!dept){res.status(404).json({error:{code:'DEPARTMENT_NOT_AVAILABLE'}});return;}name=String(dept.name);
      }
      const match=supervisionFilter(kind,facilityId,date,kind==='department'?new Types.ObjectId(String(departmentId)):undefined);
      // Aggregate only. No patient identities, medical content, prices or cross-department data.
      const counts=await db.collection('visits').aggregate<{_id:string;count:number}>([{$match:match},{$group:{_id:'$status',count:{$sum:1}}},{$sort:{_id:1}},{$limit:32}],{maxTimeMS:3000}).toArray();
      res.json({data:{kind,facilityId:actor.facilityId,departmentId:departmentId??null,name,date,observedAt:new Date().toISOString(),counts:counts.map(c=>({status:c._id,count:c.count}))}});
    } catch {res.status(503).json({error:{code:'SUPERVISION_UNAVAILABLE',message:'Chưa thể xác minh quyền hoặc dữ liệu'}});}
  });
  return router;
}
