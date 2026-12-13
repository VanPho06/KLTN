import {PatientSelfServiceUseCases} from '../application/usecases/patient-self-service.use-cases.js';
import {MongoPatientSelfServiceRepository} from '../infrastructure/database/mongoose/repositories/mongo-patient-self-service.repository.js';
import {HttpActiveFacilityDirectory} from '../infrastructure/http/http-active-facility-directory.js';
import {BcryptPasswordHasher} from '../infrastructure/security/bcrypt-password-hasher.js';
import {BcryptPasswordVerifier} from '../infrastructure/security/bcrypt-password-verifier.js';
import {EsmsPhoneVerificationSender} from '../infrastructure/messaging/esms-phone-verification-sender.js';
export function createPatientSelfServiceModule(){const url=process.env.PATIENT_PORTAL_ACCESS_BASE_URL?.trim()||'http://127.0.0.1:3002';const resetTemplate=process.env.ESMS_PASSWORD_RESET_TEMPLATE?.trim();const sender=process.env.ESMS_SANDBOX==='0'&&resetTemplate?new EsmsPhoneVerificationSender({apiKey:process.env.ESMS_API_KEY??'',secretKey:process.env.ESMS_SECRET_KEY??'',brandname:process.env.ESMS_BRANDNAME??'',messageTemplate:resetTemplate,isUnicode:process.env.ESMS_IS_UNICODE??'0',sandbox:'0'}):undefined;return new PatientSelfServiceUseCases(new MongoPatientSelfServiceRepository(new BcryptPasswordHasher(),new BcryptPasswordVerifier(),process.env.OTP_HASH_SECRET??''),new HttpActiveFacilityDirectory(url),sender);}
