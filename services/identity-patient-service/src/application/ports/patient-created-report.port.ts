export interface PatientCreatedReportRepository{count(facilityId:string,from:Date,to:Date):Promise<number>}
