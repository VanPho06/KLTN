import 'dotenv/config';
import {assertClosureWriteOpen,changeClosureGate,type ClosureIdentity} from '../../visit-closure-gate.js';
import { MongoClient, ObjectId, type Db, type ClientSession, type Document, type Collection } from 'mongodb';
import { createHash } from 'node:crypto';
import { DiagnosticError } from '../../../domain/errors.js';
import { identifier, integer, object, text, isoUtc, keys } from '../../../domain/policies.js';
import type {Actor} from '../../../application/dto/actor.dto.js';
export { DiagnosticError as AppError } from '../../../domain/errors.js';
export { integer as int, object as obj, text as str, keys as only } from '../../../domain/policies.js';
export const stamp = (v:unknown,n:string) => new Date(isoUtc(v,n));
export const oid = (v: unknown, field?:string) => new ObjectId(identifier(v,field));
export const objectId = (v:string)=> new ObjectId(identifier(v));
export const hex = (v:ObjectId|string|undefined|null):string|null => v instanceof ObjectId ? v.toHexString() : v??null;
export const hash = (v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export type D = Record<string, any>; // BSON driver boundary only; domain/application use typed DTOs.
export const N=(s:string)=>objectId(s);
export const now=()=>new Date();
export const projection={_id:0};
export const isType=(v:unknown):v is 'LAB'|'IMAGING' =>v==='LAB'||v==='IMAGING';
let client: MongoClient|undefined;
let database: Db|undefined;
export async function connect():Promise<Db>{
  if(database)return database;
  const uri=process.env.MONGODB_URI;
  if(!uri)throw new Error('S4_MONGODB_URI_REQUIRED');
  client=new MongoClient(uri,{serverSelectionTimeoutMS:5000});
  await client.connect();database=client.db();
  if(database.databaseName!=='shms_diagnostics'){
    await client.close();database=undefined;client=undefined;
    throw new Error('S4_MUST_USE_shms_diagnostics');
  }
  await database.command({ping:1});return database;
}
export function db():Db{if(!database)throw new Error('S4_DB_NOT_CONNECTED');return database;}
export const col = <T extends Document = D>(
  name: string
): Collection<T> => db().collection<T>(name);
export const scope=(a:Actor)=>({facilityId:N(a.facilityId)});
export function requireRow<T>(row:T|null,code='NOT_FOUND'):T{
 if(!row)throw new DiagnosticError(code,'Không tìm thấy dữ liệu trong cơ sở',404);return row;
}
export async function transaction<T>(
  fn: (s: ClientSession) => Promise<T>, evidenceReadOnly=false
): Promise<T> {
  if (!client) {
    throw new Error('S4_DB_NOT_CONNECTED');
  }

  const session = client.startSession();

  try {
    return await session.withTransaction(
      async () => {if(!evidenceReadOnly)await assertClosureWriteOpen(db(),session);return fn(session);},
      {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary'
      }
    );
  } finally {
    await session.endSession();
  }
}
export async function changeDiagnosticsClosureGate(b:ClosureIdentity,action:'acquire'|'release'){if(!client)throw Error('S4_DB_NOT_CONNECTED');return changeClosureGate(client,db(),b,action);}
export async function audit(s:ClientSession,a:Actor,action:string,targetId:string,metadata:Record<string,unknown>={}){
 await col('audit_events').insertOne({ _id:new ObjectId(),facilityId:N(a.facilityId),actorId:N(a.accountId),staffId:N(a.staffId),action,targetId,metadata,occurredAt:now()},{session:s});
}
export async function close(){await client?.close();client=undefined;database=undefined;}
