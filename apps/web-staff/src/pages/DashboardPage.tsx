import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { PageHead, Panel, Empty } from '../components/UI';
import { menuGroups, visibleMenuItems } from '../components/Layout';
import { useStaffAccess } from '../lib/staff-access';
import {LiveDashboard} from '../components/reporting/LiveDashboard';

export function DashboardPage(){
 const access=useStaffAccess();
 const quick=visibleMenuItems(access.canOpen).filter(item=>item.id!=='dashboard');
 return <><PageHead title="Tổng quan nhân viên" desc="Chọn công việc cần thực hiện trong phạm vi quyền của bạn."/>
 <LiveDashboard/>
 {!access.ready?<Panel>{access.loading?<p role="status">Đang xác minh quyền truy cập...</p>:<div role="alert"><p>Không thể xác minh quyền. Vui lòng thử lại.</p><button type="button" className="btn-soft mt-3" onClick={()=>void access.reload()}>Tải lại quyền</button></div>}</Panel>:quick.length===0?<Panel><Empty label="Chưa có chức năng được cấp quyền ở cơ sở này."/></Panel>:<div className="space-y-4">{menuGroups.map(g=>{const rows=quick.filter(x=>g.ids.includes(x.id));return rows.length?<Panel key={g.label} title={g.label}><div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">{rows.map(item=><Link key={item.id} to={item.path} className="group flex items-center gap-3 p-4 min-h-[72px] rounded-xl border border-slate-200 hover:border-primary-600 hover:bg-primary-50"><span className="grid place-items-center w-10 h-10 rounded-lg bg-primary-50 text-primary-700 shrink-0"><item.icon size={20} aria-hidden="true"/></span><span className="font-semibold min-w-0 flex-1">{item.label}</span><ArrowRight size={17} className="text-primary-700 shrink-0" aria-hidden="true"/></Link>)}</div></Panel>:null})}</div>}
 <p className="muted mt-4">Chỉ số tổng quan phục vụ điều phối công việc. Dùng màn hình nghiệp vụ để thực hiện thao tác và xác minh dữ liệu chi tiết.</p></>;
}
