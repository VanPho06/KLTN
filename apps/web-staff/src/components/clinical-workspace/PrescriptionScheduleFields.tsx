import {useEffect,useState} from 'react';
import {Field} from '../UI';
import type {PrescriptionItem} from '../../features/clinical-api';
import {fixedCount,fixedFrequency,fixedQuantity,rxFormError} from '../../features/prescription-schedule-policy';
export function PrescriptionScheduleFields({item,unit,disabled,onChange}:{item:PrescriptionItem;unit?:string;disabled:boolean;onChange:(patch:Partial<PrescriptionItem>)=>void}){
 const count=fixedCount(item.frequency),fixed=count!==null;
 const patch=(p:Partial<PrescriptionItem>)=>{const n={...item,...p};const c=fixedCount(n.frequency);if(c!==null)p={...p,prescribedQuantity:fixedQuantity(n.dose,c,n.durationDays,n.timesOfDay)??''};onChange(p);};
 const [timeText,setTimeText]=useState(item.timesOfDay.join(', '));
 const parseTimes=(v:string)=>v.split(',').map(x=>x.trim()).filter(Boolean);
 useEffect(()=>{if(JSON.stringify(parseTimes(timeText))!==JSON.stringify(item.timesOfDay))setTimeText(item.timesOfDay.join(', '));},[item.timesOfDay]);
 const error=rxFormError(item);
 return <fieldset disabled={disabled} className="sm:col-span-2 lg:col-span-4 min-w-0 space-y-3">
 <div className="rounded-lg border p-3 space-y-2"><Field label="Chế độ kê đơn"><select className="field" value={fixed?'fixed':'manual'} onChange={e=>{if(e.target.value==='fixed'){if(!unit||!window.confirm(`Chỉ dùng lịch cố định khi liều mỗi lần được nhập theo đơn vị cấp phát ${unit} và dùng đều hằng ngày. Chuyển chế độ?`))return;patch({frequency:fixedFrequency(item.timesOfDay.length||1)});}else onChange({frequency:'Đặc biệt: ',prescribedQuantity:''});}}><option value="manual">Đặc biệt / nhập số lượng thủ công</option><option value="fixed" disabled={!unit}>Liều cố định theo lịch</option></select></Field><p className="muted">Đơn vị cấp phát: {unit??'Chưa xác định'}. Không tự quy đổi mg, ml, viên hoặc hộp. Lịch đặc biệt do bác sĩ xác định số lượng; ghi chi tiết lịch thay đổi trong hướng dẫn.</p></div>
 <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3"><Field label={`Liều mỗi lần${unit?' ('+unit+')':''}`} required><input className="field" inputMode="decimal" value={item.dose} onChange={e=>patch({dose:e.target.value})}/></Field>
 {fixed?<Field label="Số lần/ngày" required><select className="field" value={count} onChange={e=>patch({frequency:fixedFrequency(Number(e.target.value))})}>{Array.from({length:24},(_,i)=><option key={i+1} value={i+1}>{i+1} lần/ngày</option>)}</select></Field>:<Field label="Tần suất / chế độ dùng" required><input className="field" value={item.frequency.startsWith('Đặc biệt: ')?item.frequency.slice('Đặc biệt: '.length):item.frequency} maxLength={185} onChange={e=>onChange({frequency:'Đặc biệt: '+e.target.value})} placeholder="Nhập lịch sử dụng theo chỉ định"/></Field>}
 <Field label="Số ngày" required><input className="field" type="number" min={1} max={365} step={1} value={item.durationDays||''} onChange={e=>patch({durationDays:Number(e.target.value)})}/></Field>
 <Field label={`Tổng số lượng${unit?' ('+unit+')':''}`} required><input className="field" inputMode="decimal" readOnly={fixed} value={item.prescribedQuantity} onChange={e=>onChange({prescribedQuantity:e.target.value})}/></Field></div>
 <Field label={`Giờ dùng (HH:mm, cách nhau bằng dấu phẩy)${fixed?' – '+count+' mốc':''}`}><input className="field" value={timeText} onChange={e=>{setTimeText(e.target.value);patch({timesOfDay:parseTimes(e.target.value)});}} onBlur={()=>setTimeText(item.timesOfDay.join(', '))} placeholder="08:00, 20:00"/></Field>
 <div className="flex flex-wrap gap-2">{[['Sáng','08:00'],['Trưa','12:00'],['Chiều','16:00'],['Tối','20:00']].map(([label,time])=><button type="button" key={time} aria-pressed={item.timesOfDay.includes(time)} className={item.timesOfDay.includes(time)?'btn-primary':'btn-soft'} onClick={()=>patch({timesOfDay:item.timesOfDay.includes(time)?item.timesOfDay.filter(x=>x!==time):[...item.timesOfDay,time].sort()})}>{label} {time}</button>)}</div>
 {fixed&&<p className="text-sm">Liều × số lần/ngày × số ngày = <b>{item.prescribedQuantity||'—'} {unit??''}</b>. Bác sĩ kiểm tra trước khi lưu.</p>}{error&&<p role="alert" className="text-sm text-rose-700">{error}</p>}
 </fieldset>;
}
