import { useActionAccess } from '../lib/action-access';
import {AdminPasswordResetPanel} from '../components/StaffPasswordPanels';
import {StaffAccountLockPanel} from '../components/StaffAccountLockPanel';
import { AdminRoleAssignmentPanel } from '../components/AdminRoleAssignmentPanel';
import { AdminRoleCatalogPanel } from '../components/AdminRoleCatalogPanel';
import {StaffAssignmentFields,StaffCatalogFilters,StaffProfileDetails,emptyAssignment} from '../components/StaffAssignmentFields';
import { useState, type FormEvent } from 'react';
import {
  useQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';

import {
  Users,
  UserRoundPlus,
  RefreshCw,
  Eye,
} from 'lucide-react';

import {
  PageHead,
  Panel,
  Badge,
  Field,
  Modal,
  SearchBox,
  SelectBox,
  Empty,
  InfoPair,
} from '../components/UI';

import {
  STAFF_JOB_TYPES,
  listStaffAccounts,
  getStaffAccount,
  createStaffAccount,
  getStaffApiErrorMessage,
  type StaffJobType,
  type StaffAccountStatus,
  type CreateStaffAccountInput,
} from '../features/staff-api';


// [WEB-STAFF-BE: ADDED]
// Nhãn trạng thái tài khoản.
const accountStatusLabels: Record<
  StaffAccountStatus,
  string
> = {
  PENDING: 'Chờ kích hoạt',
  ACTIVE: 'Hoạt động',
  LOCKED: 'Đã khóa',
  DISABLED: 'Ngừng sử dụng',
};

const jobTypeLabels: Record<StaffJobType, string> = {
  DOCTOR: 'Bác sĩ',
  NURSE: 'Điều dưỡng',
  RECEPTIONIST: 'Lễ tân',
  TECHNICIAN: 'Kỹ thuật viên',
  CASHIER: 'Thu ngân',
  PHARMACIST: 'Dược sĩ',
  MANAGER: 'Quản lý',
  ADMIN: 'Quản trị viên',
  OTHER: 'Khác',
};

const initialForm: CreateStaffAccountInput = {
  fullName: '',
  jobType: 'DOCTOR',
  phone: '',
  email: '',
  password: '',
};


export function AccountsPage() {
  const actionAccess = useActionAccess();

  const queryClient = useQueryClient();

  // ============================
  // 1. FILTER STATE
  // ============================

  const [page, setPage] = useState(1);
  const [departmentFilter,setDepartmentFilter]=useState(''),[specialtyFilter,setSpecialtyFilter]=useState('');
  const [assignment,setAssignment]=useState(emptyAssignment);

  const [searchInput, setSearchInput] = useState('');
  const [keyword, setKeyword] = useState('');

  const [accountStatus, setAccountStatus] =
    useState<StaffAccountStatus | 'ALL'>('ALL');

  const [searchError, setSearchError] =
    useState<string | null>(null);


  // ============================
  // 2. MODAL STATE
  // ============================

  const [createOpen, setCreateOpen] = useState(false);

  const [selectedStaffId, setSelectedStaffId] =
    useState<string | null>(null);

  const [form, setForm] =
    useState<CreateStaffAccountInput>(initialForm);

  const [formError, setFormError] =
    useState<string | null>(null);


  // ============================
  // 3. GET STAFF LIST
  // ============================

  const staffQuery = useQuery({
    queryKey: [
      'staff-accounts',
      page,
      keyword,
      accountStatus,departmentFilter,specialtyFilter,
    ],

    queryFn: () =>
      listStaffAccounts({
        page,
        pageSize: 20,
        ...(departmentFilter?{departmentId:departmentFilter}:{}),
        ...(specialtyFilter?{specialtyId:specialtyFilter}:{}),

        ...(keyword ? { q: keyword } : {}),

        ...(accountStatus !== 'ALL'
          ? { accountStatus }
          : {}),
      }),
  });


  // ============================
  // 4. GET STAFF DETAIL
  // ============================

  const detailQuery = useQuery({
    queryKey: ['staff-detail', selectedStaffId],

    queryFn: () => getStaffAccount(selectedStaffId!),

    enabled: selectedStaffId !== null,
  });


  // ============================
  // 5. CREATE STAFF ACCOUNT
  // ============================

  const createMutation = useMutation({
    mutationFn: createStaffAccount,

    onSuccess: async () => {
      setCreateOpen(false);
      setForm(initialForm);
      setAssignment(emptyAssignment());
      setFormError(null);
      setPage(1);

      // Làm mới danh sách từ Backend.
      await queryClient.invalidateQueries({
        queryKey: ['staff-accounts'],
      });
    },
  });


  // ============================
  // 6. HANDLERS
  // ============================

  const handleSearch = (event: FormEvent) => {
    event.preventDefault();

    const q = searchInput.trim();

    if (q.length === 1 || q.length > 100) {
      setSearchError(
        'Từ khóa phải có từ 2 đến 100 ký tự.'
      );
      return;
    }

    setSearchError(null);
    setKeyword(q);
    setPage(1);
  };


  const handleCreate = (event: FormEvent) => {
    event.preventDefault();

    setFormError(null);

    const passwordLength =
      [...form.password].length;

    const passwordBytes =
      new TextEncoder().encode(form.password).length;

    if (
      passwordLength < 12 ||
      passwordBytes > 72
    ) {
      setFormError(
        'Mật khẩu phải có ít nhất 12 ký tự và không vượt 72 byte UTF-8.'
      );
      return;
    }

    createMutation.mutate({
      ...assignment,
      fullName: form.fullName.trim(),
      jobType: form.jobType,
      phone: form.phone.trim(),
      password: form.password,

      ...(form.email?.trim()
        ? { email: form.email.trim() }
        : {}),
    });
  };


  const closeCreateModal = () => {
    if (createMutation.isPending) return;

    setCreateOpen(false);
    setForm(initialForm);
    setAssignment(emptyAssignment());
    setFormError(null);
    createMutation.reset();
  };


  const updateForm = (
    key: keyof CreateStaffAccountInput,
    value: string,
  ) => {
    setForm(previous => ({
      ...previous,
      [key]: value,
    }));
  };


  const list = staffQuery.data?.data ?? [];
  const pagination = staffQuery.data?.pagination;


  // ============================
  // 7. RENDER
  // ============================

  return (
    <>
      <PageHead
        title="Quản lý tài khoản nhân viên"
        desc="Danh sách và thông tin tài khoản được lấy từ IAM Service."
        actions={
          <button
            className="btn-primary"
            onClick={actionAccess.protect("iam.staff.create", () => setCreateOpen(true))} data-required-permission={String(("iam.staff.create"))} disabled={!actionAccess.can("iam.staff.create")}
          >
            <UserRoundPlus size={16} />
            Tạo nhân viên
          </button>
        }
      />


      <AdminRoleCatalogPanel />

      {/* FILTERS */}
      <Panel className="mb-4">
        <StaffCatalogFilters departmentId={departmentFilter} specialtyId={specialtyFilter} onChange={(d,s)=>{setDepartmentFilter(d);setSpecialtyFilter(s);setPage(1);}}/>
        <form
          onSubmit={handleSearch}
          className="grid gap-3 md:grid-cols-12"
        >
          <div className="md:col-span-6">
            <SearchBox
              value={searchInput}
              onChange={setSearchInput}
              placeholder="Mã NV, họ tên, email, số điện thoại..."
            />
          </div>

          <div className="md:col-span-3">
            <SelectBox
              label="Trạng thái tài khoản"
              value={accountStatus}
              onChange={(value) => {
                setAccountStatus(
                  value as StaffAccountStatus | 'ALL'
                );
                setPage(1);
              }}
              options={[
                { value: 'ALL', label: 'Tất cả trạng thái' },
                { value: 'PENDING', label: 'Chờ kích hoạt' },
                { value: 'ACTIVE', label: 'Hoạt động' },
                { value: 'LOCKED', label: 'Đã khóa' },
                { value: 'DISABLED', label: 'Ngừng sử dụng' },
              ]}
            />
          </div>

          <div className="md:col-span-3 flex gap-2">
            <button
              type="submit"
              className="btn-primary"
            >
              Tìm kiếm
            </button>

            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                void staffQuery.refetch();
              }}
              title="Làm mới"
              aria-label="Làm mới danh sách nhân viên"
            >
              <RefreshCw size={16} />
            </button>
          </div>
        </form>

        {searchError && (
          <p
            role="alert"
            className="mt-3 text-sm text-red-600"
          >
            {searchError}
          </p>
        )}
      </Panel>


      {/* STAFF LIST */}
      <Panel
        title="Danh sách nhân viên"
        icon={<Users size={18} />}
      >

        {staffQuery.isPending && (
          <p className="py-8 text-center text-slate-500">
            Đang tải danh sách nhân viên...
          </p>
        )}

        {staffQuery.isError && (
          <div className="rounded-lg bg-red-50 p-4 text-red-700">
            {getStaffApiErrorMessage(staffQuery.error)}
          </div>
        )}

        {staffQuery.isSuccess && (
          <>
            <p className="mb-4 text-sm text-slate-500">
              Tổng kết quả: {pagination?.total ?? 0}
            </p>

            <div className="table-shell">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Mã nhân viên</th>
                    <th>Họ tên</th>
                    <th>Công việc</th>
                    <th>Trạng thái nhân viên</th>
                    <th>Trạng thái tài khoản</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>

                <tbody>
                  {list.map(staff => (
                    <tr key={staff.staffId}>
                      <td className="font-semibold">
                        {staff.staffCode}
                      </td>

                      <td>{staff.fullName}</td>

                      <td>
                        {jobTypeLabels[staff.jobType]}
                      </td>

                      <td>
                        <Badge>
                          {staff.staffStatus}
                        </Badge>
                      </td>

                      <td>
                        <Badge>
                          {accountStatusLabels[
                            staff.account.status
                          ]}
                        </Badge>
                      </td>

                      <td>
                        <button
                          type="button"
                          className="btn-soft"
                          onClick={() =>
                            setSelectedStaffId(staff.staffId)
                          }
                        >
                          <Eye size={15} />
                          Chi tiết
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {list.length === 0 && <Empty />}


            {/* PAGINATION */}
            <div className="mt-5 flex items-center justify-between">
              <span className="text-sm text-slate-500">
                Trang {pagination?.page ?? 1}
                {' / '}
                {Math.max(1, pagination?.totalPages ?? 1)}
              </span>

              <div className="flex gap-2">
                <button
                  className="btn-ghost"
                  disabled={!pagination?.hasPrevious}
                  onClick={() =>
                    setPage(p => Math.max(1, p - 1))
                  }
                >
                  Trước
                </button>

                <button
                  className="btn-ghost"
                  disabled={!pagination?.hasNext}
                  onClick={() =>
                    setPage(p => p + 1)
                  }
                >
                  Sau
                </button>
              </div>
            </div>
          </>
        )}
      </Panel>


      {/* DETAIL MODAL */}
      <Modal
        open={selectedStaffId !== null}
        onClose={() => setSelectedStaffId(null)}
        title="Chi tiết nhân viên"
        size="lg"
      >
        {detailQuery.isPending && (
          <p>Đang tải thông tin nhân viên...</p>
        )}

        {detailQuery.isError && (
          <p className="text-red-600">
            {getStaffApiErrorMessage(detailQuery.error)}
          </p>
        )}

        {detailQuery.data && (
          <div>
            <InfoPair
              name="Mã nhân viên"
              value={detailQuery.data.staffCode}
            />

            <InfoPair
              name="Họ tên"
              value={detailQuery.data.fullName}
            />

            <InfoPair
              name="Công việc"
              value={jobTypeLabels[detailQuery.data.jobType]}
            />
            <StaffProfileDetails key={detailQuery.data.staffId} detail={detailQuery.data}/>
            <AdminRoleAssignmentPanel key={'roles:'+detailQuery.data.staffId} staffId={detailQuery.data.staffId} />
            <StaffAccountLockPanel key={'lock:'+detailQuery.data.staffId} staffId={detailQuery.data.staffId}/>
            <AdminPasswordResetPanel key={'password:'+detailQuery.data.staffId} staffId={detailQuery.data.staffId}/>

            <InfoPair
              name="Số điện thoại"
              value={
                detailQuery.data.account.phone ?? '—'
              }
            />

            <InfoPair
              name="Email"
              value={
                detailQuery.data.account.email ?? '—'
              }
            />

            <InfoPair
              name="Trạng thái hồ sơ"
              value={detailQuery.data.staffStatus}
            />

            <InfoPair
              name="Trạng thái tài khoản"
              value={
                accountStatusLabels[
                  detailQuery.data.account.status
                ]
              }
            />

            <InfoPair
              name="Ngày tạo"
              value={
                detailQuery.data.createdAt
                  ? new Date(
                      detailQuery.data.createdAt
                    ).toLocaleString('vi-VN')
                  : '—'
              }
            />
          </div>
        )}
      </Modal>


      {/* CREATE MODAL */}
      <Modal
        open={createOpen}
        onClose={closeCreateModal}
        title="Tạo tài khoản nhân viên"
        size="lg"
      >
        <form
          onSubmit={actionAccess.protect("iam.staff.create", handleCreate)}
          className="space-y-4"
        >
          <Field label="Mã nhân viên"><input className="field bg-slate-50" value="Tự động phát sinh khi lưu" readOnly /></Field>

          <Field label="Họ tên" required>
            <input
              className="field"
              value={form.fullName}
              onChange={e =>
                updateForm('fullName', e.target.value)
              }
              required
            />
          </Field>

          <Field label="Loại công việc" required>
            <SelectBox
              label="Loại công việc"
              value={form.jobType}
              onChange={value =>
                {updateForm('jobType', value);setAssignment(emptyAssignment());}
              }
              options={STAFF_JOB_TYPES.map(type => ({
                value: type,
                label: jobTypeLabels[type],
              }))}
            />
          </Field>

          <StaffAssignmentFields job={form.jobType} value={assignment} onChange={setAssignment} disabled={createMutation.isPending}/>
          <Field label="Số điện thoại" required>
            <input
              className="field"
              value={form.phone}
              onChange={e =>
                updateForm('phone', e.target.value)
              }
              required
            />
          </Field>

          <Field label="Email">
            <input
              type="email"
              className="field"
              value={form.email ?? ''}
              onChange={e =>
                updateForm('email', e.target.value)
              }
            />
          </Field>

          <Field label="Mật khẩu" required>
            <input
              type="password"
              className="field"
              autoComplete="new-password"
              value={form.password}
              onChange={e =>
                updateForm('password', e.target.value)
              }
              required
            />
          </Field>


          {formError && (
            <p
              role="alert"
              className="text-sm text-red-600"
            >
              {formError}
            </p>
          )}

          {createMutation.isError && (
            <p
              role="alert"
              className="text-sm text-red-600"
            >
              {getStaffApiErrorMessage(
                createMutation.error
              )}
            </p>
          )}


          <div className="flex justify-end gap-2 pt-4">
            <button
              type="button"
              className="btn-ghost"
              onClick={closeCreateModal}
              disabled={createMutation.isPending}
            >
              Hủy
            </button>

            <button
              type="submit"
              className="btn-primary"
              disabled={(createMutation.isPending) || !actionAccess.can("iam.staff.create")} data-required-permission={String(("iam.staff.create"))}
            >
              {createMutation.isPending
                ? 'Đang tạo...'
                : 'Tạo tài khoản'}
            </button>
          </div>
        </form>
      </Modal>
    </>
  );
}