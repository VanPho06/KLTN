import mongoose from 'mongoose';
export async function connectClinicalDatabase(uri:string){
  await mongoose.connect(uri,{serverSelectionTimeoutMS:5000,autoCreate:false,autoIndex:false});
  if(mongoose.connection.db?.databaseName!=='shms_clinical'){
    await mongoose.disconnect();throw new Error('S3 phải sử dụng database shms_clinical');
  }
}
