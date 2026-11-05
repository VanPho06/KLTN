import { useState, useEffect } from 'react';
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
  RotateCcw,
  LogOut,
  Hospital,
  ClipboardList,
  BrainCircuit,
  Workflow,
} from 'lucide-react';

import { useStore } from '../mock/Store';

import {
  hasModule,
  roles,
  type RoleKey,
  type ModuleKey,
} from '../mock/data';

import { cn } from '../lib/utils';

import { useAuth } from '../lib/AuthContext';


// ============================================================
// [S2-SCHEDULING: MODIFIED]
// Danh sách menu chính
//
// - Giữ nguyên các menu hiện tại.
// - Chuyển "Lịch" thành menu cha.
// - path của "Lịch" trỏ đến trang lịch làm việc mặc định.
// ============================================================

export const menuItems: {
  id: ModuleKey;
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

    {
      id: 'appointments',
      label: 'Lịch hẹn',
      path: '/appointments',
      icon: CalendarDays,
    },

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

export function RequireModule({
  module,
}: {
  module: ModuleKey;
}) {
  const { role } = useStore();

  if (!hasModule(role, module)) {
    return <Navigate to="/403" replace />;
  }

  return <Outlet />;
}


// ============================================================
// STAFF LAYOUT
// ============================================================

export function StaffLayout() {
  const {
    role,
    setRole,
    reset,
    notify,
  } = useStore();

  const [open, setOpen] = useState(false);
  const [profile, setProfile] = useState(false);

  const nav = useNavigate();
  const location = useLocation();

  const { signOut } = useAuth();


  // ==========================================================
  // [S2-SCHEDULING: ADDED]
  // Kiểm tra người dùng có đang ở module Scheduling không
  // ==========================================================

  const isSchedulingRoute =
    location.pathname === '/scheduling' ||
    location.pathname.startsWith('/scheduling/');


  // ==========================================================
  // [S2-SCHEDULING: ADDED]
  // Trạng thái mở/đóng dropdown "Lịch"
  // ==========================================================

  const [schedulingExpanded, setSchedulingExpanded] = useState(
    isSchedulingRoute
  );


  // ==========================================================
  // [S2-SCHEDULING: ADDED]
  // Tự động mở dropdown khi truy cập trang Scheduling
  // bằng URL trực tiếp hoặc sau khi F5.
  // ==========================================================

  useEffect(() => {
    if (isSchedulingRoute) {
      setSchedulingExpanded(true);
    }
  }, [isSchedulingRoute]);


  // ==========================================================
  // [S2-SCHEDULING: MODIFIED]
  // Tạm sử dụng module "settings" cho Scheduling vì các route
  // ở bước 9 đang dùng RequireModule("settings").
  //
  // Sau này sẽ thay bằng phân quyền IAM thực tế.
  // ==========================================================

  const available = menuItems.filter((item) => {
    if (item.id === 'schedules') {
      return hasModule(role, 'settings');
    }

    // IAM quyền S3 do Backend kiểm tra; vai trò mock không được chặn/hide hai trang thực.
    if (item.id === 'nursing' || item.id === 'examinations'|| item.id === 'journeys') return true;
    return hasModule(role, item.id);
  });


  return (
    <div className="min-h-screen bg-canvas flex text-ink">

      {/* MOBILE OVERLAY */}

      {open && (
        <button
          aria-label="Đóng menu"
          className="fixed inset-0 bg-black/40 z-30 lg:hidden"
          onClick={() => setOpen(false)}
        />
      )}


      {/* ======================================================
          SIDEBAR
      ====================================================== */}

      <aside
        className={cn(
          'w-[239px] shrink-0 bg-white border-r border-[#e4eaf4] fixed lg:sticky left-0 top-0 h-screen z-40 flex flex-col transition-transform lg:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full'
        )}
      >

        {/* LOGO */}

        <div className="h-[75px] flex items-center px-6 gap-3 border-b border-slate-100">

          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#36c4b3] to-primary-600 text-white grid place-items-center shadow-sm">
            <Hospital size={23} strokeWidth={2.7} />
          </div>

          <div>
            <div className="text-[23px] font-extrabold tracking-tight text-[#215083] leading-7">
              SHMS
            </div>

            <div className="text-[10px] text-slate-500">
              Hệ thống khám ngoại trú
            </div>
          </div>

          <button
            className="ml-auto lg:hidden"
            onClick={() => setOpen(false)}
          >
            <X size={19} />
          </button>

        </div>


        {/* ==================================================
            NAVIGATION MENU
        ================================================== */}

        <nav
          className="flex-1 overflow-y-auto py-5 px-2 space-y-1"
          aria-label="Điều hướng nhân viên"
        >

          {available.map((item) => {

            // ==================================================
            // [S2-SCHEDULING: ADDED]
            // Render dropdown riêng cho menu "Lịch"
            // ==================================================

            if (item.id === 'schedules') {
              const ParentIcon = item.icon;

              return (
                <div key={item.id}>

                  {/* MENU CHA */}

                  <button
                    type="button"
                    onClick={() =>
                      setSchedulingExpanded((prev) => !prev)
                    }
                    aria-expanded={schedulingExpanded}
                    aria-controls="scheduling-submenu"
                    className={cn(
                      'w-full flex items-center gap-3 rounded-lg px-4 py-3 text-[13px] font-medium transition-colors border-l-[3px] text-left',

                      isSchedulingRoute
                        ? 'bg-[#e9f3ff] text-primary-700 border-primary-600'
                        : 'text-[#547099] border-transparent hover:bg-slate-50'
                    )}
                  >

                    <ParentIcon size={18} />

                    <span className="flex-1">
                      {item.label}
                    </span>

                    <ChevronDown
                      size={15}
                      className={cn(
                        'transition-transform duration-200',
                        schedulingExpanded && 'rotate-180'
                      )}
                    />

                  </button>


                  {/* MENU CON */}

                  {schedulingExpanded && (

                    <div
                      id="scheduling-submenu"
                      className="ml-5 mt-1 pl-3 border-l border-slate-200 space-y-1"
                    >

                      {schedulingMenuItems.map((subItem) => {

                        const SubIcon = subItem.icon;

                        return (
                          <NavLink
                            key={subItem.path}
                            to={subItem.path}
                            onClick={() => setOpen(false)}
                            className={({ isActive }) =>
                              cn(
                                'flex items-center gap-2 rounded-lg px-3 py-2.5 text-[12px] font-medium transition-colors',

                                isActive
                                  ? 'bg-[#e9f3ff] text-primary-700 font-semibold'
                                  : 'text-[#547099] hover:bg-slate-50 hover:text-primary-700'
                              )
                            }
                          >

                            <SubIcon size={15} />

                            <span>
                              {subItem.label}
                            </span>

                          </NavLink>
                        );
                      })}

                    </div>
                  )}

                </div>
              );
            }


            // ==================================================
            // Các menu thông thường giữ nguyên
            // ==================================================

            const ItemIcon = item.icon;

            return (
              <NavLink
                key={item.id}
                to={item.path}
                onClick={() => setOpen(false)}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-3 rounded-lg px-4 py-3 text-[13px] font-medium transition-colors border-l-[3px]',

                    isActive
                      ? 'bg-[#e9f3ff] text-primary-700 border-primary-600'
                      : 'text-[#547099] border-transparent hover:bg-slate-50'
                  )
                }
              >

                <ItemIcon size={18} />

                {item.label}

              </NavLink>
            );
          })}

        </nav>


        {/* SIDEBAR FOOTER */}

        <div className="border-t border-slate-100 py-4 px-4 text-center">

          <Hospital
            size={32}
            className="mx-auto mb-2 text-primary-300"
          />

          <div className="text-[10px] font-bold text-slate-600">
            BỆNH VIỆN ĐA KHOA THÀNH PHỐ
          </div>

          <div className="text-[10px] text-slate-400 mt-1">
            SHMS · Staff Prototype v1.0
          </div>

        </div>

      </aside>


      {/* ======================================================
          MAIN CONTENT
      ====================================================== */}

      <div className="flex-1 min-w-0 flex flex-col">

        {/* HEADER */}

        <header className="h-[75px] shrink-0 border-b border-[#e4eaf4] bg-white flex items-center justify-between gap-4 px-4 sm:px-7 sticky top-0 z-20 no-print">

          <div className="flex gap-3 items-center min-w-0">

            <button
              className="lg:hidden p-2 rounded-md hover:bg-slate-100"
              onClick={() => setOpen(true)}
              aria-label="Mở menu"
            >
              <Menu size={22} />
            </button>

            <div className="hidden sm:flex bg-[#f5f8fc] border border-[#e6edf5] items-center rounded-lg gap-2 px-4 w-[min(36vw,500px)] h-10">

              <Search
                size={16}
                className="text-slate-400"
              />

              <input
                placeholder="Tìm kiếm bệnh nhân, mã hồ sơ..."
                aria-label="Tìm kiếm toàn cục"
                className="w-full bg-transparent outline-none text-[12px] placeholder:text-slate-400"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    nav('/appointments');

                    notify(
                      'Sử dụng thanh tìm kiếm tại trang nghiệp vụ.'
                    );
                  }
                }}
              />

            </div>

          </div>


          {/* HEADER RIGHT */}

          <div className="flex items-center gap-3 relative">

            <span className="hidden md:inline-flex px-2 py-1 rounded-md bg-amber-50 text-amber-700 border border-amber-100 text-[10px] font-semibold">
              CHẾ ĐỘ DEMO
            </span>

            <button
              aria-label="Thông báo"
              title="Thông báo demo"
              onClick={() =>
                notify(
                  'Không có thông báo mới trong dữ liệu demo.'
                )
              }
              className="relative p-2 text-slate-500 hover:bg-slate-100 rounded"
            >

              <Bell size={19} />

              <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-rose-500" />

            </button>

            <span className="h-7 w-px bg-slate-200" />


            {/* PROFILE BUTTON */}

            <button
              className="flex items-center gap-2 text-left"
              onClick={() => setProfile((v) => !v)}
            >

              <div className="w-9 h-9 grid place-items-center rounded-full bg-gradient-to-br from-sky-200 to-blue-100 text-blue-700 font-extrabold">
                NV
              </div>

              <div className="hidden sm:block">

                <div className="text-[12px] font-bold">
                  Nhân viên Demo
                </div>

                <div className="text-[11px] text-slate-500">
                  {roles[role].label}
                </div>

              </div>

              <ChevronDown
                size={14}
                className="text-slate-500"
              />

            </button>


            {/* PROFILE DROPDOWN */}

            {profile && (

              <div className="absolute right-0 top-14 bg-white panel w-64 p-4 shadow-xl z-30">

                <div className="text-xs font-bold mb-2">
                  Chuyển vai trò để xem prototype
                </div>

                <select
                  aria-label="Vai trò demo"
                  className="field"
                  value={role}
                  onChange={(e) => {

                    setRole(
                      e.target.value as RoleKey
                    );

                    setProfile(false);

                    nav('/dashboard');
                  }}
                >

                  {(
                    Object.entries(roles) as [
                      RoleKey,
                      { label: string }
                    ][]
                  ).map(([key, entry]) => (

                    <option
                      key={key}
                      value={key}
                    >
                      {entry.label}
                    </option>

                  ))}

                </select>

                <div className="text-[11px] text-slate-500 mt-2">
                  Chỉ mô phỏng quyền giao diện, không thay thế xác thực Backend.
                </div>


                {/* RESET DEMO DATA */}

                <button
                  className="btn-ghost mt-3 w-full"
                  onClick={() => {
                    reset();
                    setProfile(false);
                  }}
                >

                  <RotateCcw size={15} />

                  Khôi phục dữ liệu mẫu

                </button>


                {/* LOGOUT */}

                <button
                  className="btn-ghost mt-2 w-full"
                  onClick={async () => {

                    try {

                      await signOut();

                      setProfile(false);

                      nav('/login', {
                        replace: true,
                      });

                    } catch {

                      notify(
                        'Không thể đăng xuất. Vui lòng thử lại.'
                      );

                    }

                  }}
                >

                  <LogOut size={15} />

                  Đăng xuất

                </button>

              </div>

            )}

          </div>

        </header>


        {/* PAGE CONTENT */}

        <main className="flex-1 w-full max-w-[1710px] mx-auto p-4 md:p-6 lg:p-7">
          <Outlet />
        </main>


        {/* FOOTER */}

        <footer className="px-7 py-4 text-[11px] text-slate-400 border-t border-slate-200 flex flex-wrap gap-2 justify-between">

          <span>
            © SHMS · Hệ thống quản lý khám ngoại trú (không BHYT)
          </span>

          <span>
            Giao diện nguyên mẫu · Dữ liệu giả lập · Không dùng cho vận hành y tế thực tế
          </span>

        </footer>

      </div>

    </div>
  );
}