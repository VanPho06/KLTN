import {HttpPatientHistoryDirectory} from '../infrastructure/http/http-patient-history-directory.js';
import {MongoPatientHistoryRepository} from '../infrastructure/database/mongodb/repositories/mongo-patient-history.repository.js';
import {PatientHistoryUseCase} from '../application/usecases/patient-history.use-case.js';
import {createPatientHistoryRouter} from '../presentation/http/patient-history.routes.js';
export function createPatientHistoryModule(){return createPatientHistoryRouter(new PatientHistoryUseCase(new HttpPatientHistoryDirectory('s4'),new MongoPatientHistoryRepository()),[{path:'/tasks',kind:'tasks',page:true,visit:true},{path:'/tasks/:id',kind:'tasks'},{path:'/tasks/:id/attachments/:attachmentId',kind:'tasks',file:true}]);}
