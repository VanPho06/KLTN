import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes, Navigate, Link, Outlet } from 'react-router-dom';
import { StoreProvider, useStore } from '../mock/Store';
import { StaffLayout, RequireModule } from '../components/Layout';
import { roles, type ModuleKey, type RoleKey } from '../mock/data';
import { DashboardPage } from '../pages/DashboardPage';
import { AppointmentsPage } from '../pages/AppointmentsPage';
import { QueueRealPage } from '../pages/QueueRealPage';
import { ClinicalWorkspacePage } from '../pages/ClinicalWorkspacePage';
import { NursingPage } from '../pages/NursingPage';
import { LaboratoryPage, ConsultationsPage } from '../pages/DiagnosticsPages';
import { PaymentsPage, PharmacyPage } from '../pages/FinancialPages';
import {  ReportsPage,  } from '../pages/ManagementPages';
import { AccountsPage } from '../pages/AccountsPage';
import {FacilitySettingsPage} from '../pages/FacilitySettingsPage'
import { LoginPage } from '../pages/LoginPage';
import { StaffActivationPage } from '../pages/StaffActivationPage';
import { DepartmentsPage } from '../pages/DepartmentsPage';
import { AuthProvider, useAuth } from '../lib/AuthContext';
import { SpecialtiesPage } from '../pages/SpecialtiesPage';
// [S2.7 ROOMS: ADDED]
import { RoomsPage } from '../pages/RoomsPage';
// [S2.8: ADDED]
import { ServiceCatalogPage } from '../pages/ServiceCatalogPage';
import { DoctorSchedulesPage } from '../pages/DoctorSchedulesPage';
import { AppointmentSlotsPage } from '../pages/AppointmentSlotsPage';
import { AiSchedulingPreviewPage } from '../pages/AiSchedulingPreviewPage';
import { ReceptionRealPage } from '../pages/ReceptionRealPage';
import AiSchedulingPage from '../pages/AiSchedulingPage';
import { JourneyAiPage } from '../pages/JourneyAiPage';
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });
// function LoginDemo() { const { role, setRole } = useStore(); return <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 via-white to-emerald-50 p-5"><div className="panel p-9 w-full max-w-md"><div className="w-14 h-14 rounded-2xl bg-primary-600 text-white text-2xl grid place-items-center mb-5">✚</div><h1 className="text-2xl font-extrabold mb-1">SHMS Staff Portal</h1><p className="muted mb-6">Đăng nhập thử giao diện nhân viên bệnh viện</p><label className="field-label">Vai trò mô phỏng</label><select className="field mb-4" value={role} onChange={e => setRole(e.target.value as RoleKey)}>{(Object.keys(roles) as RoleKey[]).map(x => <option value={x} key={x}>{roles[x].label}</option>)}</select><Link to="/dashboard" className="btn-primary w-full">Vào hệ thống demo →</Link><p className="text-[11px] text-slate-400 mt-5">Prototype không yêu cầu mật khẩu và không liên kết IAM thật. Khi tích hợp, thay bằng StaffLoginPage + AuthProvider thực tế.</p></div></div> }



