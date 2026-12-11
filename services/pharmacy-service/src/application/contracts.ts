export const permissions=['pha.catalog.read','pha.catalog.manage','pha.inventory.read','pha.inventory.manage','pha.receipt.manage','pha.receipt.post','pha.cost.read','pha.reservation.read','pha.reservation.manage','pha.billing.manage','pha.dispense.manage'] as const;
export type Permission=typeof permissions[number];
export type Actor={facilityId:string;accountId:string;staffId:string};
export interface Authorization {authorize(token:string,permission:Permission):Promise<Actor>; displayReferences?(token:string,facilityId:string,patientIds:string[],staffIds:string[]):Promise<unknown>}
