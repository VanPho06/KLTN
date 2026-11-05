export type RoleKey = 'ADMIN'|'MANAGER'|'RECEPTIONIST'|'DOCTOR'|'NURSE'|'TECHNICIAN'|'CASHIER'|'PHARMACIST';
export type ModuleKey = 'dashboard'|'appointments'|'reception'|'queue'|'nursing'|'examinations'|'laboratory'|'consultations'|'payments'|'pharmacy'|'accounts'|'reports'|'settings'|'login' |'schedules' |'journeys';
export type Patient = { id:string; name:string; phone:string; year:number; gender:'Nam'|'Nữ'; room:string; doctor:string; note?:string };
export type Appointment = {id:string; patientId:string; time:string; date:string; doctor:string; service:string; status:'Chờ xác nhận'|'Đã xác nhận'|'Đã hủy'|'Đã check-in'; source:'Online'|'Trực tiếp'|'Điện thoại'};
export type QueueEntry={id:string; patientId:string; number:number; room:string; doctor:string; priority:'Bình thường'|'Ưu tiên'|'Ưu tiên cao'; status:'Đang chờ'|'Đang gọi'|'Đang khám'|'Vắng mặt'|'Hoàn tất'; checkedAt:string};
export type Vital={patientId:string; pulse:string; systolic:string; diastolic:string; temp:string; respiration:string; spo2:string; height:string; weight:string; allergies:string; note:string; updatedAt:string};
export type Exam={patientId:string; reason:string; symptoms:string; history:string; exam:string; diagnosis:string; plan:string; status:'Nháp'|'Hoàn tất'; updatedAt:string};
export type LabOrder={id:string; patientId:string; service:string; doctor:string; status:'Chờ thu phí'|'Chờ thực hiện'|'Đang thực hiện'|'Đã có kết quả'; result:string; files:string[]};
export type InvoiceItem={label:string; category:string; qty:number; price:number};
export type Invoice={id:string; patientId:string; items:InvoiceItem[]; discount:number; paid:number; method:string};
export type PrescriptionItem={name:string; dose:string; qty:number; stock:number; note:string};
export type Prescription={id:string; patientId:string; doctor:string; items:PrescriptionItem[]; status:'Chờ cấp phát'|'Đã cấp phát'};
export type Staff={id:string; code:string; name:string; jobType:string; phone:string; email:string; accountStatus:'PENDING'|'ACTIVE'|'LOCKED'; staffStatus:'ACTIVE'|'INACTIVE'; role:string};
export type Consultation={id:string; patientId:string; doctor:string; time:string; status:'Đã xác nhận'|'Đang diễn ra'|'Hoàn tất'; note:string};
export type State={patients:Patient[]; appointments:Appointment[]; queue:QueueEntry[]; vitals:Vital[]; exams:Exam[]; labs:LabOrder[]; invoices:Invoice[]; prescriptions:Prescription[]; staff:Staff[]; consultations:Consultation[]; settings:{clinicName:string; queueAuto:boolean; reminderHours:string; examFee:string}};
export const today = new Date().toLocaleDateString('vi-VN');
export const roles: Record<RoleKey,{label:string; modules:ModuleKey[]}>= {
  ADMIN:{label:'Quản trị hệ thống',modules:['dashboard','appointments','reception','queue','nursing','examinations','laboratory','consultations','payments','pharmacy','accounts','reports','settings']},
  MANAGER:{label:'Quản lý cơ sở',modules:['dashboard','appointments','reception','queue','consultations','payments','accounts','reports','settings']},
  RECEPTIONIST:{label:'Nhân viên tiếp nhận',modules:['dashboard','appointments','reception','queue']},
  DOCTOR:{label:'Bác sĩ',modules:['dashboard','queue','examinations','consultations','laboratory']},
  NURSE:{label:'Điều dưỡng',modules:['dashboard','queue','nursing','examinations']},
  TECHNICIAN:{label:'Kỹ thuật viên CLS',modules:['dashboard','laboratory']},
  CASHIER:{label:'Thu ngân',modules:['dashboard','payments']},
  PHARMACIST:{label:'Dược sĩ',modules:['dashboard','pharmacy']},
};
export const jobLabels: Record<string,string> = {DOCTOR:'Bác sĩ',NURSE:'Điều dưỡng',RECEPTIONIST:'Tiếp nhận',TECHNICIAN:'Kỹ thuật viên CLS',CASHIER:'Thu ngân',PHARMACIST:'Dược sĩ',ADMIN:'Quản trị viên',MANAGER:'Quản lý'};
const patientNames=['Nguyễn Văn Minh','Trần Thị Mai','Lê Văn Bình','Phạm Thị Hương','Hoàng Văn Tuấn','Đỗ Thị Ngọc','Nguyễn Quốc Bảo','Vũ Thị Nhung','Phan Văn Lâm','Đặng Thị Thảo','Bùi Văn Tùng','Trịnh Minh Đức'];
const rooms=['Nội tổng quát · P.101','Tim mạch · P.201','Ngoại tổng quát · P.102','Da liễu · P.305','Nhi khoa · P.301','Tai mũi họng · P.402'];
const doctors=['BS. Trần Minh Đức','BS. Lê Thị Hồng','BS. Nguyễn Văn Nam','BS. Phạm Thị Thảo'];
const patients:Patient[]=patientNames.map((name,i)=>({id:`BN${String(i+123).padStart(6,'0')}`,name,phone:`09${String(32145678+i*1307).slice(0,8)}`,year:1975+i*3,gender:i%3===1?'Nữ':'Nam',room:rooms[i%rooms.length],doctor:doctors[i%doctors.length]}));
const appointmentStatus:Appointment['status'][]=['Đã xác nhận','Chờ xác nhận','Đã xác nhận','Đã xác nhận','Đã hủy','Đã xác nhận'];
export const seed:State={
  patients,
  appointments:patients.slice(0,10).map((p,i)=>({id:`LH${String(240515001+i)}`,patientId:p.id,time:`${String(8+Math.floor(i/2)).padStart(2,'0')}:${i%2?'30':'00'}`,date:today,doctor:p.doctor,service:p.room.split(' · ')[0],status:appointmentStatus[i%appointmentStatus.length],source:(['Online','Trực tiếp','Điện thoại'] as const)[i%3]})),
  queue:patients.slice(0,9).map((p,i)=>({id:`Q${i+1}`,patientId:p.id,number:i+1,room:p.room,doctor:p.doctor,priority:i===0||i===4?'Ưu tiên cao':i===1||i===6?'Ưu tiên':'Bình thường',status:i===2?'Đang khám':i===8?'Vắng mặt':'Đang chờ',checkedAt:`08:${String(5+i*5).padStart(2,'0')}`})),
  vitals:[{patientId:patients[0].id,pulse:'78',systolic:'120',diastolic:'80',temp:'36.7',respiration:'18',spo2:'98',height:'168',weight:'67',allergies:'Không ghi nhận',note:'Tỉnh táo, tiếp xúc tốt',updatedAt:'08:35'}],
  exams:[{patientId:patients[0].id,reason:'Ho, đau họng 3 ngày',symptoms:'Ho khan, đau họng, mệt mỏi.',history:'Có tiền sử tăng huyết áp.',exam:'Bệnh nhân tỉnh, tiếp xúc tốt.',diagnosis:'Theo dõi viêm đường hô hấp trên',plan:'Theo dõi, hẹn tái khám theo chỉ định.',status:'Nháp',updatedAt:'09:15'}],
  labs:patients.slice(0,6).map((p,i)=>({id:`CLS${240515001+i}`,patientId:p.id,service:['Tổng phân tích máu (CBC)','X-quang ngực thẳng','Siêu âm bụng tổng quát','Điện tim (ECG)','Đường huyết','Chức năng gan'][i],doctor:p.doctor,status:(['Chờ thực hiện','Đang thực hiện','Đã có kết quả','Chờ thu phí'] as LabOrder['status'][])[i%4],result:i===2?'Đã nhập kết quả kỹ thuật, chờ bác sĩ đánh giá.':'',files:i===2?['ket_qua_sieu_am.pdf']:[]})),
  invoices:patients.slice(0,7).map((p,i)=>({id:`HD${240515001+i}`,patientId:p.id,items:[{category:'Khám bệnh',label:'Khám ngoại trú',qty:1,price:150000},{category:'Xét nghiệm',label:'Tổng phân tích máu (CBC)',qty:1,price:180000},{category:'Chẩn đoán hình ảnh',label:'X-quang ngực',qty:1,price:150000}],discount:0,paid:i%3===0?0:i%3===1?150000:480000,method:i%2===0?'Tiền mặt':'Chuyển khoản'})),
  prescriptions:patients.slice(0,6).map((p,i)=>({id:`DT${240515001+i}`,patientId:p.id,doctor:p.doctor,status:i===3?'Đã cấp phát':'Chờ cấp phát',items:[{name:'Paracetamol',dose:'500 mg',qty:10,stock:200,note:'Theo chỉ định'},{name:'Vitamin C',dose:'500 mg',qty:14,stock:i===2?8:120,note:'Theo đơn'}]})),
  staff:[{id:'A001',code:'NV001',name:'Nguyễn Thị Lan',jobType:'RECEPTIONIST',phone:'0903123456',email:'lan@shms.demo',accountStatus:'ACTIVE',staffStatus:'ACTIVE',role:'Receptionist'},{id:'A002',code:'BS001',name:'Trần Minh Đức',jobType:'DOCTOR',phone:'0912345678',email:'duc@shms.demo',accountStatus:'ACTIVE',staffStatus:'ACTIVE',role:'Doctor'},{id:'A003',code:'DD001',name:'Lê Thị Hồng',jobType:'NURSE',phone:'0909876543',email:'hong@shms.demo',accountStatus:'PENDING',staffStatus:'ACTIVE',role:'Nurse'},{id:'A004',code:'KT001',name:'Phạm Quốc Hưng',jobType:'TECHNICIAN',phone:'0988765432',email:'hung@shms.demo',accountStatus:'ACTIVE',staffStatus:'ACTIVE',role:'Technician'},{id:'A005',code:'DS001',name:'Đỗ Thị Mai',jobType:'PHARMACIST',phone:'0911222333',email:'mai@shms.demo',accountStatus:'LOCKED',staffStatus:'ACTIVE',role:'Pharmacist'},{id:'A006',code:'TN001',name:'Hoàng Văn Nam',jobType:'CASHIER',phone:'0904555666',email:'nam@shms.demo',accountStatus:'ACTIVE',staffStatus:'ACTIVE',role:'Cashier'},{id:'A007',code:'AD001',name:'Nguyễn Văn Tài',jobType:'ADMIN',phone:'0977888999',email:'tai@shms.demo',accountStatus:'ACTIVE',staffStatus:'ACTIVE',role:'Admin'}],
  consultations:patients.slice(0,5).map((p,i)=>({id:`TV${1001+i}`,patientId:p.id,doctor:p.doctor,time:`${14+i}:00`,status:i===0?'Đang diễn ra':i===4?'Hoàn tất':'Đã xác nhận',note:''})),
  settings:{clinicName:'Bệnh viện Đa khoa Thành phố',queueAuto:true,reminderHours:'24',examFee:'150000'}
};
export const patientOf=(state:State,id:string)=>state.patients.find(p=>p.id===id);
export const money=(n:number)=>new Intl.NumberFormat('vi-VN').format(n)+' đ';
export const invoiceTotal=(v:Invoice)=>v.items.reduce((s,i)=>s+i.qty*i.price,0)-v.discount;
export const invoiceStatus=(v:Invoice)=>v.paid<=0?'Chưa thanh toán':v.paid>=invoiceTotal(v)?'Đã thanh toán':'Thanh toán một phần';
export const hasModule=(role:RoleKey,module:ModuleKey)=>roles[role].modules.includes(module);
