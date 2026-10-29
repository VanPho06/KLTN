import type { FormEvent } from 'react';

import { useEffect, useState } from 'react';

import {
  Users,
  UserRoundPlus,
  LockKeyhole,
  UnlockKeyhole,
  Settings,
  ShieldCheck,
  Eye,
  BarChart3,
  Download,
  Coins,
  ClipboardList,
  Activity,
  Save,
  RotateCcw,
} from 'lucide-react';

import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import {
  PageHead,
  Panel,
  Badge,
  Field,
  Metric,
  SearchBox,
  SelectBox,
  InfoPair,
  Modal,
} from '../components/UI';

import { useStore } from '../mock/Store';

import {
  jobLabels,
  money,
  invoiceStatus,
  invoiceTotal,
  patientOf,
  type Staff,
} from '../mock/data';

import { downloadCsv } from '../lib/utils';

const initial = {
  code: '',
  name: '',
  jobType: 'DOCTOR',
  phone: '',
  email: '',
  password: '',
};

export function AccountsPage() {

  const { state, addStaff, toggleStaff, assignRole, notify } = useStore();
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('ALL');
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<Staff | null>(null);
  const [form, setForm] = useState(initial);
  const [roleDraft, setRoleDraft] = useState('');

  const list = state.staff.filter(
    (s) =>
      (status === 'ALL' || s.accountStatus === status) &&
      [s.code, s.name, s.email, s.phone, jobLabels[s.jobType] ?? s.jobType]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase()),
  );

  const save = (e: FormEvent) => {
    e.preventDefault();
    const phone = form.phone.replace(/\s/g, '');
    if (!/^0\d{9}$/.test(phone)) {
      notify('Số điện thoại demo phải có 10 chữ số và bắt đầu bằng 0.');
      return;
    }
    if (
      state.staff.some(
        (s) =>
          s.code.toLowerCase() === form.code.trim().toLowerCase() ||
          s.phone === phone ||
          Boolean(form.email && s.email.toLowerCase() === form.email.toLowerCase()),
      )
    ) {
      notify('Mã nhân viên, số điện thoại hoặc email đã tồn tại.');
      return;
    }
    if (form.password.length < 8) {
      notify('Mật khẩu demo phải có ít nhất 8 ký tự.');
      return;
    }
    addStaff({
      code: form.code.trim(),
      name: form.name.trim(),
      jobType: form.jobType,
      phone,
      email: form.email.trim().toLowerCase(),
      role: 'Chưa gán',
    });
    setForm(initial);
    setOpen(false);
  };

  return (
    <>
      <PageHead
        title="Quản lý tài khoản nhân viên"
        desc="Theo dõi trạng thái account, thông tin nhân viên và phân quyền nội bộ."
        actions={<button className="btn-primary" onClick={() => setOpen(true)}><UserRoundPlus size={16} />Tạo tài khoản nhân viên</button>}
      />

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 mb-4">
        <Metric
          title="Tổng nhân viên"
          value={state.staff.length}
          note="Hồ sơ trong hệ thống demo"
          icon={<Users />}
        />
        <Metric
          title="Chờ xác thực"
          value={state.staff.filter(x => x.accountStatus === 'PENDING').length}
          note="Account chưa kích hoạt"
          icon={<UserRoundPlus />}
          tone="orange"
        />
        <Metric
          title="Đang hoạt động"
          value={state.staff.filter(x => x.accountStatus === 'ACTIVE').length}
          note="Account có thể đăng nhập"
          icon={<ShieldCheck />}
          tone="green"
        />
        <Metric
          title="Đã khóa"
          value={state.staff.filter(x => x.accountStatus === 'LOCKED').length}
          note="Account bị khóa"
          icon={<LockKeyhole />}
          tone="purple"
        />
      </div>

      <Panel className="mb-4">
        <div className="grid md:grid-cols-3 gap-3">
          <SearchBox
            className="md:col-span-2"
            value={query}
            onChange={setQuery}
            placeholder="Mã NV, họ tên, số điện thoại, email..."
          />
          <SelectBox
            value={status}
            onChange={setStatus}
            label="Trạng thái tài khoản"
            options={[{ value: 'ALL', label: 'Tất cả trạng thái' }, { value: 'PENDING', label: 'Chờ xác thực' }, { value: 'ACTIVE', label: 'Đang hoạt động' }, { value: 'LOCKED', label: 'Đã khóa' }]}
          />
        </div>
      </Panel>

      <Panel
        title={`Danh sách nhân viên (${list.length})`}
        icon={<Users size={18} />}
        action={<button
          className="btn-ghost"
          onClick={() => downloadCsv('danh-sach-staff.csv', ['Mã NV', 'Họ tên', 'Công việc', 'Điện thoại', 'Email', 'Trạng thái'], list.map(s => [s.code, s.name, jobLabels[s.jobType] ?? s.jobType, s.phone, s.email, s.accountStatus]))}
        ><Download size={15} />CSV</button>}
        noPad
      >
        <div className="table-shell">
          <table className="data-table">
            <thead>
              <tr>
                <th>Mã NV</th>
                <th>Họ tên</th>
                <th>Loại công việc</th>
                <th>Số điện thoại</th>
                <th>Email</th>
                <th>Trạng thái account</th>
                <th>Trạng thái staff</th>
                <th>Vai trò</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {list.map(s => <tr key={s.id}>
                <td className="font-bold text-primary-600">
                  {s.code}
                </td>
                <td className="font-bold">
                  {s.name}
                </td>
                <td>
                  {jobLabels[s.jobType] ?? s.jobType}
                </td>
                <td>
                  {s.phone}
                </td>
                <td>
                  {s.email || '—'}
                </td>
                <td>
                  <Badge tone={s.accountStatus === 'ACTIVE' ? 'green' : s.accountStatus === 'PENDING' ? 'orange' : 'red'}>
                    {s.accountStatus === 'ACTIVE' ? 'Đang hoạt động' : s.accountStatus === 'PENDING' ? 'Chờ xác thực' : 'Đã khóa'}
                  </Badge>
                </td>
                <td>
                  <Badge tone={s.staffStatus === 'ACTIVE' ? 'green' : 'red'}>
                    {s.staffStatus}
                  </Badge>
                </td>
                <td>
                  <Badge tone="blue">
                    {s.role}
                  </Badge>
                </td>
                <td>
                  <button className="btn-soft !py-1.5" onClick={() => {
                    setDetail(s);
                    setRoleDraft(s.role)
                  }}><Eye size={14} />Chi tiết</button>
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </Panel>

      <Modal open={open} onClose={() => setOpen(false)} title="Tạo tài khoản nhân viên" size="lg">
        <form className="grid grid-cols-1 sm:grid-cols-2 gap-4" onSubmit={save}>
          <Field label="Mã nhân viên" required>
            <input
              required
              className="field"
              value={form.code}
              onChange={e => setForm(v => ({ ...v, code: e.target.value }))}
              placeholder="BS001"
            />
          </Field>
          <Field label="Họ và tên" required>
            <input
              required
              className="field"
              value={form.name}
              onChange={e => setForm(v => ({ ...v, name: e.target.value }))}
              placeholder="Nguyễn Văn A"
            />
          </Field>
          <Field label="Loại công việc" required>
            <SelectBox
              value={form.jobType}
              onChange={x => setForm(v => ({ ...v, jobType: x }))}
              options={Object.entries(jobLabels).map(([value, label]) => ({ value, label }))}
            />
          </Field>
          <Field label="Số điện thoại" required>
            <input
              required
              className="field"
              value={form.phone}
              onChange={e => setForm(v => ({ ...v, phone: e.target.value }))}
              placeholder="09xxxxxxxx"
            />
          </Field>
          <Field label="Email (tùy chọn)">
            <input
              type="email"
              className="field"
              value={form.email}
              onChange={e => setForm(v => ({ ...v, email: e.target.value }))}
              placeholder="staff@example.com"
            />
          </Field>
          <Field
            label="Mật khẩu khởi tạo"
            required
            hint="Prototype không lưu mật khẩu. Backend phải hash trước khi lưu."
          >
            <input
              type="password"
              minLength={8}
              required
              className="field"
              value={form.password}
              onChange={e => setForm(v => ({ ...v, password: e.target.value }))}
              autoComplete="new-password"
            />
          </Field>
          <div className="sm:col-span-2 text-xs bg-blue-50 text-blue-700 rounded-lg p-3">Hệ thống tạo <b>STAFF / PENDING</b>. Phân quyền được xử lý riêng sau khi tạo account; <b>actorAccountId</b>, <b>facilityId</b>, <b>passwordHash</b> không phải dữ liệu form gửi lên.</div>
          <div className="sm:col-span-2 flex gap-2 justify-end">
            <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>Hủy</button>
            <button type="submit" className="btn-primary">Tạo tài khoản</button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(detail)}
        title={`Chi tiết tài khoản · ${detail?.code ?? ''}`}
        onClose={() => setDetail(null)}
      >
        <div className="space-y-1">
          <InfoPair name="Họ và tên" value={detail?.name} />
          <InfoPair name="Công việc" value={detail && jobLabels[detail.jobType]} />
          <InfoPair name="Điện thoại" value={detail?.phone} />
          <InfoPair name="Email" value={detail?.email || '—'} />
          <InfoPair name="Trạng thái account" value={<Badge>
            {detail?.accountStatus}
          </Badge>} />
          <InfoPair name="Vai trò" value={detail?.role} />
        </div>
        <div className="border-t pt-4 mt-4">
          <Field label="Vai trò (demo — gán RoleAssignment bằng API riêng)">
            <SelectBox
              label="Vai trò"
              value={roleDraft}
              onChange={setRoleDraft}
              options={['Chưa gán', 'Admin', 'Manager', 'Receptionist', 'Doctor', 'Nurse', 'Technician', 'Cashier', 'Pharmacist'].map(x => ({ value: x, label: x }))}
            />
          </Field>
          <button
            className="btn-soft w-full mt-3"
            onClick={() => {
              if (detail) {
                assignRole(detail.id, roleDraft);
                setDetail({ ...detail, role: roleDraft })
              }
            }}
          >Lưu vai trò demo</button>
        </div>
        <div className="border-t pt-4 mt-4">
          <button
            disabled={detail?.accountStatus === 'PENDING'}
            className={detail?.accountStatus === 'LOCKED' ? 'btn-soft w-full' : 'btn-danger w-full'}
            onClick={() => {
              if (detail) {
                toggleStaff(detail.id);
                setDetail({ ...detail, accountStatus: detail.accountStatus === 'LOCKED' ? 'ACTIVE' : 'LOCKED' })
              }
            }}
          >
            {detail?.accountStatus === 'LOCKED' ? <UnlockKeyhole size={16} /> : <LockKeyhole size={16} />}
            {detail?.accountStatus === 'LOCKED' ? 'Mở khóa tài khoản' : 'Khóa tài khoản'}
          </button>
        </div>
      </Modal>

    </>
  );
}

