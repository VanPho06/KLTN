import type { ClientSession, mongo } from 'mongoose';
import type { QueueEntryRecord } from '../models/queue-entry.model.js';
/** Only a committed S2 pause event can distinguish a previous room session from corruption. */
export async function wasPausedForResults(db:mongo.Db,session:ClientSession,e:QueueEntryRecord){
  return e.status==='DONE'&&!e.active&&!e.serving&&!!await db.collection('queue_events').findOne({facilityId:e.facilityId,queueEntryId:e._id,eventType:'PAUSED_FOR_RESULTS','metadata.visitStatusAfter':'WAITING_RESULTS','metadata.afterVersion':e.version},{session,maxTimeMS:2000});
}
