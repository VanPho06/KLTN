import type {Actor} from '../dto/actor.dto.js';
import {fail} from '../../domain/errors.js';
import type {AiEvidenceRepository} from '../ports/repositories.js';
export class ReadDiagnosticEvidenceUseCase {
 constructor(private readonly repo:AiEvidenceRepository){}
 execute(actor:Actor,date:unknown){if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))
  fail('INVALID_QUERY','serviceDate không hợp lệ',400);return this.repo.read(actor,date);}
}
