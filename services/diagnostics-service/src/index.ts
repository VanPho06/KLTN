import 'dotenv/config';
import {connect,close} from './infrastructure/database/mongodb/connection.js';
import {assertStorage} from './infrastructure/database/mongodb/storage.js';
import {createContainer} from './main/container.js';
import {createApp} from './presentation/http/create-app.js';
async function main(){
 const port=Number(process.env.PORT??3004);
 if(!Number.isSafeInteger(port)||port<1||port>65535)throw new Error('INVALID_PORT');
 await connect();await assertStorage();
 const container=createContainer();
 const server=createApp(container).listen(port,'127.0.0.1',()=>console.log(`S4_READY http://127.0.0.1:${port}`));
 const shutdown=()=>server.close(()=>{void close();});
 process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
}
main().catch(e=>{console.error('S4_START_FAILED',{name:e instanceof Error?e.name:'Unknown',message:e instanceof Error?e.message:''});process.exitCode=1;});
