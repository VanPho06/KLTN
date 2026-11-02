import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Types, type ClientSession, type Connection } from 'mongoose';
import type { QueueEntryRecord } from '../src/infrastructure/database/mongoose/models/queue-entry.model.js';
import {
  journeyHex, requiredJourneyObjectId, s2JourneyDatabase,
  readJourneyQueueDay, projectJourneyQueue,
} from '../src/infrastructure/database/mongoose/repositories/journey-s2-read.shared.js';

const F = new Types.ObjectId('aaaaaaaaaaaaaaaaaaaaaaaa');
const V = new Types.ObjectId('bbbbbbbbbbbbbbbbbbbbbbbb');
const D = new Types.ObjectId('cccccccccccccccccccccccc');
const R = new Types.ObjectId('dddddddddddddddddddddddd');
const day = '2026-11-02';
const session = {} as ClientSession;
const q = (id: string, ticketNumber: number, inServiceAt: Date | null) => ({
  _id: new Types.ObjectId(id), facilityId:F, serviceDate:day,
  visitId:V, roomId:R, doctorId:D, ticketNumber, status:'IN_SERVICE',
  active:true, version:1, inServiceAt,
}) as QueueEntryRecord;

function dbOf(rows: QueueEntryRecord[]) {
  const observed: { query?: unknown; sort?: unknown; limit?: number; session?: unknown } = {};
  const db = {
    databaseName:'shms_access',
    collection: (name:string) => {
      assert.equal(name,'queue_entries');
      return { find: (query:unknown, options: {session:ClientSession}) => {
        observed.query=query; observed.session=options.session;
        return {sort:(sort:Record<string,number>)=>{
          observed.sort=sort;
          return {limit:(limit:number)=>{
            observed.limit=limit;
            return {toArray:async()=>[...rows]
              .sort((a,b)=>sort.ticketNumber ? a.ticketNumber-b.ticketNumber || journeyHex(a._id).localeCompare(journeyHex(b._id))
                : journeyHex(a._id).localeCompare(journeyHex(b._id)))
              .slice(0,limit)};
          }};
        }};
      }};
    },
  } as unknown as NonNullable<Connection['db']>;
  return {db, observed};
}

test('D2 and D3.4a share scoped Queue reads but retain their own ordering',async()=>{
  const first=q('111111111111111111111111',9,null);
  const second=q('222222222222222222222222',2,new Date('2026-11-02T01:00:00Z'));
  const {db,observed}=dbOf([first,second]);
  const d2=await readJourneyQueueDay(db,session,F,day,1000,'ticket');
  assert.deepEqual(d2.map(r=>r.ticketNumber),[2,9]);
  assert.deepEqual(observed.query,{facilityId:F,serviceDate:day});
  assert.equal(observed.session,session);
  assert.equal(observed.limit,1001);
  const d34=await readJourneyQueueDay(db,session,F,day,1500,'id');
  assert.deepEqual(d34.map(r=>journeyHex(r._id)),[journeyHex(first._id),journeyHex(second._id)]);
  assert.equal(observed.limit,1501);
});

test('Queue read refuses truncated results instead of claiming a complete snapshot',async()=>{
  const {db}=dbOf([q('111111111111111111111111',1,null),q('222222222222222222222222',2,null)]);
  await assert.rejects(readJourneyQueueDay(db,session,F,day,1,'id'),
    (error:unknown)=>error instanceof Error && error.message.includes('Quá giới hạn snapshot Queue'));
});

test('Queue projection supplies D2 and D3.4a without patient identifiers',()=>{
  const row=q('111111111111111111111111',2,new Date('2026-11-02T01:00:00.000Z'));
  const mapped=projectJourneyQueue(row);
  assert.equal(mapped.roomId,journeyHex(R));
  assert.equal(mapped.ticketNumber,2);
  assert.equal(mapped.inServiceAt,'2026-11-02T01:00:00.000Z');
  assert.equal('patientId' in mapped,false);
  assert.equal(projectJourneyQueue(q('111111111111111111111111',2,null)).inServiceAt,null);
});

test('shared S2 database guard refuses cross-service database',()=>{
  const other={db:{databaseName:'shms_identity_patient'}} as unknown as Connection;
  assert.throws(()=>s2JourneyDatabase(other),/shms_access/);
  assert.equal(s2JourneyDatabase({db:{databaseName:'shms_access'}} as unknown as Connection).databaseName,'shms_access');
});

test('ObjectId is validated before projection',()=>{
  assert.equal(journeyHex(requiredJourneyObjectId(F,'facilityId')),journeyHex(F));
  assert.throws(()=>requiredJourneyObjectId('plain-string','facilityId'),/ObjectId/);
});
