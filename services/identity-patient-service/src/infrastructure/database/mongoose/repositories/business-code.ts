import type { mongo, Types } from 'mongoose';
type Db = mongo.Db;
type ObjectId = Types.ObjectId;
export function codeNumber(code: unknown, prefix: string): number {
  if (typeof code !== 'string' || !/^[A-Z]{2,8}$/.test(prefix)) return 0;
  const m = new RegExp(`^${prefix}-([0-9]{6})$`).exec(code);
  return m ? Number(m[1]) : 0;
}
export function formatBusinessCode(prefix: string, sequence: number): string {
  if (!/^[A-Z]{2,8}$/.test(prefix) || !Number.isSafeInteger(sequence) || sequence < 1 || sequence > 999999) throw new Error('BUSINESS_CODE_LIMIT');
  return `${prefix}-${String(sequence).padStart(6,'0')}`;
}
/** Reserve a number in the owning DB. Gaps after failures are intentional. Existing codes are never changed. */
export async function reserveBusinessCode(db: Db, facilityId: ObjectId, collection: string, field: string, prefix: string): Promise<string> {
  if (!/^[A-Z]{2,8}$/.test(prefix) || !/^[a-z_]+$/.test(collection) || !/^[a-zA-Z]+$/.test(field)) throw new Error('BUSINESS_CODE_CONFIG');
  const key = `${facilityId.toHexString()}:${collection}`;
  const counters = db.collection<{_id:string;sequence:number}>('code_counters');
  // Fixed-width decimal codes sort lexically, even among inactive records.
  const top = await db.collection(collection).findOne({facilityId,[field]:{$regex:`^${prefix}-[0-9]{6}$`}},{sort:{[field]:-1},projection:{[field]:1},maxTimeMS:5000});
  const floor = codeNumber(top?.[field], prefix);
  // First-use upserts can race. $max never rolls an existing counter backward.
  for (let attempt=0; ; attempt++) {
    try { await counters.updateOne({_id:key},{$max:{sequence:floor}},{upsert:true,writeConcern:{w:'majority'}}); break; }
    catch (error) { if (attempt>=4 || !(typeof error==='object' && error!==null && 'code' in error && error.code===11000)) throw error; }
  }
  const row = await counters.findOneAndUpdate({_id:key,sequence:{$gte:0,$lt:999999}},{$inc:{sequence:1}},{returnDocument:'after',includeResultMetadata:false,writeConcern:{w:'majority'}});
  if (!row) throw new Error('BUSINESS_CODE_LIMIT');
  return formatBusinessCode(prefix, row.sequence);
}
