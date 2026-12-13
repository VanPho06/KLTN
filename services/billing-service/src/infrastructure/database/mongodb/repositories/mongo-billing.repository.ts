import { ObjectId, type Db, type MongoClient, type ClientSession, type Filter, type Document, type WithoutId, type OptionalUnlessRequiredId } from 'mongodb';
import { check, BillingError } from '../../../../domain/errors.js';
import {assertClosureWriteOpen,changeClosureGate,type ClosureIdentity} from '../../../visit-closure-gate.js';
import {hasCancellationFence,handleVisitCancellation,type CancellationAction,type CancellationIdentity} from '../../../visit-cancellation.js';
import type { BillingSession, BillingStore, Tables, Table, ListOptions } from '../../../../application/ports/store.port.js';
import type { BillingDocument, FacilityGuardDocument } from '../models/documents.js';
import { fromDocument, toDocument, toFilter } from '../mappers/bson.mapper.js';
class MongoBillingSession implements BillingSession {
    constructor(private readonly db: Db, private readonly facilityId: string, private readonly session: ClientSession, private readonly writable: boolean) { }
    private collection<K extends Table>(table: K) { return this.db.collection<BillingDocument<K>>(table); }
    private scope<K extends Table>(where: Document): Filter<BillingDocument<K>> { return { ...where, facilityId: new ObjectId(this.facilityId) } as unknown as Filter<BillingDocument<K>>; }
    async get<K extends Table>(table: K, id: string): Promise<Tables[K] | null> { const row = await this.collection(table).findOne(this.scope<K>({ _id: new ObjectId(id) }), { session: this.session }); return row ? fromDocument<K>(table, row) : null; }
    async find<K extends Table>(table: K, where: Partial<Tables[K]>, o: ListOptions): Promise<Tables[K][]> { const filter = toFilter<K>(where); if(o.patientVisibleInvoices){check(!this.writable&&table==='invoices'&&typeof (where as Partial<Tables['invoices']>).patientId==='string','INVALID_FILTER');filter.status={$in:['ISSUED','PARTIALLY_PAID','PAID','CANCELLED']};filter.issuedAt={$type:'date'};} if (o.diagnosticVisitId !== undefined) {
        check(table === 'inbox_events' && /^[a-f0-9]{24}$/.test(o.diagnosticVisitId), 'INVALID_FILTER');
        // batch is stored as transport JSON, not ObjectId. Facility scope is enforced below.
        filter['batch.visitId'] = o.diagnosticVisitId;
        filter['batch.sourceType'] = 'DIAGNOSTIC';
    } if (o.dateField && (o.from || o.to)) {
        filter[o.dateField] = { ...(o.from ? { $gte: new Date(o.from) } : {}), ...(o.to ? { $lt: new Date(o.to) } : {}) };
    } const rows = await this.collection(table).find(this.scope<K>(filter), { session: this.session }).sort({ createdAt: o.ascending ? 1 : -1, _id: o.ascending ? 1 : -1 }).skip(o.offset ?? 0).limit(o.limit).toArray(); return rows.map(d => fromDocument<K>(table, d)); }
    async insert<K extends Table>(table: K, row: Tables[K]): Promise<void> { check(this.writable && row.facilityId === this.facilityId, 'WRITE_SCOPE_VIOLATION'); const visitId=table==='inbox_events'?(row as Tables['inbox_events']).batch.visitId:('visitId' in row?row.visitId:null);if(typeof visitId==='string')check(!await hasCancellationFence(this.db,this.session,this.facilityId,visitId),'VISIT_CANCELLED','Lượt khám đã hủy',409); await this.collection(table).insertOne(toDocument<K>(table, row) as OptionalUnlessRequiredId<BillingDocument<K>>, { session: this.session }); }
    async replace<K extends Table>(table: K, row: Tables[K], expectedVersion: number): Promise<void> { check(this.writable && row.facilityId === this.facilityId && row.version === expectedVersion + 1, 'WRITE_SCOPE_VIOLATION'); const { _id: ignoredId, ...d } = toDocument<K>(table, row); const result = await this.collection(table).replaceOne(this.scope<K>({ _id: new ObjectId(row.id), version: expectedVersion }), d as WithoutId<BillingDocument<K>>, { session: this.session }); check(result.modifiedCount === 1, 'VERSION_CONFLICT', 'Dữ liệu thay đổi, tải lại'); }
}
export class MongoBillingStore implements BillingStore {
    constructor(private readonly client: MongoClient, private readonly db: Db) { }
    private async run<T>(facilityId: string, writable: boolean, fn: (s: BillingSession) => Promise<T>): Promise<T> { const session = this.client.startSession(); try {
        return await session.withTransaction(async () => { if (writable) {
            await assertClosureWriteOpen(this.db,session,facilityId);
            await this.db.collection<FacilityGuardDocument>('facility_write_guards').updateOne({ _id: new ObjectId(facilityId) }, { $inc: { version: 1 }, $set: { updatedAt: new Date() } }, { session, upsert: true });
        } return fn(new MongoBillingSession(this.db, facilityId, session, writable)); }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary', maxCommitTimeMS: 10000 });
    }
    catch (e) {
        if (typeof e === 'object' && e !== null && 'code' in e && e.code === 11000)
            throw new BillingError('DUPLICATE_OR_CONCURRENT_WRITE', 'Dữ liệu trùng hoặc đang được cập nhật, tải lại');
        throw e;
    }
    finally {
        await session.endSession();
    } }
    visitCancellation(action:CancellationAction,b:CancellationIdentity){return handleVisitCancellation(this.db,async fn=>{const s=this.client.startSession();try{return await s.withTransaction(()=>fn(s),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},readPreference:'primary',maxCommitTimeMS:5000});}finally{await s.endSession();}},b.facilityId,action,b);}
    changeVisitClosureGate(b:ClosureIdentity,action:'acquire'|'release'){return changeClosureGate(this.client,this.db,b,action,b.facilityId);}
    read<T>(facilityId: string, fn: (s: BillingSession) => Promise<T>): Promise<T> { return this.run(facilityId, false, fn); }
    write<T>(facilityId: string, fn: (s: BillingSession) => Promise<T>): Promise<T> { return this.run(facilityId, true, fn); }
}
// SHMS Cashier Workspace patch: v1
