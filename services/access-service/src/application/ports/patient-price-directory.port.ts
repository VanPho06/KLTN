export type PatientPrice={facilityId:string;serviceId:string;at:string;status:'OK'|'ZERO_PRICE'|'PRICE_NOT_FOUND'|'PRICE_AMBIGUOUS';price:number|null;currency:'VND'};
export interface PatientPriceDirectory{quote(facilityId:string,serviceId:string):Promise<PatientPrice>}
