import 'dotenv/config';
import {loadConfig} from './infrastructure/config.js';
import {connect,createIndexes} from './infrastructure/mongo.js';
const {client,db}=await connect(loadConfig().uri);try{await createIndexes(db);console.log('S5_INDEXES_READY');}finally{await client.close();}
