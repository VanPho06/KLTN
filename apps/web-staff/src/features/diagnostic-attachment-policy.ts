export type AttachmentMime = 'application/pdf' | 'image/png' | 'image/jpeg';
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const extensions: Record<AttachmentMime,string> = {'application/pdf':'.pdf','image/png':'.png','image/jpeg':'.jpg'};
export function attachmentMime(raw: string): AttachmentMime {
 const mime=raw.split(';')[0].trim().toLowerCase();
 if(mime==='application/pdf'||mime==='image/png'||mime==='image/jpeg')return mime;
 throw new Error('Định dạng tệp kết quả không được hỗ trợ (chỉ PDF, PNG, JPEG).');
}
export async function validateAttachment(blob:Blob):Promise<{blob:Blob;mime:AttachmentMime}> {
 if(!blob.size||blob.size>MAX_ATTACHMENT_BYTES)throw new Error('Tệp kết quả rỗng hoặc vượt quá 8 MiB.');
 const mime=attachmentMime(blob.type), bytes=new Uint8Array(await blob.slice(0,8).arrayBuffer());
 const signature=mime==='application/pdf'?[37,80,68,70,45]:mime==='image/png'?[137,80,78,71,13,10,26,10]:[255,216,255];
 if(!signature.every((n,i)=>bytes[i]===n))throw new Error('Nội dung tệp không khớp định dạng PDF/PNG/JPEG.');
 return {blob:blob.type===mime?blob:new Blob([blob],{type:mime}),mime};
}
export function attachmentFilename(id:string,mime:AttachmentMime){
 if(!/^[a-f0-9]{24}$/i.test(id))throw new Error('ID tệp kết quả không hợp lệ.');
 return 'CLS-'+id+extensions[mime];
}
export async function attachmentHttpError(status:number,data:unknown):Promise<string>{
 let value:unknown=data;
 if(data instanceof Blob){
  if(data.size>65536)return `HTTP ${status}: Không thể tải tệp kết quả.`;
  try{value=JSON.parse(await data.text());}catch{return `HTTP ${status}: Không thể tải tệp kết quả.`;}
 }
 if(value&&typeof value==='object'&&'error' in value){
  const e=value.error;
  if(e&&typeof e==='object'){
   const code='code' in e&&typeof e.code==='string'?e.code.slice(0,100):`HTTP ${status}`;
   const message='message' in e&&typeof e.message==='string'?e.message.slice(0,500):'Không thể tải tệp kết quả.';
   return `${code}: ${message}`;
  }
 }
 return `HTTP ${status}: Không thể tải tệp kết quả.`;
}
