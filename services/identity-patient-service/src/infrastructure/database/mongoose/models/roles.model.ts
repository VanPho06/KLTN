import {Schema, model} from 'mongoose';
import {isPermissionCode} from "../../../../domain/authorization/permission-registry.js"
const rolesSchema = new Schema({
    facilityId:{type: Schema.Types.ObjectId, default: null},
    roleCode: {type: String, required: true, trim: true},
    name:{type:String, required: true, trim: true},
    description:{type:String, default: null, trim: true},
    status:{type:String, default: 'ACTIVE', enum:["ACTIVE", "INACTIVE"]},
    systemRole:{type:Boolean, default: false, required: true},
    permissionsCode:{type:[String], default: [],
        validate: [{validator:(values: unknown) => Array.isArray(values) && values.every(isPermissionCode), message: "Danh sách chứa mã quyền không có trong permission registry"
            
        },
    {
        validator: (values: unknown) => Array.isArray(values) && new Set(values).size == values.length,message:"Danh sách quyền không được có mã trùng nhau"

    }]
    }}, {
    collection: 'roles',
    timestamps: true,
    versionKey: 'version',
    optimisticConcurrency: true,
    strict: 'throw',
  }
);
rolesSchema.index({ facilityId: 1, roleCode: 1 }, { unique: true });
rolesSchema.index({ facilityId: 1, status: 1 });

export const RoleModel = model('Role', rolesSchema);