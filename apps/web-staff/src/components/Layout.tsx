import { useState, useEffect, useRef } from 'react';
import {OwnPasswordChange} from './StaffPasswordPanels';
import {
  NavLink,
  Outlet,
  useNavigate,
  Navigate,
  useLocation,
} from 'react-router-dom';

import {
  Clock3,
  CalendarDays,
  CalendarCheck2,
  CreditCard,
  FlaskConical,
  HeartPulse,
  House,
  LayoutDashboard,
  Menu,
  Pill,
  Settings,
  ShieldCheck,
  Stethoscope,
  Users,
  X,
  Search,
  Bell,
  ChevronDown,
  BarChart3,
  Video,
  LogOut,
  Hospital,
  ClipboardList,
  BrainCircuit,
  Workflow,
} from 'lucide-react';

import { useStore } from '../mock/Store';

import {
  type ModuleKey,
} from '../mock/data';

import { cn } from '../lib/utils';

import { useAuth } from '../lib/AuthContext';
import { useStaffAccess } from '../lib/staff-access';
import { settingsPaths } from '../lib/staff-access-policy';


// ============================================================
// [S2-SCHEDULING: MODIFIED]
// Danh sách menu chính
//
// - Giữ nguyên các menu hiện tại.
// - Chuyển "Lịch" thành menu cha.
// - path của "Lịch" trỏ đến trang lịch làm việc mặc định.
// ============================================================

export const menuItems: {
  id: ModuleKey | 'supervision' | 'patients';
  label: string;
  path: string;
  icon: typeof House;
}[] = [
    {
      id: 'dashboard',
      label: 'Tổng quan',
      path: '/dashboard',
      icon: LayoutDashboard,
    },

    {id:'supervision',label:'Giám sát bộ phận',path:'/supervision',icon:BarChart3},
    {
      id: 'appointments',
      label: 'Lịch hẹn',
      path: '/appointments',
      icon: CalendarDays,
    },

    {id:'patients',label:'Bệnh nhân',path:'/patients',icon:Users},
    // [S2-SCHEDULING: MODIFIED]
    {
      id: 'schedules',
      label: 'Lịch',
      path: '/scheduling/schedules',
      icon: CalendarDays,
    },

    {
      id: 'reception',
      label: 'Tiếp nhận',
      path: '/reception',
      icon: Users,
    },
    {
      id: 'queue',
      label: 'Hàng chờ',
      path: '/queue',
      icon: ClipboardList,
    }, {
      id: 'nursing',
      label: 'Điều dưỡng',
      path: '/nursing',
      icon: HeartPulse,
    },
    {
      id: 'examinations',
      label: 'Khám bệnh',
      path: '/examinations',
      icon: Stethoscope,
    },
    {
      id: 'journeys',
      label: 'Hành trình khám AI',
      path: '/journeys/ai',
      icon: Workflow,
    },
    {
      id: 'laboratory',
      label: 'Cận lâm sàng',
      path: '/laboratory',
      icon: FlaskConical,
    },
    {
      id: 'consultations',
      label: 'Tư vấn trực tuyến',
      path: '/consultations',
      icon: Video,
    },
    {
      id: 'payments',
      label: 'Thanh toán',
      path: '/payments',
      icon: CreditCard,
    },
    {
      id: 'pharmacy',
      label: 'Nhà thuốc',
      path: '/pharmacy',
      icon: Pill,
    },
    {
      id: 'accounts',
      label: 'Tài khoản nhân viên',
      path: '/accounts',
      icon: ShieldCheck,
    },
    {
      id: 'reports',
      label: 'Báo cáo',
      path: '/reports',
      icon: BarChart3,
    },
    {
      id: 'settings',
      label: 'Cấu hình',
      path: '/settings',
      icon: Settings,
    },
  ];


// ============================================================
// [S2-SCHEDULING: ADDED]
// Danh sách menu con của "Lịch"
// ============================================================

const schedulingMenuItems = [
  {
    label: 'Lịch làm việc bác sĩ',
    path: '/scheduling/schedules',
    icon: CalendarCheck2,
  },
  {
    label: 'Khung giờ khám',
    path: '/scheduling/slots',
    icon: Clock3,
  },
  {
    label: 'AI lập lịch',
    path: '/scheduling/ai-preview',
    icon: BarChart3,
  },
  {
    label: 'AI đề xuất lịch khám',
    path: '/scheduling/ai-proposals',
    icon: BrainCircuit,
  },
];


// ============================================================
// Giữ nguyên RequireModule
// ============================================================

export function RequireModule({ path }: { path: string }) {
  const access = useStaffAccess();
  if (access.loading) return <p role="status">Đang tải quyền IAM...</p>;
  if (!access.ready) return <div role="alert"><p>Không thể xác minh quyền IAM. Vui lòng thử lại.</p><button className="btn-soft" onClick={() => void access.reload()}>Thử lại</button></div>;
  return access.canOpen(path) ? <Outlet /> : <Navigate to="/403" replace />;
}

