export function validServiceDate(v:unknown):v is string {
 if(typeof v!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(v))return false;
 const d=new Date(v+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;
}
export function supervisionFilter<T>(kind:'department'|'reception'|'nursing',facilityId:T,date:string,departmentId?:T){
 if(!validServiceDate(date)||!facilityId||(kind==='department'?!departmentId:departmentId!==undefined))throw Error('INVALID_SUPERVISION_SCOPE');
 return {facilityId,serviceDate:date,...(kind==='department'?{'assignment.departmentId':departmentId}:{}),...(kind==='nursing'?{status:{$in:['WAITING','IN_EXAMINATION']}}:{})};
}
