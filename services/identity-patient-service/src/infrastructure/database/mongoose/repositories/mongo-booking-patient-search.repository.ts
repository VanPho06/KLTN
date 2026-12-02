import { Types, type Connection } from 'mongoose';
import { bookingPhoneHint, type BookingPatientSearchQuery } from '../../../../application/usecases/booking-patient-search-query.js';

export class MongoBookingPatientSearchRepository {
  constructor(private readonly connection: Connection) {}
  async search(facilityId: string, query: BookingPatientSearchQuery) {
    const db = this.connection.db;
    if (!db || db.databaseName !== 'shms_identity_patient') throw new Error('IAM database unavailable');
    const facility = new Types.ObjectId(facilityId);
    // All branches are literal substring queries, not client-supplied regex/operators.
    const conditions: Record<string, unknown>[] = [
      {patientCode: {$regex: query.codePattern, $options: 'i'}},
      {normalizedFullName: {$regex: query.namePattern}},
    ];
    if (query.id) conditions.push({_id: new Types.ObjectId(query.id)});
    else if (query.idPattern) conditions.push({$expr: {$regexMatch: {input: {$toString: '$_id'}, regex: query.idPattern}}});
    const pipeline: Record<string, unknown>[] = [{$match: {facilityId: facility, status: 'ACTIVE', mergedIntoId: null}}];
    if (query.phonePattern) {
      const phoneMatch = {$or: [{normalizedValue: {$regex: query.phonePattern}}, {normalizedValue: {$in: query.phones}}]};
      conditions.push({contacts: {$elemMatch: {type: 'PHONE', ...phoneMatch}}});
      // Join only from already scoped eligible profiles; never cap a global account search first.
      pipeline.push({$lookup: {from: 'user_accounts', localField: '_id', foreignField: 'patientId', pipeline: [
        {$match: {accountType: 'PATIENT', $or: [{phone: {$regex: query.phonePattern}}, {phone: {$in: query.phones}}]}},
        {$project: {_id: 0, phone: 1}}, {$limit: 1}
      ], as: 'matchedAccounts'}});
      conditions.push({'matchedAccounts.0': {$exists: true}});
    }
    pipeline.push({$match: {$or: conditions}}, {$sort: {normalizedFullName: 1, _id: 1}}, {$limit: 11},
      {$project: {_id: 1, patientCode: 1, fullName: 1, dateOfBirth: 1, contacts: 1, matchedAccounts: 1}});
    const rows = await db.collection('patients').aggregate(pipeline, {maxTimeMS: 3000}).toArray();
    return {items: rows.slice(0,10).map(row => {
      if (!(row._id instanceof Types.ObjectId) || typeof row.patientCode !== 'string' || typeof row.fullName !== 'string') throw new Error('Invalid patient storage');
      const contacts: {normalizedValue: string; isPrimary?: boolean}[] = (Array.isArray(row.contacts) ? row.contacts : []).filter(x=>x?.type==='PHONE' && typeof x.normalizedValue==='string');
      const matches = (value: string) => !!query.phoneFragment && (value.includes(query.phoneFragment) || query.phones.includes(value));
      const matching = contacts.find(c => matches(c.normalizedValue))?.normalizedValue;
      const accountPhone = row.matchedAccounts?.[0]?.phone;
      const fallback = contacts.find(c=>c.isPrimary)?.normalizedValue ?? contacts[0]?.normalizedValue;
      const phone = matching ?? (typeof accountPhone === 'string' ? accountPhone : fallback);
      return {patientId:row._id.toHexString(),patientCode:row.patientCode,fullName:row.fullName,dateOfBirth:row.dateOfBirth instanceof Date && Number.isFinite(row.dateOfBirth.getTime())?row.dateOfBirth.toISOString().slice(0,10):null,phoneHint:typeof phone==='string'?bookingPhoneHint(phone,query):null};
    }),hasMore:rows.length>10};
  }
}
