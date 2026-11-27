import 'dotenv/config';
import { connectBilling, createIndexes } from '../../infrastructure/database/mongodb/connection.js';
const uri = process.env.MONGODB_URI;
if (!uri)
    throw Error('Thiếu MONGODB_URI');
const { client, db } = await connectBilling(uri);
try {
    await createIndexes(db);
    console.log('S6_INDEXES_READY');
}
finally {
    await client.close();
}
