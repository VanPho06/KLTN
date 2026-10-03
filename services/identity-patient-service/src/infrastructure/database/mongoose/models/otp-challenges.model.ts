import {Schema, model} from 'mongoose';

const OtpChallengeSchema = new Schema({
    accountId: {type: Schema.Types.ObjectId,required: true,immutable: true,},
    targetType : {type:String, required:true, enum:['EMAIL','PHONE']},
    targetNormalized : {type:String, required:true},
    purpose : {type:String, required:true, enum:['VERIFY_ACCOUNT','RESET_PASSWORD','LOGIN_CHALLENGE']},
    codeHash : {type:String, required:true, minlength: 64,maxlength: 64, match: /^[a-f0-9]{64}$/i, select: false,},
    attempts : {type:Number, required:true, default:0, validate: {
        validator: function(value:number) {
            return Number.isSafeInteger(value) && value >= 0;
        }, message: 'Số lần thử phải là số nguyên không âm'
    }},
    maxAttempts : {type:Number, required:true, default:5, validate: {
        validator: (value: number) => Number.isSafeInteger(value) && value >= 1,
        message: 'Số lần nhập sai tối đa phải lớn hơn 0',
      },},
    expiresAt : {type:Date, required:true},
    usedAt : {type:Date, default:null},

}, {timestamps:{ createdAt: true, updatedAt: false,}, collection:'otp_challenges',versionKey: false,strict: 'throw'});

OtpChallengeSchema.pre('validate', function () {
   
    if(this.maxAttempts < this.attempts) {
        this.invalidate('attempts', 'Số lần nhập sai không được lớn hơn số lần được thử');
    }
});
OtpChallengeSchema.index({targetNormalized:1, purpose:1, createdAt:-1});
OtpChallengeSchema.index({expiresAt:1},{
    expireAfterSeconds: 0,
    name: 'otp_expires_at_ttl',
  },);

export const OtpChallengeModel = model('OtpChallenge', OtpChallengeSchema);