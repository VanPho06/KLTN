import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { seed, invoiceTotal, type State, type RoleKey, type Appointment, type QueueEntry, type Vital, type Exam, type LabOrder, type Prescription, type Staff, type Consultation } from './data';
const KEY='shms_staff_demo_v1';
type StoreApi={
  state:State; role:RoleKey; setRole:(role:RoleKey)=>void; toast:string; notify:(msg:string)=>void; reset:()=>void;
  addWalkIn:(name:string,phone:string,year:number,gender:'Nam'|'Nữ',service:string)=>void; addPrescription:(patientId:string,doctor:string,medicine:string,quantity:number)=>void;
  addAppointment:(a:Omit<Appointment,'id'>)=>void; appointmentStatus:(id:string,status:Appointment['status'])=>void; checkIn:(appointmentId:string)=>void;
  queueStatus:(id:string,status:QueueEntry['status'])=>void; reorderQueue:(id:string,reason:string)=>void;
  saveVital:(v:Vital)=>void; saveExam:(v:Exam)=>void;
  addLab:(patientId:string,service:string,doctor:string)=>void; labUpdate:(id:string,patch:Partial<LabOrder>)=>void;
  collect:(id:string,amount:number,method:string)=>void; dispense:(id:string)=>void;
  addStaff:(v:Omit<Staff,'id'|'accountStatus'|'staffStatus'>)=>void; toggleStaff:(id:string)=>void; assignRole:(id:string,role:string)=>void;
  updateConsultation:(id:string,patch:Partial<Consultation>)=>void; saveSettings:(values:State['settings'])=>void;
};
const StoreContext=createContext<StoreApi|null>(null);
function initialState():State { try { const raw=window.localStorage.getItem(KEY); return raw?JSON.parse(raw) as State:seed; } catch { return seed; } }
const randId=(prefix:string)=>prefix+Date.now().toString().slice(-8)+Math.random().toString(36).slice(-3).toUpperCase();
export function StoreProvider({children}:{children:ReactNode}){
  const [state,setState]=useState<State>(initialState);
  const [role,setRoleState]=useState<RoleKey>(()=> (sessionStorage.getItem('shms_demo_role') as RoleKey)||'ADMIN');
  const [toast,setToast]=useState('');
  useEffect(()=>{try{localStorage.setItem(KEY,JSON.stringify(state));}catch{}},[state]);
  useEffect(()=>{sessionStorage.setItem('shms_demo_role',role);},[role]);
  useEffect(()=>{if(!toast)return;const t=window.setTimeout(()=>setToast(''),3800);return()=>window.clearTimeout(t);},[toast]);
  const api=useMemo<StoreApi>(()=>({
    state,role,setRole:setRoleState,toast,notify:setToast,reset:()=>{setState(seed);setToast('Đã khôi phục dữ liệu demo.');},
    addWalkIn:(name,phone,year,gender,service)=>{setState(s=>{const newPatientId=randId('BN');const doctor=s.patients[0]?.doctor||'Chưa phân bác sĩ';const room=service+' · P.101';return {...s,patients:[{id:newPatientId,name,phone,year,gender,room,doctor},...s.patients],queue:[...s.queue,{id:randId('Q'),patientId:newPatientId,number:Math.max(0,...s.queue.map(q=>q.number))+1,room,doctor,priority:'Bình thường' as const,status:'Đang chờ' as const,checkedAt:new Date().toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit'})}]};});setToast('Đã tiếp nhận bệnh nhân vãng lai và cấp số chờ demo.');},
    addPrescription:(patientId,doctor,medicine,quantity)=>{setState(s=>({...s,prescriptions:[{id:randId('DT'),patientId,doctor,status:'Chờ cấp phát' as const,items:[{name:medicine,dose:'Theo chỉ định',qty:quantity,stock:100,note:'Theo đơn bác sĩ'}]},...s.prescriptions]}));setToast('Đã tạo đơn thuốc demo, chờ cấp phát.');},
    addAppointment:a=>{setState(s=>({...s,appointments:[{...a,id:randId('LH')},...s.appointments]}));setToast('Đã tạo lịch hẹn (demo).');},
    appointmentStatus:(id,status)=>{setState(s=>({...s,appointments:s.appointments.map(a=>a.id===id?{...a,status}:a)}));setToast('Đã cập nhật lịch hẹn.');},
    checkIn:appointmentId=>{const appt=state.appointments.find(a=>a.id===appointmentId);if(!appt)return;const exists=state.queue.some(q=>q.patientId===appt.patientId&&q.status!=='Hoàn tất');setState(s=>({...s,appointments:s.appointments.map(x=>x.id===appointmentId?{...x,status:'Đã check-in' as const}:x),queue:exists?s.queue:[...s.queue,{id:randId('Q'),patientId:appt.patientId,number:Math.max(0,...s.queue.map(q=>q.number))+1,room:s.patients.find(p=>p.id===appt.patientId)?.room??'Chưa phân phòng',doctor:appt.doctor,priority:'Bình thường' as const,status:'Đang chờ' as const,checkedAt:new Date().toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit'})}]}));setToast(exists?'Bệnh nhân đã có trong hàng chờ.':'Đã check-in và cấp số thứ tự demo.');},
    queueStatus:(id,status)=>{setState(s=>({...s,queue:s.queue.map(q=>q.id===id?{...q,status}:q)}));setToast('Đã cập nhật hàng chờ.');},
    reorderQueue:(id,reason)=>{if(!reason.trim()){setToast('Phải nhập lý do đổi thứ tự.');return;}setState(s=>({...s,queue:s.queue.map(q=>q.id===id?{...q,priority:'Ưu tiên cao' as const}:q)}));setToast('Đã ưu tiên bệnh nhân và ghi nhận lý do demo: '+reason);},
    saveVital:v=>{setState(s=>({...s,vitals:[...s.vitals.filter(x=>x.patientId!==v.patientId),v]}));setToast('Đã lưu dấu hiệu sinh tồn (demo).');},
    saveExam:v=>{setState(s=>({...s,exams:[...s.exams.filter(x=>x.patientId!==v.patientId),v]}));setToast('Đã lưu hồ sơ khám bệnh.');},
    addLab:(patientId,service,doctor)=>{setState(s=>{const item={label:service,category:'Cận lâm sàng',qty:1,price:service.toLowerCase().includes('x-quang')?150000:180000};const old=s.invoices.find(x=>x.patientId===patientId);return {...s,labs:[{id:randId('CLS'),patientId,service,doctor,status:'Chờ thu phí' as const,result:'',files:[]},...s.labs],invoices:old?s.invoices.map(x=>x.id===old.id?{...x,items:[...x.items,item]}:x):[{id:randId('HD'),patientId,items:[item],discount:0,paid:0,method:''},...s.invoices]};});setToast('Đã tạo chỉ định CLS và thêm khoản phí vào hóa đơn demo.');},
    labUpdate:(id,patch)=>{setState(s=>({...s,labs:s.labs.map(x=>x.id===id?{...x,...patch}:x)}));setToast('Đã cập nhật kết quả CLS.');},
    collect:(id,amount,method)=>{setState(s=>{const invoice=s.invoices.find(i=>i.id===id);if(!invoice)return s;const fullyPaid=invoice.paid+amount>=invoiceTotal(invoice);return {...s,invoices:s.invoices.map(i=>i.id===id?{...i,paid:i.paid+amount,method}:i),labs:fullyPaid?s.labs.map(l=>l.patientId===invoice.patientId&&l.status==='Chờ thu phí'?{...l,status:'Chờ thực hiện' as const}:l):s.labs};});setToast('Đã ghi nhận thu tiền demo; CLS đủ điều kiện sẽ chuyển sang chờ thực hiện.');},
    dispense:id=>{setState(s=>({...s,prescriptions:s.prescriptions.map(p=>p.id===id?{...p,status:'Đã cấp phát' as const,items:p.items.map(x=>({...x,stock:Math.max(0,x.stock-x.qty)}))}:p)}));setToast('Đã xác nhận cấp phát thuốc.');},
    addStaff:v=>{setState(s=>({...s,staff:[{...v,id:randId('A'),accountStatus:'PENDING' as const,staffStatus:'ACTIVE' as const},...s.staff]}));setToast('Đã tạo Staff Account ở trạng thái PENDING.');},
    toggleStaff:id=>{setState(s=>({...s,staff:s.staff.map(p=>p.id===id?{...p,accountStatus:(p.accountStatus==='LOCKED'?'ACTIVE':'LOCKED') as Staff['accountStatus']}:p)}));setToast('Đã cập nhật trạng thái tài khoản.');},
    assignRole:(id,newRole)=>{setState(s=>({...s,staff:s.staff.map(p=>p.id===id?{...p,role:newRole}:p)}));setToast('Đã cập nhật vai trò trong demo (không thay đổi role assignment backend).');},
    updateConsultation:(id,patch)=>{setState(s=>({...s,consultations:s.consultations.map(x=>x.id===id?{...x,...patch}:x)}));setToast('Đã cập nhật buổi tư vấn demo.');},
    saveSettings:settings=>{setState(s=>({...s,settings}));setToast('Đã lưu cấu hình demo.');}
  }),[state,role,toast]);
  return <StoreContext.Provider value={api}>{children}</StoreContext.Provider>;
}
export function useStore(){const c=useContext(StoreContext);if(!c)throw Error('useStore requires StoreProvider');return c;}
