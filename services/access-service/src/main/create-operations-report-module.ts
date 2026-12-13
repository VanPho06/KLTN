import type {Connection} from 'mongoose';
import {HttpCatalogAuthorization,type IamCatalogConfig} from '../infrastructure/iam/http-catalog-authorization.js';
import {HttpPatientPortalDirectory} from '../infrastructure/iam/http-patient-portal-directory.js';
import {MongoOperationsReportRepository} from '../infrastructure/database/mongoose/repositories/mongo-operations-report.repository.js';
import {OperationsReportUseCase} from '../application/usecases/operations-report.use-case.js';
import {createOperationsReportRouter} from '../presentation/http/operations-report.routes.js';
export function createOperationsReportModule(iam:IamCatalogConfig,c:Connection){return createOperationsReportRouter(new OperationsReportUseCase(new HttpCatalogAuthorization(iam),new MongoOperationsReportRepository(c),new HttpPatientPortalDirectory(iam)));}
