import { useActionAccess } from '../lib/action-access';
// [S2-SPECIALTY: ADDED]
// Quản lý chuyên khoa - kết nối Access Service qua API Gateway.

import { useState, type FormEvent } from 'react';
import {AuthorizedLink as Link} from '../components/WorkspaceTools';
import {
  useQuery,
  useMutation,
  useQueryClient,
  keepPreviousData,
} from '@tanstack/react-query';
import axios from 'axios';
import { Building2, Plus, RefreshCw, Pencil, Save } from 'lucide-react';

import {
  PageHead,
  Panel,
  Badge,
  Empty,
  Modal,
  Field,
  InfoPair,
  SelectBox,
} from '../components/UI';

import {
  listSpecialties,
  getSpecialty,
  createSpecialty,
  updateSpecialty,
  setSpecialtyStatus,
  loadAllDepartmentsForSpecialties,
  type Specialty,
  type SpecialtyStatus,
  type CreateSpecialtyInput,
  type UpdateSpecialtyInput,
  type SetSpecialtyStatusInput,
} from '../features/specialties-api';

const PAGE_LIMIT = 10;

type StatusFilter = 'ALL' | SpecialtyStatus;

interface EditForm {
  name: string;
  description: string;
  originalName: string;
  originalDescription: string;
  expectedVersion: number;
}

function emptyCreateForm(): CreateSpecialtyInput {
  return {
    specialtyCode: '',
    name: '',
    departmentId: '',
    description: '',
  };
}

function validText(value: string, max: number): boolean {
  const text = value.trim();

  return (
    text.length >= 1 &&
    text.length <= max &&
    !/[\u0000-\u001f]/.test(value)
  );
}

function apiErrorMessage(
  error: unknown,
  forbiddenMessage: string
): string {
  if (!axios.isAxiosError(error)) {
    return error instanceof Error
      ? error.message
      : 'Đã xảy ra lỗi không xác định.';
  }

  if (!error.response) {
    return 'Không thể kết nối API Gateway hoặc Access Service.';
  }

  const body = error.response.data as {
    error?: { code?: string; message?: string };
  } | undefined;

  const code = body?.error?.code;

  if (error.response.status === 403) return forbiddenMessage;

  if (code === 'CATALOG_CODE_CONFLICT') {
    return 'Mã chuyên khoa đã tồn tại trong cơ sở.';
  }

  if (code === 'VERSION_CONFLICT') {
    return 'Dữ liệu đã được người khác cập nhật. Hãy tải lại trước khi tiếp tục.';
  }

  if (code === 'INVALID_REFERENCE') {
    return body?.error?.message ??
      'Khoa được chọn không hợp lệ hoặc không còn hoạt động.';
  }

  if (code === 'CATALOG_IN_USE') {
    return body?.error?.message ??
      'Chuyên khoa đang được sử dụng, chưa thể ngừng hoạt động.';
  }

  return body?.error?.message ?? 'Không thể hoàn thành yêu cầu.';
}

