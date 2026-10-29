// [WEB-STAFF-LOGIN: ADD] Minimal authenticated landing screen; future staff modules plug in here.
import {useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {ArrowUpRight,CalendarDays,ChevronRight,ClipboardList,LayoutDashboard,LoaderCircle,LogOut,
  Settings2,ShieldCheck,Stethoscope,UsersRound,AlertCircle} from 'lucide-react';
import {Brand} from '../components/Brand';
import {useAuth} from '../lib/AuthContext';
import {readableAuthError} from '../lib/auth.api';

const modules=[
  {icon:UsersRound,title:'Quản lý nhân viên',note:'Tài khoản, vai trò và phân quyền'},
  {icon:Settings2,title:'Danh mục cơ sở',note:'Khoa, chuyên khoa, phòng và dịch vụ'},
  {icon:CalendarDays,title:'Lịch làm việc',note:'Lập lịch bác sĩ và quản lý slot'},
  {icon:ClipboardList,title:'Tiếp nhận',note:'Lịch hẹn, check-in và hàng đợi'},
];
export function StaffDashboardPage(){
  const {session,signOut}=useAuth(),navigate=useNavigate();
  const [busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null);
  if(session.status!=='authenticated')return null;
  const accountId=session.account.accountId;
  const logout=async()=>{
    if(busy)return;
    setBusy(true);setError(null);
    try {await signOut();navigate('/login',{replace:true});}
    catch(e:unknown){setError(readableAuthError(e));}
    finally{setBusy(false);}
  };
  return <div className="min-h-screen bg-[#F3F7F8] text-ink">
    <header className="sticky top-0 z-10 border-b border-[#DFEAEA] bg-white/95 px-5 py-4 backdrop-blur-lg sm:px-10">
      <div className="mx-auto flex max-w-[1220px] items-center justify-between gap-4">
        <Brand/>
        <div className="flex items-center gap-3">
          <span className="hidden items-center gap-2 rounded-full bg-[#EAF9F4] px-3 py-2 text-[11px] font-semibold text-[#087F80] sm:inline-flex"><ShieldCheck size={14}/> STAFF đã xác thực</span>
          <button disabled={busy} onClick={logout} className="inline-flex items-center gap-2 rounded-xl border border-[#e2eaed] px-4 py-2.5 text-xs font-semibold text-[#466775] hover:border-[#c3dddd] hover:bg-[#f3faf8] disabled:opacity-60">
            {busy?<LoaderCircle size={15} className="animate-spin"/>:<LogOut size={15}/>} Đăng xuất
          </button>
        </div>
      </div>
    </header>
    <main className="mx-auto max-w-[1220px] px-5 pb-16 pt-9 sm:px-10 sm:pt-12">
      <div className="mb-8 flex items-center gap-2 text-xs text-[#92a4ac]"><LayoutDashboard size={15}/> Web Staff <ChevronRight size={13}/> <span className="font-semibold text-[#0a8580]">Tổng quan</span></div>
      <section className="relative overflow-hidden rounded-[26px] bg-gradient-to-br from-[#073e49] via-[#096a6e] to-[#0f9589] p-8 text-white sm:p-11">
        <div className="absolute -right-24 -top-40 h-96 w-96 rounded-full border border-white/15"/>
        <div className="absolute -right-8 -top-24 h-64 w-64 rounded-full border border-white/15"/>
        <div className="relative max-w-[760px]">
          <span className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1.5 text-[11px] font-semibold text-[#d3faf2]"><ShieldCheck size={14}/> Phiên đăng nhập an toàn</span>
          <h1 className="mt-5 text-[30px] font-extrabold tracking-tight sm:text-[38px]">Chào mừng đến với SHMS Staff!</h1>
          <p className="mt-4 max-w-[550px] text-[13px] leading-7 text-[#d1e8e9]">Bạn đã đăng nhập thành công bằng tài khoản nhân viên. Các màn hình nghiệp vụ sẽ được mở theo permission của bạn khi tích hợp các module tiếp theo.</p>
          <p className="mt-6 inline-flex max-w-full items-center gap-2 rounded-lg border border-white/20 bg-black/10 px-3 py-2 font-mono text-[11px] text-[#d5f0ef]">Account ID: <span className="truncate">{accountId}</span></p>
        </div>
      </section>
      {error&&<div role="alert" className="mt-6 flex items-start gap-2 rounded-xl border border-[#f5c9c9] bg-[#fff2f2] p-4 text-xs text-[#a9444f]"><AlertCircle size={16}/>{error} — Bạn chưa được đăng xuất khỏi máy chủ.</div>}
      <div className="mb-6 mt-12 flex flex-wrap items-end justify-between gap-4">
        <div><p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#0b8980]">Không gian làm việc</p><h2 className="mt-2 text-2xl font-extrabold tracking-[-0.04em] text-[#1a4053]">Các phân hệ của hệ thống</h2></div>
        <span className="rounded-full border border-[#E4EDED] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#718d96]">Sẵn sàng tích hợp S2 và IAM</span>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {modules.map(({icon:Icon,title,note})=><div key={title} className="rounded-[20px] border border-[#E1ECEB] bg-white p-6 shadow-[0_8px_35px_-24px_rgba(13,65,69,.28)]">
          <span className="grid h-12 w-12 place-items-center rounded-[15px] bg-[#E9F7F4] text-[#08857F]"><Icon size={23}/></span>
          <h3 className="mt-6 text-[15px] font-bold text-[#23485a]">{title}</h3>
          <p className="mt-2 min-h-[40px] text-xs leading-5 text-[#7b939e]">{note}</p>
          <div className="mt-5 flex items-center justify-between border-t border-[#EDF2F2] pt-4">
            <span className="text-[10px] font-semibold text-[#96A7AF]">Chưa tích hợp giao diện</span>
            <ArrowUpRight size={17} className="text-[#aec1c8]"/>
          </div>
        </div>)}
      </div>
      <p className="mt-8 flex items-center gap-2 text-xs text-[#8298a3]"><Stethoscope size={16}/> Đây là màn hình sau đăng nhập dùng để xác nhận luồng IAM → API Gateway → Web Staff, chưa phải dashboard nghiệp vụ hoàn chỉnh.</p>
    </main>
  </div>;
}
