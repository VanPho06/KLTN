import type {Connection} from 'mongoose';
import type {PatientDirectory} from '../application/ports/patient-portal.port.js';
import {PatientHistoryError,unavailable} from '../domain/patient-history.policy.js';
import {PatientHistoryUseCase} from '../application/usecases/patient-history.use-case.js';
import {MongoPatientHistoryRepository} from '../infrastructure/database/mongoose/repositories/mongo-patient-history.repository.js';
import {createPatientHistoryRouter} from '../presentation/http/patient-history.routes.js';
export function createPatientHistoryModule(connection:Connection,directory:PatientDirectory){
 const context=async(token:string)=>{try{return await directory.context(token);}catch(e){const code=e&&typeof e==='object'&&'code' in e?String(e.code):'';if(['INVALID_ACCESS_TOKEN','AUTHENTICATION_REQUIRED','ACCESS_TOKEN_EXPIRED'].includes(code))throw new PatientHistoryError(401,code,'Phiên đăng nhập không hợp lệ.');if(code==='FORBIDDEN')throw new PatientHistoryError(403,code,'Chỉ dành cho bệnh nhân.');if(code==='PATIENT_NOT_ELIGIBLE')throw new PatientHistoryError(422,'PATIENT_PROFILE_REQUIRED','Vui lòng hoàn thiện hồ sơ.');throw unavailable();}};
 return createPatientHistoryRouter(new PatientHistoryUseCase({context},new MongoPatientHistoryRepository(connection,directory)),[{path:'/visits',kind:'visits',page:true},{path:'/visits/:id',kind:'visits'}]);
}
