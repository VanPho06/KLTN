export interface OutboxLease {id:string;token:string;attempts:number;event:unknown;}
export interface OutboxRepository {
 claim():Promise<OutboxLease|null>;
 published(lease:OutboxLease):Promise<void>;
 failed(lease:OutboxLease,reason:string):Promise<void>;
}
export interface OutboxPublisher {publish(event:unknown):Promise<void>;}
