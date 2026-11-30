import type {PrescribingDrug,PrescribingDrugCatalog} from '../../application/ports/prescribing-drug-catalog.port.js';
import {checkedPrescribingDrug} from '../../application/validation/prescription-catalog.js';
import {ClinicalError} from '../../application/errors/clinical.error.js';
export interface S5DrugCatalogConfig {baseUrl:string;sharedKey:string;}
export class HttpS5PrescribingDrugCatalog implements PrescribingDrugCatalog {
 constructor(private readonly config:S5DrugCatalogConfig){}
 private async call(facilityId:string,query:{q:string;limit:number}|{ids:readonly string[]}):Promise<PrescribingDrug[]>{try{const response=await fetch(this.config.baseUrl+'/internal/s3/prescribing-catalog',{method:'POST',headers:{'content-type':'application/json','x-shms-service-key':this.config.sharedKey},body:JSON.stringify({facilityId,query}),signal:AbortSignal.timeout(6000)});if(!response.ok)throw Error('Catalog unavailable');const {data}=await response.json();if(!Array.isArray(data)||data.length>('ids'in query?query.ids.length:query.limit))throw Error('Invalid catalog size');const rows=data.map(checkedPrescribingDrug);if(rows.some(d=>d.catalogSource!=='S5'||('ids'in query&&!query.ids.includes(d.id)))||new Set(rows.map(d=>d.id)).size!==rows.length)throw Error('Invalid catalog scope');return rows;}catch{throw new ClinicalError('DRUG_CATALOG_UNAVAILABLE','Danh mục thuốc S5 chưa sẵn sàng hoặc sai hợp đồng');}}
 search(facilityId:string,q:string,limit:number){return this.call(facilityId,{q,limit});}
 resolve(facilityId:string,ids:readonly string[]){const unique=[...new Set(ids)];return unique.length?this.call(facilityId,{ids:unique}):Promise.resolve([]);}
}
