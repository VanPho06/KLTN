import type {Registration} from '../../domain/patient/booking-patient-registration.policy.js';
import type {PhoneVerificationSender} from './phone-verification-sender.js';
export type PortalStaff={accountId:string;staffId:string;facilityId:string};
export type SelfProfile={patientId:string;facilityId:string;patientCode:string;version:number;profile:Registration};
export type ProfileRequest={id:string;status:'PENDING'|'RESOLVED'|'REJECTED';expectedVersion:number;proposed:Registration;reason:string;createdAt:Date;decisionReason?:string;decidedAt?:Date};
export interface PatientSelfServiceRepository{
 profile(accountId:string):Promise<SelfProfile|null>;
 create(accountId:string,facilityId:string,p:Registration):Promise<SelfProfile>;
 issueLink(actor:PortalStaff,patientId:string,phone:string,expectedVersion:number):Promise<{code:string;expiresAt:Date}>;
 claim(accountId:string,code:string):Promise<SelfProfile>;
 request(accountId:string,p:Registration,expectedVersion:number,reason:string):Promise<ProfileRequest>;
 ownRequest(accountId:string):Promise<ProfileRequest|null>;
 staffRequest(actor:PortalStaff,patientId:string):Promise<ProfileRequest|null>;
 pendingRequests(actor:PortalStaff,page:number):Promise<{items:{patientId:string;patientCode:string;fullName:string;createdAt:Date}[];page:number;hasMore:boolean}>;
 decide(actor:PortalStaff,patientId:string,requestId:string,decision:'RESOLVED'|'REJECTED',reason:string):Promise<ProfileRequest>;
 changePassword(accountId:string,current:string,next:string):Promise<void>;
 beginReset(phone:string,challengeId:string,code:string,expiresAt:Date):Promise<boolean>;
 markResetSent(phone:string,challengeId:string):Promise<void>;
 completeReset(phone:string,challengeId:string,code:string,password:string):Promise<boolean>;
}
export interface ActiveFacilityDirectory { assertActive(facilityId:string):Promise<void> }
export type ResetSender=PhoneVerificationSender;