const pages: { path: string; module: ModuleKey; node: ReactElement }[] = [
    { path: 'dashboard', module: 'dashboard', node: <DashboardPage /> },
    { path: 'appointments', module: 'appointments', node: <AppointmentsPage /> },
    { path: 'reception', module: 'reception', node: <ReceptionRealPage /> },
    { path: 'queue', module: 'queue', node: <QueueRealPage /> },
    { path: 'nursing', module: 'nursing', node: <NursingPage /> },
    { path: 'examinations', module: 'examinations', node: <ClinicalWorkspacePage /> },
    { path: 'laboratory', module: 'laboratory', node: <LaboratoryPage /> },
    { path: 'consultations', module: 'consultations', node: <ConsultationsPage /> },
    { path: 'payments', module: 'payments', node: <PaymentsPage /> },
    { path: 'pharmacy', module: 'pharmacy', node: <PharmacyPage /> },
    { path: 'accounts', module: 'accounts', node: <AccountsPage /> },
    { path: 'reports', module: 'reports', node: <ReportsPage /> },
    { path: 'settings', module: 'settings', node: <FacilitySettingsPage /> },
    { path: 'settings/departments', module: 'settings', node: <DepartmentsPage />},
    // [S2-SPECIALTY: ADDED]
    { path: 'settings/specialties', module: 'settings', node: <SpecialtiesPage />},
    // [S2.7 ROOMS: ADDED]
    { path: 'settings/rooms', module: 'settings', node: <RoomsPage />},
    // [S2.8: ADDED]
    { path: 'settings/services', module: 'settings', node: <ServiceCatalogPage />},
    // [S2.9: ADDED]
    { path: 'scheduling/schedules', module: 'settings', node: <DoctorSchedulesPage />,},
    { path: 'scheduling/slots', module: 'settings', node: <AppointmentSlotsPage />},
    { path: 'scheduling/ai-preview', module: 'settings', node: <AiSchedulingPreviewPage/>},
    {path: 'scheduling/ai-proposals',module: 'settings',node: <AiSchedulingPage />},
    {path: 'journeys/ai',module: 'settings',node: <JourneyAiPage />},
    
];
function Toast() {
    const { toast } = useStore();
    return toast ? <div
        role="status"
        className="fixed z-[120] bottom-6 right-5 bg-[#142b4c] text-white text-sm px-5 py-3 rounded-xl shadow-xl max-w-[350px]">
        {toast}
    </div> : null
}
function Forbidden() { const { role } = useStore(); return <div className="min-h-[65vh] grid place-items-center"><div className="panel max-w-lg text-center p-10"><div className="text-5xl mb-4">🔒</div><h1 className="text-2xl font-bold mb-2">Không có quyền truy cập</h1><p className="muted mb-5">Vai trò <strong>{roles[role].label}</strong> không được mở chức năng này trong cấu hình quyền demo. Hãy đổi vai trò ở góc trên bên phải để khám phá các workspace.</p><Link className="btn-primary" to="/dashboard">Về tổng quan</Link></div></div> }
function RequireAuth() {
    const { session } = useAuth();

    // Đang kiểm tra refresh session.
    if (session.status === 'loading') {
        return (
            <div className="min-h-screen flex items-center justify-center">
                <p className="text-slate-600">
                    Đang kiểm tra phiên đăng nhập...
                </p>
            </div>
        );
    }

    // Chưa đăng nhập.
    if (session.status === 'guest') {
        return <Navigate to="/login" replace />;
    }

    // Đã đăng nhập bằng tài khoản STAFF.
    return <Outlet />;
}
function RoutesInner() {
    return <>
        <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/staff-activation" element={<StaffActivationPage />} />
            <Route element={<RequireAuth />}>
                <Route element={<StaffLayout />}>
                    <Route index element={<Navigate to="/dashboard" replace />} />
                    {pages.map(p =>
                        (p.module === 'nursing' || p.module === 'examinations' ||p.module === 'journeys')
                        ? <Route key={p.path} path={p.path} element={p.node} />
                        : <Route key={p.path} element={<RequireModule module={p.module} />}>
                            <Route path={p.path} element={p.node} />
                        </Route>)}
                    <Route path="403" element={<Forbidden />} />
                    <Route path="*" element={<Navigate to="/dashboard" replace />} />
                </Route>
            </Route>
        </Routes>
        <Toast /></>
}
// [WEB-STAFF-BE: ADDED]

// [WEB-STAFF-BE: END]
export default function App() {
    return (
        <QueryClientProvider client={queryClient}>
            <AuthProvider>
                <StoreProvider>
                    <BrowserRouter>
                        <RoutesInner />
                    </BrowserRouter>
                </StoreProvider>
            </AuthProvider>
        </QueryClientProvider>
    );
}