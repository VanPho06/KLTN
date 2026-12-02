export interface DiagnosticPriceCheck { check(facilityId:string, serviceIds:readonly string[]):Promise<void>; }
