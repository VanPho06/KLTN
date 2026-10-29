import { Schema,type SchemaTypeOptions } from 'mongoose';
export function catalogSchemaOptions(collection: string) {
  return {
    collection, timestamps: true, versionKey: 'version',
    optimisticConcurrency: true, strict: 'throw' as const,
    autoIndex: false, autoCreate: false, bufferCommands: false,
  };
}
// Khớp trường version Int32 của Data Dictionary.
export function versionField(): SchemaTypeOptions<number> {
  // Mongoose 9.10.1 cast Int32 thành JS number nhưng typings number chưa liệt kê Int32.
  // Chỉ chuyển kiểu ở định nghĩa này; giữ schema Int32 và kiểm tra giá trị thực lúc chạy.
  return { type: Schema.Types.Int32, required: true, default: 0,
    validate: { validator: (value: number) => Number.isSafeInteger(value) && value >= 0,
      message: 'version phải là số nguyên không âm' },
  } as unknown as SchemaTypeOptions<number>;
}
