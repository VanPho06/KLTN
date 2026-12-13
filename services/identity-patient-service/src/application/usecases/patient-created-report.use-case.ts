import {createdReportRange} from '../../domain/patient/patient-created-report.policy.js';
import type {PatientCreatedReportRepository} from '../ports/patient-created-report.port.js';
export class PatientCreatedReportUseCase{constructor(private readonly repo:PatientCreatedReportRepository){}async execute(facilityId:string,raw:unknown){const q=createdReportRange(raw),count=await this.repo.count(facilityId,q.from,q.to);return {facilityId,start:q.start,end:q.end,count,observedAt:new Date().toISOString()};}}
