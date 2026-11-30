import { Link } from 'react-router-dom';
import { PageHead, Panel } from '../components/UI';
import { menuItems } from '../components/Layout';
import { useStaffAccess } from '../lib/staff-access';

/** Until real dashboard metrics are integrated, do not display mock clinical/financial figures. */
export function DashboardPage() {
  const access = useStaffAccess();
  const quick = menuItems.filter(item => item.path !== '/dashboard' && item.id !== 'schedules' && access.canOpen(item.path));
  return <>
    <PageHead title="Tổng quan nhân viên" desc="Chọn chức năng được cấp quyền từ IAM." />
    <Panel title="Thao tác nhanh">
      {quick.length === 0 ? <p>Chưa có chức năng được cấp quyền ở phạm vi cơ sở.</p> :
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {quick.map(item => <Link key={item.path} to={item.path} className="btn-soft flex items-center gap-2 p-4"><item.icon size={20} />{item.label}</Link>)}
        </div>}
      <p className="muted mt-4">Số liệu tổng quan thực tế sẽ được tích hợp ở giai đoạn báo cáo.</p>
    </Panel>
  </>;
}
