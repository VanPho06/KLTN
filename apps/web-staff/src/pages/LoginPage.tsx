// [WEB-STAFF-LOGIN: ADD] Real IAM-backed login screen via API Gateway.
import {useState,type FormEvent} from 'react';
import {Navigate,useNavigate,Link} from 'react-router-dom';
import {Activity,ArrowRight,CalendarDays,CheckCircle2,Eye,EyeOff,HeartPulse,
  LockKeyhole,Mail,Phone,ShieldCheck,LoaderCircle,AlertCircle} from 'lucide-react';
import {Brand} from '../components/Brand';
import {useAuth} from '../lib/AuthContext';
import {readableAuthError,isPasswordChangeRequired,type IdentifierType} from '../lib/auth.api';
import {RequiredPasswordChange} from '../components/StaffPasswordPanels';

const badges=[
  {icon:CalendarDays,label:'Lịch khám tập trung',text:'Theo dõi lịch hẹn và ca làm việc'},
  {icon:ShieldCheck,label:'Phân quyền rõ ràng',text:'Truy cập đúng vai trò được cấp'},
  {icon:Activity,label:'Dữ liệu đồng bộ',text:'Liên kết các quy trình nghiệp vụ'},
];
export function LoginPage(){
  const navigate=useNavigate(),{session,signIn}=useAuth();
  const [kind,setKind]=useState<IdentifierType>('EMAIL');
  const [identifier,setIdentifier]=useState('');
  const [password,setPassword]=useState('');
  const [showPassword,setShowPassword]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const [required,setRequired]=useState(false);
  const [changed,setChanged]=useState(false);
  if(session.status==='authenticated')return <Navigate to="/dashboard" replace/>;
  if(session.status==='loading')return <LoginLoading/>;
  if(required)return <RequiredPasswordChange identifier={{type:kind,value:identifier.trim()}} onCancel={()=>{setRequired(false);setPassword('');}} onDone={()=>{setRequired(false);setChanged(true);setPassword('');}}/>;

  const changeKind=(next:IdentifierType)=>{
    setKind(next);setIdentifier('');setError(null);
  };
  const submit=async(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    if(busy)return;
    setError(null);
    const input=identifier.trim();
    if(kind==='EMAIL'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input)){
      setError('Vui lòng nhập địa chỉ email hợp lệ.');return;
    }
    if(kind==='PHONE'&&!/^\+?[0-9]{9,15}$/.test(input)){
      setError('Số điện thoại phải có 9–15 chữ số, có thể bắt đầu bằng +.');return;
    }
    if(!password||new TextEncoder().encode(password).length>72){
      setError('Mật khẩu phải có 1–72 byte UTF-8.');return;
    }
    setBusy(true);
    try{
      await signIn({identifier:{type:kind,value:input},password});
      navigate('/dashboard',{replace:true});
    }catch(e:unknown){
      if(isPasswordChangeRequired(e)){setRequired(true);setPassword('');}else setError(readableAuthError(e));
    }finally{setBusy(false);}
  };

  return <main className="min-h-screen bg-[#F4F8F8] px-3 py-3 text-ink sm:px-5 sm:py-5 lg:p-6">
    <div className="mx-auto grid min-h-[calc(100vh-24px)] max-w-[1512px] overflow-hidden rounded-[27px] border border-white bg-white shadow-card sm:min-h-[calc(100vh-40px)] lg:min-h-[820px] lg:grid-cols-[1.02fr_0.98fr]">
      <section className="relative isolate hidden overflow-hidden bg-[#063B44] p-12 text-white lg:flex lg:flex-col xl:p-16" aria-label="Giới thiệu hệ thống SHMS">
        <div className="pointer-events-none absolute inset-0 -z-10" style={{background:'radial-gradient(ellipse at 92% 12%, rgba(18,160,151,.32), transparent 42%), radial-gradient(ellipse at 5% 92%, rgba(10,106,133,.36), transparent 52%)'}}/>
        <div className="pointer-events-none absolute -right-52 -top-44 -z-10 h-[610px] w-[610px] rounded-full border border-white/10"/>
        <div className="pointer-events-none absolute -right-36 -top-28 -z-10 h-[470px] w-[470px] rounded-full border border-white/10"/>
        <div className="pointer-events-none absolute -bottom-48 -left-48 -z-10 h-[450px] w-[450px] rounded-full border border-white/10"/>
        <Brand light/>
        <div className="mt-24 max-w-[550px] xl:mt-[118px]">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#84c8c4]/25 bg-[#7bd8d1]/10 px-4 py-2 text-[11px] font-semibold tracking-[0.1em] text-[#9bebdf]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#7ee9b0] shadow-[0_0_0_4px_rgba(126,233,176,.1)]"/> NỀN TẢNG QUẢN LÝ KHÁM NGOẠI TRÚ
          </span>
          <h1 className="mt-8 max-w-[500px] text-[43px] font-extrabold leading-[1.28] tracking-[-0.055em] xl:text-[54px]">
            Kết nối mọi<br/>quy trình. <span className="text-[#8CE4D5]">Nâng tầm</span><br/>chăm sóc.
          </h1>
          <p className="mt-6 max-w-[450px] text-[15px] leading-8 text-[#B6D6DA]">
            Một không gian làm việc dành riêng cho đội ngũ y tế — chính xác, liền mạch và bảo mật.
          </p>
        </div>
        <div className="relative mt-14 max-w-[510px] overflow-hidden rounded-[26px] border border-white/15 bg-white/[0.075] p-6 backdrop-blur-md xl:mt-[72px]">
          <div className="mb-5 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold text-white/95">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#86e5d6]/15 text-[#8ce4d5]"><HeartPulse size={18}/></span>
              Không gian làm việc SHMS
            </div>
            <span className="rounded-md border border-white/10 bg-white/10 px-2.5 py-1 text-[10px] font-semibold tracking-wide text-[#AFDDE0]">STAFF</span>
          </div>
          <div className="grid gap-3">
            {badges.map(({icon:Icon,label,text})=>
              <div key={label} className="flex items-center gap-4 rounded-[16px] border border-white/[0.07] bg-white/[0.055] px-4 py-3.5">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#0a8a87]/25 text-[#94e8df]"><Icon size={20}/></span>
                <span><span className="block text-[13px] font-semibold text-white">{label}</span><span className="mt-1 block text-[11px] text-[#BDD4D7]">{text}</span></span>
                <CheckCircle2 size={17} className="ml-auto text-[#85ddc9]"/>
              </div>
            )}
          </div>
        </div>
        <div className="mt-auto flex items-center gap-2 pt-10 text-[11px] text-[#80ADB4]">
          <ShieldCheck size={15}/> Hệ thống nội bộ · Dành cho nhân sự được cấp quyền
        </div>
      </section>

      <section className="flex flex-col px-6 pb-8 pt-7 sm:px-10 sm:pb-12 sm:pt-10 lg:px-[72px] lg:pt-[57px] xl:px-[92px]">
        <header className="flex items-center justify-between gap-3">
          <div className="lg:hidden"><Brand/></div>
          <span className="hidden text-xs font-semibold text-[#718d94] lg:block">CỔNG LÀM VIỆC NHÂN VIÊN</span>
          <span className="rounded-full border border-[#e2eeee] bg-[#f5fbfa] px-3 py-1.5 text-[11px] font-semibold text-[#087f80]">SHMS STAFF</span>
        </header>
        <div className="mx-auto flex w-full max-w-[443px] flex-1 flex-col justify-center py-14 lg:py-0">
          <div className="mb-9">
            <div className="mb-5 inline-flex h-12 w-12 items-center justify-center rounded-[16px] bg-[#e6f7f3] text-[#0a8580]"><LockKeyhole size={24}/></div>
            <h2 className="text-[32px] font-extrabold leading-tight tracking-[-0.06em] text-[#17384C] sm:text-[37px]">Chào mừng trở lại<span className="text-[#128c87]">.</span></h2>
            <p className="mt-3 text-[13px] leading-6 text-[#738793] sm:text-sm">Đăng nhập tài khoản nhân viên để tiếp tục công việc.</p>
          </div>

          {changed&&<p role="status" className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Đổi mật khẩu thành công. Đăng nhập bằng mật khẩu mới.</p>}
          <form noValidate onSubmit={submit} aria-busy={busy} className="space-y-5">
            <fieldset disabled={busy}>
              <legend className="mb-3 text-[12px] font-bold text-[#28495a]">Đăng nhập bằng</legend>
              <div className="grid grid-cols-2 rounded-xl bg-[#EFF5F5] p-1">
                {(['EMAIL','PHONE'] as const).map(value=><button key={value} type="button" onClick={()=>changeKind(value)} aria-pressed={kind===value}
                  className={`inline-flex items-center justify-center gap-2 rounded-[9px] py-3 text-[12px] font-semibold transition-all ${kind===value?'bg-white text-[#116f72] shadow-[0_2px_8px_rgba(33,82,80,.1)]':'text-[#75909b] hover:text-[#2c5962]'}`}>
                  {value==='EMAIL'?<Mail size={16}/>:<Phone size={16}/>} {value==='EMAIL'?'Email':'Số điện thoại'}
                </button>)}
              </div>
            </fieldset>

            <div>
              <label htmlFor="staff-identifier" className="mb-2.5 block text-[12px] font-bold text-[#28495a]">{kind==='EMAIL'?'Địa chỉ email':'Số điện thoại'} <span className="text-[#e28282]">*</span></label>
              <div className="relative">
                <span className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-[#9aabb4]">{kind==='EMAIL'?<Mail size={18}/>:<Phone size={18}/>}</span>
                <input id="staff-identifier" type={kind==='EMAIL'?'email':'tel'} inputMode={kind==='EMAIL'?'email':'tel'}
                  autoComplete="username" aria-describedby={error?"staff-login-error":undefined} required value={identifier} onChange={e=>{setIdentifier(e.target.value);setError(null);}}
                  placeholder={kind==='EMAIL'?'name@hospital.vn':'0901234567'} maxLength={254} disabled={busy}
                  className="h-[54px] w-full rounded-xl border border-[#DFEAEB] bg-[#FCFDFD] pl-12 pr-4 text-[13px] text-[#17384c] outline-none transition-colors placeholder:text-[#a8bac1] hover:border-[#9ecbca] focus:border-[#0c9692] focus:bg-white focus:ring-[3px] focus:ring-[#e0f5f2] disabled:opacity-60"/>
              </div>
            </div>
            <div>
              <label htmlFor="staff-password" className="mb-2.5 block text-[12px] font-bold text-[#28495a]">Mật khẩu <span className="text-[#e28282]">*</span></label>
              <div className="relative">
                <span className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-[#9aabb4]"><LockKeyhole size={18}/></span>
                <input id="staff-password" type={showPassword?'text':'password'} autoComplete="current-password"
                  value={password} onChange={e=>{setPassword(e.target.value);setError(null);}} required disabled={busy}
                  placeholder="Nhập mật khẩu của bạn"
                  className="h-[54px] w-full rounded-xl border border-[#DFEAEB] bg-[#FCFDFD] pl-12 pr-12 text-[13px] text-[#17384c] outline-none transition-colors placeholder:text-[#a8bac1] hover:border-[#9ecbca] focus:border-[#0c9692] focus:bg-white focus:ring-[3px] focus:ring-[#e0f5f2] disabled:opacity-60"/>
                <button type="button" disabled={busy} onClick={()=>setShowPassword(v=>!v)} aria-label={showPassword?'Ẩn mật khẩu':'Hiển thị mật khẩu'}
                  className="absolute inset-y-0 right-3.5 grid w-8 place-items-center text-[#8aa0ad] hover:text-[#087f80]">
                  {showPassword?<EyeOff size={19}/>:<Eye size={19}/>}
                </button>
              </div>
            </div>

            {error&&<div id="staff-login-error" role="alert" className="flex items-start gap-2.5 rounded-xl border border-[#f6d5d5] bg-[#fff5f4] px-4 py-3 text-[12px] leading-5 text-[#a9444f]">
              <AlertCircle size={17} className="mt-0.5 shrink-0"/><span>{error}</span>
            </div>}
            <button type="submit" disabled={busy} className="group mt-2 flex h-[55px] w-full items-center justify-center gap-3 rounded-xl bg-[#087F80] text-[13px] font-bold text-white shadow-[0_12px_25px_-12px_rgba(5,132,127,.7)] transition hover:bg-[#076d6e] hover:shadow-[0_15px_30px_-12px_rgba(5,132,127,.8)] disabled:cursor-wait disabled:opacity-70">
              {busy?<><LoaderCircle size={19} className="animate-spin"/> Đang xác thực...</>:<>Đăng nhập hệ thống <ArrowRight size={18} className="transition-transform group-hover:translate-x-1"/></>}
            </button>
          </form>
          <div className="mt-5 text-center">
            <Link to="/staff-activation" className="text-[13px] font-bold text-[#087f80] hover:underline">
              Bạn mới được cấp tài khoản? Kích hoạt tại đây
            </Link>
          </div>
          <div className="mt-7 flex items-start gap-3 rounded-xl border border-[#e4eff0] bg-[#F5FAF9] px-4 py-3.5">
            <ShieldCheck size={19} className="mt-0.5 shrink-0 text-[#09867d]"/>
            <p className="text-[11px] leading-[1.85] text-[#688391]">Đây là hệ thống dành riêng cho nhân viên. Nếu bạn chưa có tài khoản hoặc quên mật khẩu, vui lòng liên hệ quản trị viên cơ sở.</p>
          </div>
        </div>
        <footer className="flex flex-col items-center justify-between gap-2 border-t border-[#edf2f3] pt-6 text-center text-[10px] text-[#91a6ae] sm:flex-row sm:text-left">
          <span>© {new Date().getFullYear()} SHMS · Hệ thống khám ngoại trú</span>
          <span className="inline-flex items-center gap-1.5"><ShieldCheck size={13}/> Kết nối bảo mật qua API Gateway</span>
        </footer>
      </section>
    </div>
  </main>;
}
export function LoginLoading(){
  return <div className="grid min-h-screen place-items-center bg-mist" role="status" aria-live="polite">
    <div className="flex flex-col items-center gap-4 text-[#45737c]"><LoaderCircle className="animate-spin text-tealbrand" size={28}/><span className="text-sm">Đang kiểm tra phiên đăng nhập...</span></div>
  </div>;
}
