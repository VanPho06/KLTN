import type {OutboxPublisher,OutboxRepository} from '../ports/outbox.port.js';
export class PublishDiagnosticOutboxUseCase {
 constructor(private readonly repo:OutboxRepository,private readonly publisher:OutboxPublisher){}
 async execute():Promise<'IDLE'|'PUBLISHED'|'RETRY'> {
  const lease=await this.repo.claim();if(!lease)return 'IDLE';
  try{await this.publisher.publish(lease.event);await this.repo.published(lease);return 'PUBLISHED';}
  catch(e){await this.repo.failed(lease,e instanceof Error?e.name:'Unknown');return 'RETRY';}
 }
}
