import type {Connection} from 'mongoose';
import {HttpPatientHistoryDirectory} from '../infrastructure/http/http-patient-history-directory.js';
import {MongoPatientHistoryRepository} from '../infrastructure/database/mongoose/mongo-patient-history.repository.js';
import {PatientHistoryUseCase} from '../application/usecases/patient-history.use-case.js';
import {createPatientHistoryRouter} from '../presentation/http/patient-history.routes.js';
export function createPatientHistoryModule(connection:Connection){return createPatientHistoryRouter(new PatientHistoryUseCase(new HttpPatientHistoryDirectory('s3'),new MongoPatientHistoryRepository(connection)),[{path:'/records',kind:'records',page:true,visit:true},{path:'/records/:id',kind:'records'},{path:'/prescriptions',kind:'prescriptions',page:true,visit:true},{path:'/prescriptions/:id',kind:'prescriptions'}]);}
