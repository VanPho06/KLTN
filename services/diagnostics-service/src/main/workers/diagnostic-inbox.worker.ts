import 'dotenv/config';
import {openBroker,rabbitUrl} from '@shms/clinical-events/rabbit';
import {connect,close} from '../../infrastructure/database/mongodb/connection.js';
import {assertStorage} from '../../infrastructure/database/mongodb/storage.js';
import {createContainer} from '../container.js';
import {consumeOrders} from '../../infrastructure/messaging/rabbit-diagnostics.adapter.js';
async function main(){await connect();await assertStorage();
 const b=await openBroker(rabbitUrl(process.env));
 try{await consumeOrders(b,createContainer().orders);await new Promise<void>(()=>{});}
 finally{await b.connection.close().catch(()=>{});await close();}
}
main().catch(e=>{console.error('S4_INBOX_FAILED',e instanceof Error?e.name:'Unknown');process.exitCode=1;});