export function SpecialtiesPage() {
  const actionAccess = useActionAccess();
  const queryClient = useQueryClient();

  // =====================================================
  // 1. LIST STATE
  // =====================================================

  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState<StatusFilter>('ALL');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [searchError, setSearchError] = useState('');
  const [notice, setNotice] = useState('');

  // =====================================================
  // 2. DETAIL / EDIT STATE
  // =====================================================

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState<EditForm | null>(null);
  const [editError, setEditError] = useState('');

  // =====================================================
  // 3. CREATE STATE
  // =====================================================

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] =
    useState<CreateSpecialtyInput>(emptyCreateForm());
  const [createError, setCreateError] = useState('');

  // =====================================================
  // 4. STATUS STATE
  // =====================================================

  const [statusTarget, setStatusTarget] = useState<Specialty | null>(null);
  const [statusReason, setStatusReason] = useState('');
  const [statusError, setStatusError] = useState('');

  // =====================================================
  // 5. READ QUERIES
  // =====================================================

  // [S2-SPECIALTY: READ DEPARTMENTS]
  const departmentsQuery = useQuery({
    queryKey: ['departments', 'all-for-specialties'],
    queryFn: loadAllDepartmentsForSpecialties,
    retry: false,
    staleTime: 30_000,
  });

  // [S2-SPECIALTY: LIST]
  const specialtiesQuery = useQuery({
    queryKey: [
      'specialties',
      page,
      keyword,
      status,
      departmentFilter,
    ],

    queryFn: () =>
      listSpecialties({
        page,
        limit: PAGE_LIMIT,
        ...(keyword ? { q: keyword } : {}),
        ...(status !== 'ALL' ? { status } : {}),
        ...(departmentFilter
          ? { departmentId: departmentFilter }
          : {}),
      }),

    placeholderData: keepPreviousData,
    retry: false,
  });

  // [S2-SPECIALTY: DETAIL]
  const detailQuery = useQuery({
    queryKey: ['specialty', selectedId],

    queryFn: () => {
      if (!selectedId) throw new Error('Chưa chọn chuyên khoa.');
      return getSpecialty(selectedId);
    },

    enabled: selectedId !== null,
    retry: false,
  });

  const departments = departmentsQuery.data ?? [];

  const activeDepartments = departments.filter(
    (item) => item.status === 'ACTIVE'
  );

  const departmentNames = new Map<string, string>(
    departments.map((item): [string, string] => [
      item.id,
      item.name,
    ])
  );

  const specialties = specialtiesQuery.data?.data ?? [];
  const pagination = specialtiesQuery.data?.pagination;

  // =====================================================
  // 6. LIST HANDLERS
  // =====================================================

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const value = searchInput.trim();

    if (value.length > 80) {
      setSearchError('Từ khóa tối đa 80 ký tự.');
      return;
    }

    setSearchError('');
    setKeyword(value);
    setPage(1);
  }

  function closeDetail() {
    if (updateMutation.isPending) return;

    setSelectedId(null);
    setIsEditing(false);
    setEditForm(null);
    setEditError('');
  }

  // =====================================================
  // 7. CREATE MUTATION
  // =====================================================

  // [S2-SPECIALTY: CREATE]
  const createMutation = useMutation({
    mutationFn: createSpecialty,

    onSuccess: async ({ data }) => {
      setCreateOpen(false);
      setCreateForm(emptyCreateForm());
      setCreateError('');
      setNotice(`Đã tạo chuyên khoa "${data.name}" thành công.`);

      await queryClient.invalidateQueries({
        queryKey: ['specialties'],
      });
    },

    onError: (error: unknown) => {
      setCreateError(
        apiErrorMessage(error, 'Bạn không có quyền tạo chuyên khoa.')
      );
    },
  });

  function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (createMutation.isPending) return;

    setCreateError('');

    const specialtyCode =
      createForm.specialtyCode.trim().toUpperCase();
    const name = createForm.name.trim();
    const description = createForm.description?.trim() ?? '';

    if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(specialtyCode)) {
      setCreateError(
        'Mã chuyên khoa phải có 1–40 ký tự: A–Z, 0–9, _ hoặc -.'
      );
      return;
    }

    if (!validText(name, 150)) {
      setCreateError('Tên chuyên khoa phải có 1–150 ký tự.');
      return;
    }

    if (
      description.length > 1000 ||
      /[\u0000-\u001f]/.test(description)
    ) {
      setCreateError(
        'Mô tả tối đa 1000 ký tự, không chứa ký tự điều khiển.'
      );
      return;
    }

    if (
      !activeDepartments.some(
        (item) => item.id === createForm.departmentId
      )
    ) {
      setCreateError('Vui lòng chọn một khoa đang hoạt động.');
      return;
    }

    createMutation.mutate({
      specialtyCode,
      name,
      departmentId: createForm.departmentId,
      description: description || null,
    });
  }

  // =====================================================
  // 8. EDIT MUTATION
  // =====================================================

  // [S2-SPECIALTY: UPDATE]
  const updateMutation = useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: UpdateSpecialtyInput;
    }) => updateSpecialty(id, input),

    onSuccess: async ({ data, changed }, variables) => {
      setIsEditing(false);
      setEditForm(null);
      setEditError('');

      setNotice(
        changed
          ? `Đã cập nhật chuyên khoa "${data.name}".`
          : 'Thông tin chuyên khoa không thay đổi.'
      );

      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['specialties'],
        }),
        queryClient.invalidateQueries({
          queryKey: ['specialty', variables.id],
        }),
      ]);
    },

    onError: (error: unknown) => {
      setEditError(
        apiErrorMessage(
          error,
          'Bạn không có quyền chỉnh sửa chuyên khoa.'
        )
      );
    },
  });

  function startEdit() {
    const specialty = detailQuery.data;
    if (!specialty) return;

    setEditForm({
      name: specialty.name,
      description: specialty.description ?? '',
      originalName: specialty.name,
      originalDescription: specialty.description ?? '',
      expectedVersion: specialty.version,
    });

    setEditError('');
    setIsEditing(true);
  }

  function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedId || !editForm || updateMutation.isPending) {
      return;
    }

    setEditError('');

    const name = editForm.name.trim();
    const description = editForm.description.trim();

    if (!validText(name, 150)) {
      setEditError('Tên chuyên khoa phải có 1–150 ký tự.');
      return;
    }

    if (
      description.length > 1000 ||
      /[\u0000-\u001f]/.test(description)
    ) {
      setEditError('Mô tả không hợp lệ.');
      return;
    }

    const input: UpdateSpecialtyInput = {
      expectedVersion: editForm.expectedVersion,
    };

    if (name !== editForm.originalName) {
      input.name = name;
    }

    if (description !== editForm.originalDescription) {
      input.description = description || null;
    }

    if (Object.keys(input).length === 1) {
      setEditError('Bạn chưa thay đổi thông tin nào.');
      return;
    }

    updateMutation.mutate({ id: selectedId, input });
  }

  async function reloadEditData() {
    const result = await detailQuery.refetch();

    if (!result.data) {
      setEditError('Không thể tải lại dữ liệu chuyên khoa.');
      return;
    }

    const specialty = result.data;

    setEditForm({
      name: specialty.name,
      description: specialty.description ?? '',
      originalName: specialty.name,
      originalDescription: specialty.description ?? '',
      expectedVersion: specialty.version,
    });

    setEditError('');
  }

  // =====================================================
  // 9. STATUS MUTATION
  // =====================================================

  // [S2-SPECIALTY: SET STATUS]
  const statusMutation = useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: SetSpecialtyStatusInput;
    }) => setSpecialtyStatus(id, input),

    onSuccess: async ({ data, changed }, variables) => {
      setStatusTarget(null);
      setStatusReason('');
      setStatusError('');

      setNotice(
        changed
          ? `Đã thay đổi trạng thái chuyên khoa "${data.name}".`
          : 'Trạng thái chuyên khoa không thay đổi.'
      );

      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['specialties'],
        }),
        queryClient.invalidateQueries({
          queryKey: ['specialty', variables.id],
        }),
      ]);
    },

    onError: (error: unknown) => {
      setStatusError(
        apiErrorMessage(
          error,
          'Bạn không có quyền thay đổi trạng thái chuyên khoa.'
        )
      );
    },
  });

  function submitStatus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!statusTarget || statusMutation.isPending) return;

    setStatusError('');

    const reason = statusReason.trim().replace(/\s+/g, ' ');

    if (!reason || reason.length > 500) {
      setStatusError('Lý do phải có 1–500 ký tự.');
      return;
    }

    const nextStatus: SpecialtyStatus =
      statusTarget.status === 'ACTIVE'
        ? 'INACTIVE'
        : 'ACTIVE';

    statusMutation.mutate({
      id: statusTarget.id,
      input: {
        expectedVersion: statusTarget.version,
        status: nextStatus,
        reason,
      },
    });
  }

  // =====================================================
  // 10. PAGE
  // =====================================================

  return (
    <>
      <PageHead
        title="Quản lý chuyên khoa"
        desc="Quản lý chuyên khoa trực thuộc các khoa của cơ sở."
        actions={
          <>
            <button
              type="button"
              className="btn-primary"
              disabled={(departmentsQuery.isPending ||
                departmentsQuery.isError ||
                activeDepartments.length === 0) || !actionAccess.can("cfg.specialty.create")}
              onClick={actionAccess.protect("cfg.specialty.create", () => {
                setCreateForm(emptyCreateForm());
                setCreateError('');
                setNotice('');
                setCreateOpen(true);
              })} data-required-permission={String(("cfg.specialty.create"))}
            >
              <Plus size={16} />
              Thêm chuyên khoa
            </button>

            <button
              type="button"
              className="btn-ghost"
              disabled={specialtiesQuery.isFetching}
              onClick={() => void specialtiesQuery.refetch()}
            >
              <RefreshCw size={16} />
              Làm mới
            </button>
          </>
        }
      />

      {/* [S2-SPECIALTY: NAVIGATION] */}
      <nav
        aria-label="Danh mục thiết lập"
        className="flex flex-wrap gap-2 mb-5"
      >
        <Link to="/settings" className="btn-ghost">
          Thông tin cơ sở
        </Link>

              <Link to="/settings/departments" className="btn-ghost">
                  Quản lý khoa
              </Link>

              <Link to="/settings/specialties" className="btn-primary">
                  Quản lý chuyên khoa
              </Link>
              <Link
                  to="/settings/rooms" className="btn-ghost">
                  Quản lý phòng
              </Link>
              
              <Link
                  to="/settings/services"
                  className="btn-ghost"
              >
                  Dịch vụ khám chữa bệnh
              </Link>
          </nav>

      {notice && (
        <div
          role="status"
          className="mb-4 rounded-lg bg-emerald-50 p-4 text-sm text-emerald-700"
        >
          {notice}
        </div>
      )}

      {/* Không có dữ liệu khoa thì vẫn cho xem chuyên khoa */}
      {departmentsQuery.isError && (
        <div className="mb-4 rounded-lg bg-amber-50 p-4 text-sm text-amber-700">
          Không tải được danh sách khoa. Bạn vẫn có thể xem chuyên khoa,
          nhưng không thể tạo chuyên khoa mới cho đến khi tải được
          danh sách khoa và có quyền cfg.department.read.
          <button
            type="button"
            className="ml-2 underline"
            onClick={() => void departmentsQuery.refetch()}
          >
            Thử lại
          </button>
        </div>
      )}

      {departmentsQuery.isSuccess &&
        activeDepartments.length === 0 && (
          <div className="mb-4 rounded-lg bg-amber-50 p-4 text-sm text-amber-700">
            Chưa có khoa đang hoạt động để tạo chuyên khoa.
          </div>
        )}

      {/* ================================================= */}
      {/* LIST PANEL */}
      {/* ================================================= */}

      <Panel
        title="Danh sách chuyên khoa"
        icon={<Building2 size={18} />}
      >
        <form
          onSubmit={handleSearch}
          className="flex flex-wrap gap-3 mb-5"
        >
          <input
            className="field flex-1 min-w-[200px]"
            placeholder="Tìm tên hoặc mã chuyên khoa..."
            value={searchInput}
            maxLength={80}
            onChange={(event) => {
              setSearchInput(event.target.value);
              setSearchError('');
            }}
          />

          <div className="w-[180px]">
            <SelectBox
              label="Trạng thái chuyên khoa"
              value={status}
              onChange={(value) => {
                setStatus(value as StatusFilter);
                setPage(1);
              }}
              options={[
                { value: 'ALL', label: 'Tất cả trạng thái' },
                { value: 'ACTIVE', label: 'Đang hoạt động' },
                { value: 'INACTIVE', label: 'Ngừng hoạt động' },
              ]}
            />
          </div>

          <div className="w-[220px]">
            <SelectBox
              label="Lọc theo khoa"
              value={departmentFilter}
              onChange={(value) => {
                setDepartmentFilter(value);
                setPage(1);
              }}
              options={[
                { value: '', label: 'Tất cả khoa' },
                ...departments.map((department) => ({
                  value: department.id,
                  label: department.name,
                })),
              ]}
            />
          </div>

          <button type="submit" className="btn-primary">
            Tìm kiếm
          </button>
        </form>

        {searchError && (
          <p className="mb-4 text-sm text-red-600">{searchError}</p>
        )}

        {specialtiesQuery.isFetching && !specialtiesQuery.isPending && (
          <p className="mb-3 text-xs text-slate-500">
            Đang cập nhật danh sách...
          </p>
        )}

        {specialtiesQuery.isPending && (
          <p className="py-8 text-center text-slate-500">
            Đang tải danh sách chuyên khoa...
          </p>
        )}

        {specialtiesQuery.isError && (
          <div className="rounded-lg bg-red-50 p-4 text-sm text-red-700">
            {apiErrorMessage(
              specialtiesQuery.error,
              'Bạn không có quyền xem chuyên khoa.'
            )}

            <button
              type="button"
              className="ml-3 underline"
              onClick={() => void specialtiesQuery.refetch()}
            >
              Thử lại
            </button>
          </div>
        )}

        {specialtiesQuery.isSuccess && (
          <>
            {specialties.length === 0 ? (
              <Empty label="Không tìm thấy chuyên khoa phù hợp." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-slate-50 text-left">
                      <th className="p-3">Mã chuyên khoa</th>
                      <th className="p-3">Tên chuyên khoa</th>
                      <th className="p-3">Khoa trực thuộc</th>
                      <th className="p-3">Trạng thái</th>
                      <th className="p-3">Phiên bản</th>
                      <th className="p-3">Thao tác</th>
                    </tr>
                  </thead>

                  <tbody>
                    {specialties.map((specialty) => (
                      <tr
                        key={specialty.id}
                        className="border-b hover:bg-slate-50"
                      >
                        <td className="p-3 font-medium">
                          {specialty.specialtyCode}
                        </td>

                        <td className="p-3">{specialty.name}</td>

                        <td className="p-3">
                          {departmentNames.get(specialty.departmentId) ??
                            specialty.departmentId}
                        </td>

                        <td className="p-3">
                          <Badge
                            tone={
                              specialty.status === 'ACTIVE'
                                ? 'green'
                                : 'red'
                            }
                          >
                            {specialty.status === 'ACTIVE'
                              ? 'Đang hoạt động'
                              : 'Ngừng hoạt động'}
                          </Badge>
                        </td>

                        <td className="p-3">{specialty.version}</td>

                        <td className="p-3">
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              className="btn-ghost"
                              onClick={() => setSelectedId(specialty.id)}
                            >
                              Xem chi tiết
                            </button>

                            <button
                              type="button"
                              className="btn-ghost"
                              onClick={actionAccess.protect("cfg.specialty.set-status", () => {
                                setStatusTarget(specialty);
                                setStatusReason('');
                                setStatusError('');
                                setNotice('');
                              })} data-required-permission={String(("cfg.specialty.set-status"))} disabled={!actionAccess.can("cfg.specialty.set-status")}
                            >
                              {specialty.status === 'ACTIVE'
                                ? 'Ngừng hoạt động'
                                : 'Kích hoạt'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {pagination && (
              <div className="flex items-center justify-between border-t pt-4 mt-5">
                <span className="text-sm text-slate-500">
                  Trang {pagination.page} · {pagination.limit} bản ghi/trang
                </span>

                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={
                      page <= 1 || specialtiesQuery.isFetching
                    }
                    onClick={() =>
                      setPage((current) => Math.max(1, current - 1))
                    }
                  >
                    Trang trước
                  </button>

                  <button
                    type="button"
                    className="btn-primary"
                    disabled={
                      !pagination.hasMore ||
                      page >= 1000 ||
                      specialtiesQuery.isFetching
                    }
                    onClick={() => setPage((current) => current + 1)}
                  >
                    Trang sau
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </Panel>

      {/* ================================================= */}
      {/* DETAIL + EDIT MODAL */}
      {/* ================================================= */}

      <Modal
        open={selectedId !== null}
        onClose={closeDetail}
        title={isEditing ? 'Chỉnh sửa chuyên khoa' : 'Chi tiết chuyên khoa'}
        size="md"
      >
        {detailQuery.isPending && (
          <p className="py-6 text-center text-slate-500">
            Đang tải chi tiết...
          </p>
        )}

        {detailQuery.isError && (
          <div className="rounded-lg bg-red-50 p-4 text-sm text-red-700">
            {apiErrorMessage(
              detailQuery.error,
              'Bạn không có quyền xem chi tiết chuyên khoa.'
            )}

            <button
              type="button"
              className="ml-2 underline"
              onClick={() => void detailQuery.refetch()}
            >
              Thử lại
            </button>
          </div>
        )}

        {detailQuery.isSuccess && !isEditing && (
          <div className="space-y-2">
            <InfoPair
              name="Mã chuyên khoa"
              value={detailQuery.data.specialtyCode}
            />
            <InfoPair
              name="Tên chuyên khoa"
              value={detailQuery.data.name}
            />
            <InfoPair
              name="Khoa trực thuộc"
              value={
                departmentNames.get(detailQuery.data.departmentId) ??
                detailQuery.data.departmentId
              }
            />
            <InfoPair
              name="Mô tả"
              value={detailQuery.data.description || 'Không có mô tả'}
            />
            <InfoPair
              name="Trạng thái"
              value={
                <Badge
                  tone={
                    detailQuery.data.status === 'ACTIVE'
                      ? 'green'
                      : 'red'
                  }
                >
                  {detailQuery.data.status}
                </Badge>
              }
            />
            <InfoPair
              name="Phiên bản"
              value={detailQuery.data.version}
            />

            <div className="flex justify-end gap-2 border-t pt-4">
              <button
                type="button"
                className="btn-ghost"
                onClick={closeDetail}
              >
                Đóng
              </button>

              <button
                type="button"
                className="btn-primary"
                onClick={actionAccess.protect("cfg.specialty.update", startEdit)} data-required-permission={String(("cfg.specialty.update"))} disabled={!actionAccess.can("cfg.specialty.update")}
              >
                <Pencil size={16} />
                Chỉnh sửa
              </button>
            </div>
          </div>
        )}

        {detailQuery.data && isEditing && editForm && (
          <form onSubmit={actionAccess.protect("cfg.specialty.update", submitEdit)} className="space-y-4">
            <fieldset
              disabled={updateMutation.isPending}
              className="space-y-4"
            >
              <Field label="Mã chuyên khoa">
                <input
                  className="field bg-slate-50"
                  disabled
                  value={detailQuery.data.specialtyCode}
                />
              </Field>

              <Field label="Khoa trực thuộc">
                <input
                  className="field bg-slate-50"
                  disabled
                  value={
                    departmentNames.get(detailQuery.data.departmentId) ??
                    detailQuery.data.departmentId
                  }
                />
              </Field>

              <Field label="Tên chuyên khoa" required>
                <input
                  className="field"
                  value={editForm.name}
                  maxLength={150}
                  required
                  onChange={(event) => {
                    setEditForm({
                      ...editForm,
                      name: event.target.value,
                    });
                    setEditError('');
                  }}
                />
              </Field>

              <Field label="Mô tả">
                <textarea
                  className="field min-h-[100px]"
                  value={editForm.description}
                  maxLength={1000}
                  onChange={(event) => {
                    setEditForm({
                      ...editForm,
                      description: event.target.value,
                    });
                    setEditError('');
                  }}
                />
              </Field>

              <p className="text-xs text-slate-500">
                Phiên bản: {editForm.expectedVersion}
              </p>

              {editError && (
                <div role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-700">
                  {editError}
                </div>
              )}

              <button
                type="button"
                className="btn-ghost"
                onClick={() => void reloadEditData()}
                disabled={
                  updateMutation.isPending || detailQuery.isFetching
                }
              >
                <RefreshCw size={16} />
                Tải lại dữ liệu
              </button>

              <p className="text-xs text-amber-700">
                Tải lại sẽ thay thế những thay đổi chưa lưu.
              </p>

              <div className="flex justify-end gap-2 border-t pt-4">
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={updateMutation.isPending}
                  onClick={() => {
                    setIsEditing(false);
                    setEditForm(null);
                    setEditError('');
                  }}
                >
                  Hủy sửa
                </button>

                <button
                  type="submit"
                  className="btn-primary"
                  disabled={(updateMutation.isPending) || !actionAccess.can("cfg.specialty.update")} data-required-permission={String(("cfg.specialty.update"))}
                >
                  <Save size={16} />
                  {updateMutation.isPending ? 'Đang lưu...' : 'Lưu thay đổi'}
                </button>
              </div>
            </fieldset>
          </form>
        )}
      </Modal>

      {/* ================================================= */}
      {/* CREATE MODAL */}
      {/* ================================================= */}

      <Modal
        open={createOpen}
        onClose={() => {
          if (!createMutation.isPending) {
            setCreateOpen(false);
            setCreateError('');
          }
        }}
        title="Thêm chuyên khoa"
        size="md"
      >
        <form onSubmit={actionAccess.protect("cfg.specialty.create", submitCreate)} className="space-y-4">
          <fieldset
            disabled={createMutation.isPending}
            className="space-y-4"
          >
            <Field label="Mã chuyên khoa" required>
              <input
                className="field"
                value={createForm.specialtyCode}
                maxLength={40}
                required
                placeholder="Ví dụ: TIMMACH"
                onChange={(event) => {
                  setCreateForm({
                    ...createForm,
                    specialtyCode: event.target.value,
                  });
                  setCreateError('');
                }}
              />
            </Field>

            <Field label="Tên chuyên khoa" required>
              <input
                className="field"
                value={createForm.name}
                maxLength={150}
                required
                placeholder="Ví dụ: Tim mạch"
                onChange={(event) => {
                  setCreateForm({
                    ...createForm,
                    name: event.target.value,
                  });
                  setCreateError('');
                }}
              />
            </Field>

            {/* [S2-SPECIALTY: REAL DEPARTMENT SELECT] */}
            <Field label="Khoa trực thuộc" required>
              <select
                className="field"
                value={createForm.departmentId}
                required
                onChange={(event) => {
                  setCreateForm({
                    ...createForm,
                    departmentId: event.target.value,
                  });
                  setCreateError('');
                }}
              >
                <option value="">-- Chọn khoa --</option>

                {activeDepartments.map((department) => (
                  <option key={department.id} value={department.id}>
                    {department.departmentCode} - {department.name}
                  </option>
                ))}
              </select>
            </Field>

            <Field
              label="Mô tả"
              hint="Không bắt buộc. Tối đa 1000 ký tự, không xuống dòng."
            >
              <textarea
                className="field min-h-[100px]"
                value={createForm.description ?? ''}
                maxLength={1000}
                onChange={(event) => {
                  setCreateForm({
                    ...createForm,
                    description: event.target.value,
                  });
                  setCreateError('');
                }}
              />
            </Field>

            {createError && (
              <div role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-700">
                {createError}
              </div>
            )}

            <div className="flex justify-end gap-2 border-t pt-4">
              <button
                type="button"
                className="btn-ghost"
                disabled={createMutation.isPending}
                onClick={() => setCreateOpen(false)}
              >
                Hủy
              </button>

              <button
                type="submit"
                className="btn-primary"
                disabled={(createMutation.isPending) || !actionAccess.can("cfg.specialty.create")} data-required-permission={String(("cfg.specialty.create"))}
              >
                <Plus size={16} />
                {createMutation.isPending ? 'Đang tạo...' : 'Tạo chuyên khoa'}
              </button>
            </div>
          </fieldset>
        </form>
      </Modal>

      {/* ================================================= */}
      {/* STATUS MODAL */}
      {/* ================================================= */}

      <Modal
        open={statusTarget !== null}
        onClose={() => {
          if (!statusMutation.isPending) {
            setStatusTarget(null);
            setStatusError('');
          }
        }}
        title={
          statusTarget?.status === 'ACTIVE'
            ? 'Ngừng hoạt động chuyên khoa'
            : 'Kích hoạt chuyên khoa'
        }
        size="md"
      >
        {statusTarget && (
          <form onSubmit={actionAccess.protect("cfg.specialty.set-status", submitStatus)} className="space-y-4">
            <fieldset
              disabled={statusMutation.isPending}
              className="space-y-4"
            >
              <div className="rounded-lg bg-slate-50 p-4">
                <p className="font-semibold">{statusTarget.name}</p>
                <p className="text-xs text-slate-500 mt-1">
                  {statusTarget.specialtyCode}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Khoa: {departmentNames.get(statusTarget.departmentId) ??
                    statusTarget.departmentId}
                </p>
              </div>

              <div className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">
                {statusTarget.status === 'ACTIVE'
                  ? 'Ngừng hoạt động chuyên khoa có thể ảnh hưởng đến dịch vụ, lịch bác sĩ và lượt khám liên quan.'
                  : 'Khi kích hoạt lại, Backend sẽ kiểm tra khoa trực thuộc còn hoạt động hay không.'}
              </div>

              <Field label="Lý do thay đổi trạng thái" required>
                <textarea
                  className="field min-h-[100px]"
                  value={statusReason}
                  maxLength={500}
                  required
                  onChange={(event) => {
                    setStatusReason(event.target.value);
                    setStatusError('');
                  }}
                />
              </Field>

              <p className="text-xs text-slate-500">
                Phiên bản: {statusTarget.version}
              </p>

              {statusError && (
                <div role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-700">
                  {statusError}
                </div>
              )}

              <div className="flex justify-end gap-2 border-t pt-4">
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={statusMutation.isPending}
                  onClick={() => setStatusTarget(null)}
                >
                  Hủy
                </button>

                <button
                  type="submit"
                  className="btn-primary"
                  disabled={(statusMutation.isPending) || !actionAccess.can("cfg.specialty.set-status")} data-required-permission={String(("cfg.specialty.set-status"))}
                >
                  {statusMutation.isPending
                    ? 'Đang xử lý...'
                    : statusTarget.status === 'ACTIVE'
                      ? 'Xác nhận ngừng hoạt động'
                      : 'Xác nhận kích hoạt'}
                </button>
              </div>
            </fieldset>
          </form>
        )}
      </Modal>
    </>
  );
}