const series = [
  { time: 'T2', visits: 45, revenue: 12 },
  { time: 'T3', visits: 52, revenue: 16 },
  { time: 'T4', visits: 48, revenue: 15 },
  { time: 'T5', visits: 65, revenue: 21 },
  { time: 'T6', visits: 57, revenue: 19 },
  { time: 'T7', visits: 73, revenue: 25 },
  { time: 'CN', visits: 62, revenue: 23 },
];

export function ReportsPage() {
  const { state } = useStore();
  const [period, setPeriod] = useState('7 ngày qua');
  const totalRevenue = state.invoices.reduce((sum, i) => sum + i.paid, 0);
  return (
    <>
      <PageHead
        title="Báo cáo & thống kê"
        desc="Doanh thu, lượt khám, lịch hẹn và công nợ theo kỳ."
        actions={<>
          <SelectBox
            value={period}
            onChange={setPeriod}
            label="Khoảng thời gian"
            options={['Hôm nay', '7 ngày qua', '30 ngày qua'].map(x => ({ value: x, label: x }))}
          />
          <button
            className="btn-soft"
            onClick={() => downloadCsv('bao-cao-doanh-thu.csv', ['Mã hóa đơn', 'Bệnh nhân', 'Tổng tiền', 'Đã thu', 'Còn phải thu'], state.invoices.map(i => [i.id, patientOf(state, i.patientId)?.name ?? '', invoiceTotal(i), i.paid, Math.max(0, invoiceTotal(i) - i.paid)]))}
          ><Download size={16} />Xuất báo cáo</button>
        </>}
      />

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 mb-4">
        <Metric
          title="Tổng đã thu"
          value={money(totalRevenue)}
          note="Doanh thu thu được trong dữ liệu demo"
          icon={<Coins />}
          tone="green"
        />
        <Metric
          title="Còn phải thu"
          value={money(state.invoices.reduce((n, i) => n + Math.max(0, invoiceTotal(i) - i.paid), 0))}
          note="Công nợ chưa thu"
          icon={<Activity />}
          tone="orange"
        />
        <Metric
          title="Tổng lịch hẹn"
          value={state.appointments.length}
          note="Trong dữ liệu hiện tại"
          icon={<ClipboardList />}
          tone="blue"
        />
        <Metric
          title="Lượt trong hàng chờ"
          value={state.queue.length}
          note="Tổng lượt tiếp nhận demo"
          icon={<Users />}
          tone="purple"
        />
      </div>

      <div className="grid xl:grid-cols-2 gap-4 mb-4">
        <Panel title="Xu hướng doanh thu (dữ liệu minh họa)" icon={<BarChart3 size={18} />}>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series}>
                <defs>
                  <linearGradient id="rpt" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#12b981" stopOpacity={.3} />
                    <stop offset="1" stopColor="#12b981" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#eff2f8" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="time" fontSize={11} />
                <YAxis fontSize={11} />
                <Tooltip formatter={v => `${v} triệu`} />
                <Area
                  type="monotone"
                  stroke="#11b880"
                  strokeWidth={3}
                  fill="url(#rpt)"
                  dataKey="revenue"
                  name="Doanh thu mẫu"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel title="Lượt khám theo ngày (dữ liệu minh họa)" icon={<Activity size={18} />}>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={series}>
                <CartesianGrid stroke="#eff2f8" vertical={false} strokeDasharray="3 3" />
                <XAxis dataKey="time" fontSize={11} />
                <YAxis fontSize={11} />
                <Tooltip />
                <Bar dataKey="visits" name="Lượt khám mẫu" fill="#2785ef" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      <Panel title="Chi tiết công nợ" icon={<Coins size={18} />} noPad>
        <div className="table-shell">
          <table className="data-table">
            <thead>
              <tr>
                <th>Hóa đơn</th>
                <th>Bệnh nhân</th>
                <th>Tổng thanh toán</th>
                <th>Đã thu</th>
                <th>Còn phải thu</th>
                <th>Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {state.invoices.map(i => <tr key={i.id}>
                <td className="font-bold text-primary-600">
                  {i.id}
                </td>
                <td>
                  {patientOf(state, i.patientId)?.name}
                </td>
                <td>
                  {money(invoiceTotal(i))}
                </td>
                <td>
                  {money(i.paid)}
                </td>
                <td className="font-bold text-rose-600">
                  {money(Math.max(0, invoiceTotal(i) - i.paid))}
                </td>
                <td>
                  <Badge>
                    {invoiceStatus(i)}
                  </Badge>
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}

export function SettingsPage() {
  const { state, saveSettings, reset } = useStore();
  const [settings, setSettings] = useState(state.settings);
  const [tab, setTab] = useState('Chung');
  useEffect(() => setSettings(state.settings), [state.settings]);
  const update = (key: keyof typeof settings, val: string | boolean) => setSettings(s => ({ ...s, [key]: val }));
  return (
    <>
      <PageHead
        title="Cấu hình hệ thống"
        desc="Thiết lập cơ sở, quy tắc tiếp nhận và tham số mặc định trong prototype."
      />

      <div className="flex gap-2 flex-wrap mb-4">
        {['Chung', 'Lịch hẹn', 'Hàng chờ', 'Phân quyền'].map(t => <button key={t} onClick={() => setTab(t)} className={tab === t ? 'btn-primary' : 'btn-ghost'}>
          {t}
        </button>)}
      </div>
      <div className="max-w-3xl">
        <Panel title={`Thiết lập ${tab.toLowerCase()}`} icon={<Settings size={18} />}>
          <div className="space-y-5">
            {tab === 'Chung' ? <>
              <Field label="Tên cơ sở khám bệnh">
                <input
                  className="field"
                  value={settings.clinicName}
                  onChange={e => update('clinicName', e.target.value)}
                />
              </Field>
              <Field label="Phí khám mặc định (đồng)">
                <input
                  type="number"
                  min="0"
                  className="field"
                  value={settings.examFee}
                  onChange={e => update('examFee', e.target.value)}
                />
              </Field>
              <div className="bg-blue-50 p-4 rounded-xl text-xs text-blue-700">SHMS đang thực hiện phạm vi khám ngoại trú không BHYT. Giá dịch vụ thực tế và danh mục phải được quản lý trên Backend.</div>
            </> : tab === 'Lịch hẹn' ? <Field label="Gửi nhắc trước lịch hẹn (giờ)">
              <input
                type="number"
                min="1"
                max="168"
                className="field"
                value={settings.reminderHours}
                onChange={e => update('reminderHours', e.target.value)}
              />
            </Field> : tab === 'Hàng chờ' ? <label className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={settings.queueAuto}
                onChange={e => update('queueAuto', e.target.checked)}
                className="accent-blue-600 w-4 h-4"
              />
              <div>
                <div className="font-semibold text-sm">Sắp xếp hàng chờ tự động</div>
                <p className="muted">Bất kỳ thay đổi thủ công nào cần ghi lý do và nhật ký thao tác.</p>
              </div>
            </label> : <div className="space-y-3">
              <p className="text-sm">Quyền nhân viên được quản lý bằng Role, RoleAssignment và Permission trong IAM Service.</p>
              <div className="bg-amber-50 text-amber-700 rounded-lg p-4 text-xs">Đây không phải màn hình cấu hình quyền thực tế. Chỉ Backend mới có quyền xác nhận role assignment theo facility/scope.</div>
            </div>}
            <div className="flex gap-2 justify-end border-t pt-4">
              <button className="btn-ghost" onClick={reset}><RotateCcw size={16} />Reset dữ liệu mẫu</button>
              <button className="btn-primary" onClick={() => saveSettings(settings)}><Save size={16} />Lưu cấu hình</button>
            </div>
          </div>
        </Panel>
      </div>

    </>
  );
}
