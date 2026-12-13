import type {BillingStore} from '../application/ports/store.port.js';
import {HttpPatientHistoryDirectory} from '../infrastructure/http/http-patient-history-directory.js';
import {MongoPatientHistoryRepository} from '../infrastructure/database/mongodb/repositories/mongo-patient-history.repository.js';
import {PatientHistoryUseCase} from '../application/usecases/patient-history.use-case.js';
import {createPatientHistoryRouter} from '../presentation/http/patient-history.routes.js';
export function createPatientHistoryModule(store?:BillingStore){return createPatientHistoryRouter(new PatientHistoryUseCase(new HttpPatientHistoryDirectory('s6'),new MongoPatientHistoryRepository(store)),[{path:'/invoices',kind:'invoices',page:true,visit:true},{path:'/invoices/:id',kind:'invoices'},{path:'/invoices/:id/payments',kind:'payments',page:true},{path:'/invoices/:id/refunds',kind:'refunds',page:true},{path:'/receipts/:id',kind:'receipts'}]);}
