type DiagnosisRow={itemId:string;code:string|null;text:string;type:'PRIMARY'|'SECONDARY'};
const controls=/[\u0000-\u001f\u007f]/;
export const normalizeDiagnosisRows=<T extends DiagnosisRow>(rows:T[]):T[]=>rows.map(d=>({...d,itemId:d.itemId.toLowerCase(),code:d.code?.trim().toUpperCase()||null,text:d.text.trim()}));
export function diagnosisErrors(rows:DiagnosisRow[],reason:string):string[]{
 const errors:string[]=[];const codes=new Set<string>(),labels=new Set<string>();
 if(rows.length>50)errors.push('Tối đa 50 chẩn đoán.');
 if(rows.length&&rows.filter(x=>x.type==='PRIMARY').length!==1)errors.push('Phải có đúng một chẩn đoán chính.');
 if(reason.trim().length<3||reason.trim().length>500||controls.test(reason))errors.push('Lý do cập nhật cần 3–500 ký tự hợp lệ.');
 rows.forEach((x,i)=>{const label=`Chẩn đoán ${i+1}: `,code=x.code?.trim().toUpperCase()||null,text=x.text.trim();if(!text||text.length>500||controls.test(x.text))errors.push(label+'Nội dung cần 1–500 ký tự hợp lệ.');if(code&&!/^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$/.test(x.code!.trim()))errors.push(label+'Mã ICD không hợp lệ.');if(code){if(codes.has(code))errors.push(label+'Trùng mã ICD.');codes.add(code);}else{const k=text.toLocaleLowerCase('vi').replace(/\s+/g,' ');if(labels.has(k))errors.push(label+'Trùng nội dung không mã.');labels.add(k);}});return errors;
}