// ============================================================
// STAFF LAYOUT
// ============================================================

export const menuGroups: { label: string; ids: (ModuleKey|'supervision'|'patients')[] }[] = [
  {label:'Không gian làm việc', ids:['dashboard','supervision']},
  {label:'Tiếp đón & điều phối', ids:['patients','appointments','schedules','reception','queue']},
  {label:'Chuyên môn', ids:['nursing','examinations','laboratory','consultations','journeys']},
  {label:'Tài chính & nhà thuốc', ids:['payments','pharmacy','reports']},
  {label:'Quản trị', ids:['accounts','settings']},
];

export function visibleMenuItems(canOpen: (path:string)=>boolean) {
  const allowedScheduling = schedulingMenuItems.filter(item=>canOpen(item.path));
  const settingsEntry = settingsPaths.find(path=>canOpen(path));
  return menuItems.flatMap(item=>{
    if(item.id==='schedules') return allowedScheduling.length?[{...item,path:allowedScheduling[0]!.path}]:[];
    if(item.id==='settings') return settingsEntry?[{...item,path:settingsEntry}]:[];
    return canOpen(item.path)?[item]:[];
  });
}

export function StaffLayout() {
  const {notify}=useStore();
  const [open,setOpen]=useState(false);
  const [profile,setProfile]=useState(false);
  const nav=useNavigate(), location=useLocation();
  const {signOut}=useAuth();
  const [changePasswordOpen,setChangePasswordOpen]=useState(false);
  const access=useStaffAccess();
  const drawer=useRef<HTMLDialogElement>(null);
  const profileBox=useRef<HTMLDivElement>(null);
  const profileButton=useRef<HTMLButtonElement>(null);
  const isSchedulingRoute=location.pathname==='/scheduling'||location.pathname.startsWith('/scheduling/');
  const [schedulingExpanded,setSchedulingExpanded]=useState(isSchedulingRoute);
  const available=visibleMenuItems(access.canOpen);
  const allowedScheduling=schedulingMenuItems.filter(item=>access.canOpen(item.path));
  const current=allowedScheduling.find(item=>location.pathname===item.path)?.label??
    available.find(item=>location.pathname===item.path||location.pathname.startsWith(item.path+'/'))?.label??
    (location.pathname.startsWith('/settings')?'Cấu hình':'Không gian làm việc');
  useEffect(()=>{if(isSchedulingRoute)setSchedulingExpanded(true)},[isSchedulingRoute]);
  useEffect(()=>{setOpen(false);setProfile(false)},[location.pathname]);
  useEffect(()=>{
    const mq=window.matchMedia('(min-width:1024px)');
    const change=()=>{if(mq.matches)setOpen(false)};
    mq.addEventListener('change',change);return()=>mq.removeEventListener('change',change);
  },[]);
  useEffect(()=>{
    const d=drawer.current;if(!d)return;
    if(open&&!d.open)d.showModal();else if(!open&&d.open)d.close();
    return()=>{if(d.open)d.close()};
  },[open,access.loading]);
  useEffect(()=>{
    if(!profile)return;
    const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape'){setProfile(false);profileButton.current?.focus()}};
    const onOutside=(e:PointerEvent)=>{if(e.target instanceof Node&&!profileBox.current?.contains(e.target))setProfile(false)};
    document.addEventListener('keydown',onKey);document.addEventListener('pointerdown',onOutside);
    return()=>{document.removeEventListener('keydown',onKey);document.removeEventListener('pointerdown',onOutside)};
  },[profile]);
  const brand=<div className="flex gap-3 items-center min-w-0"><div className="w-10 h-10 shrink-0 rounded-xl bg-primary-600 text-white grid place-items-center"><Hospital size={23} aria-hidden="true"/></div><div className="min-w-0"><div className="font-bold text-xl tracking-tight text-ink">SHMS</div><div className="text-xs text-slate-600">Quản lý khám ngoại trú</div></div></div>;
  const navigation=(mobile:boolean)=><nav className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-5" aria-label={mobile?'Điều hướng di động':'Điều hướng nhân viên'}>
    {menuGroups.map(group=>{const rows=available.filter(item=>group.ids.includes(item.id));if(!rows.length)return null;return <div key={group.label}>
      <h2 className="px-3 mb-1.5 text-[11px] tracking-wide uppercase font-semibold text-slate-600">{group.label}</h2>
      <div className="space-y-1">{rows.map(item=>{const Icon=item.icon;return item.id==='schedules'?<div key={item.id}>
        <button type="button" className="shms-nav-link w-full text-left" data-active={isSchedulingRoute} aria-expanded={schedulingExpanded} aria-controls={mobile?'mobile-schedule-nav':'desktop-schedule-nav'} onClick={()=>setSchedulingExpanded(v=>!v)}><Icon size={18} aria-hidden="true"/><span className="flex-1">Lịch làm việc</span><ChevronDown size={16} aria-hidden="true" className={schedulingExpanded?'rotate-180':''}/></button>
        <div id={mobile?'mobile-schedule-nav':'desktop-schedule-nav'} hidden={!schedulingExpanded} className="ml-4 pl-2 border-l border-slate-200 space-y-1">{allowedScheduling.map(sub=><NavLink key={sub.path} to={sub.path} className="shms-nav-link" onClick={()=>setOpen(false)}><sub.icon size={16} aria-hidden="true"/><span>{sub.label}</span></NavLink>)}</div>
      </div>:<NavLink key={item.id} to={item.path} className="shms-nav-link" onClick={()=>setOpen(false)}><Icon size={18} aria-hidden="true"/><span>{item.label}</span></NavLink>})}</div>
    </div>})}
    {!available.length&&<p className="px-3 text-sm text-slate-600">Chưa có chức năng được cấp quyền.</p>}
  </nav>;
  if(access.loading)return <div className="grid min-h-screen place-items-center" role="status">Đang tải quyền truy cập...</div>;
  return <div className="shms-workspace min-h-screen bg-canvas flex text-ink">
    <a className="shms-skip" href="#shms-main">Chuyển đến nội dung chính</a>
    <aside className="hidden lg:flex sticky top-0 h-screen h-[100dvh] w-[248px] shrink-0 flex-col bg-white border-r border-slate-200 no-print">
      <div className="px-5 py-4 border-b border-slate-200">{brand}</div>{navigation(false)}
      <div className="border-t border-slate-200 px-5 py-3 text-xs text-slate-600">SHMS · Môi trường khóa luận</div>
    </aside>
    <dialog ref={drawer} className="shms-dialog fixed m-0 inset-y-0 left-0 right-auto w-[min(86vw,320px)] h-[100dvh] max-h-none rounded-none no-print" aria-label="Menu nhân viên" onCancel={e=>{e.preventDefault();setOpen(false)}} onClick={e=>{if(e.target===e.currentTarget)setOpen(false)}}>
      <div className="flex flex-col h-full"><div className="flex items-center justify-between gap-2 p-4 border-b border-slate-200">{brand}<button type="button" className="btn-ghost" aria-label="Đóng menu" onClick={()=>setOpen(false)}><X size={20}/></button></div>{navigation(true)}</div>
    </dialog>
    <div className="flex-1 min-w-0 flex flex-col">
      <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-3 sm:px-6 py-3 flex justify-between items-center gap-3 no-print">
        <div className="flex items-center gap-3 min-w-0"><button type="button" className="btn-ghost lg:hidden" aria-label="Mở menu" aria-expanded={open} onClick={()=>setOpen(true)}><Menu size={20}/></button><div className="min-w-0"><div className="text-xs text-slate-600 hidden sm:block">Không gian làm việc nhân viên</div><div className="font-semibold text-sm sm:text-base break-words">{current}</div></div></div>
        <div ref={profileBox} className="relative flex items-center gap-3 shrink-0"><span className="hidden md:inline text-xs text-slate-600">Môi trường demo</span><button ref={profileButton} type="button" className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-100" aria-label="Tài khoản nhân viên" aria-expanded={profile} aria-controls="staff-profile-panel" onClick={()=>setProfile(v=>!v)}><span className="grid place-items-center w-9 h-9 bg-primary-50 text-primary-700 rounded-full"><Users size={18} aria-hidden="true"/></span><span className="hidden sm:block text-left"><span className="block text-sm font-semibold">Nhân viên</span><span className="block text-xs text-slate-600">{access.ready?'Đã xác minh quyền':'Chưa xác minh quyền'}</span></span><ChevronDown size={15} aria-hidden="true"/></button>
        {profile&&<div id="staff-profile-panel" className="absolute right-0 top-full mt-2 panel w-[min(260px,85vw)] p-4 z-30"><p className="text-sm text-slate-600 mb-3">Quyền được quản lý theo cơ sở.</p><button type="button" className="btn-soft w-full mb-2" onClick={()=>{setProfile(false);setChangePasswordOpen(true);}}>Đổi mật khẩu</button><button type="button" className="btn-ghost w-full" onClick={async()=>{try{await signOut();setProfile(false);nav('/login',{replace:true})}catch{notify('Không thể đăng xuất. Vui lòng thử lại.')}}}><LogOut size={16}/> Đăng xuất</button></div>}
        </div>
      </header>
      {changePasswordOpen&&<OwnPasswordChange onClose={()=>setChangePasswordOpen(false)}/>}
      <main id="shms-main" tabIndex={-1} className="flex-1 w-full max-w-[1710px] mx-auto p-3 sm:p-5 lg:p-6">
        <Outlet/>
      </main>
      <footer className="px-4 sm:px-6 py-3 text-xs text-slate-600 border-t border-slate-200 flex flex-wrap gap-2 justify-between no-print"><span>© SHMS · Hệ thống quản lý khám ngoại trú</span><span>Khóa luận · Không dùng cho vận hành y tế thực tế</span></footer>
    </div>
  </div>;
}
