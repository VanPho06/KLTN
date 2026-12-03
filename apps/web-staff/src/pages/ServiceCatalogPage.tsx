import { useActionAccess } from '../lib/action-access';
// [S2.8: NEW] Service Catalog Management Page

import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from 'react';

import {AuthorizedLink as Link} from '../components/WorkspaceTools';

import {
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';

import {
  Badge,
  Empty,
  Field,
  InfoPair,
  Modal,
  PageHead,
  Panel,
  SelectBox,
} from '../components/UI';

import {
  SERVICE_TYPES,
  createServiceCatalog,
  getServiceCatalog,
  listServiceCatalog,
  loadServiceDepartments,
  loadServiceSpecialties,
  serviceCatalogError,
  setServiceCatalogStatus,
  updateServiceCatalog,
  type CreateServiceInput,
  type ServiceCatalog,
  type ServiceStatus,
  type ServiceType,
  type UpdateServiceInput,
} from '../features/service-catalog-api';

const PAGE_SIZE = 10;
const QUERY_KEY = ['s2', 'service-catalog'] as const;

const TYPE_LABELS: Record<ServiceType, string> = {
  EXAM: 'Khám bệnh',
  LAB: 'Xét nghiệm',
  IMAGING: 'Chẩn đoán hình ảnh',
  PROCEDURE: 'Thủ thuật',
  TELECONSULT: 'Khám trực tuyến',
  OTHER: 'Khác',
};

const STATUS_LABELS: Record<ServiceStatus, string> = {
  ACTIVE: 'Đang hoạt động',
  INACTIVE: 'Ngừng hoạt động',
};

const TYPE_OPTIONS = SERVICE_TYPES.map(value => ({
  value,
  label: TYPE_LABELS[value],
}));

type CreateForm = {
  serviceCode: string;
  name: string;
  serviceType: ServiceType;
  departmentId: string;
  specialtyId: string;
  durationMinutes: string;
  requiresRoom: boolean;
};

type EditForm = {
  name: string;
  durationMinutes: string;
  requiresRoom: boolean;
};

function emptyCreateForm(): CreateForm {
  return {
    serviceCode: '',
    name: '',
    serviceType: 'EXAM',
    departmentId: '',
    specialtyId: '',
    durationMinutes: '30',
    requiresRoom: true,
  };
}

function needsSpecialty(type: ServiceType): boolean {
  return type === 'EXAM' || type === 'TELECONSULT';
}

function validDuration(value: number): boolean {
  return (
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= 1440
  );
}

export function ServiceCatalogPage() {
  const actionAccess = useActionAccess();
  const queryClient = useQueryClient();

  // [S2.8: FILTER STATE]
  const [searchInput, setSearchInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);

  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [specialtyFilter, setSpecialtyFilter] = useState('');
  const [roomFilter, setRoomFilter] = useState('');

  // [S2.8: FORM STATE]
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] =
    useState<CreateForm>(emptyCreateForm);

  const [selectedId, setSelectedId] =
    useState<string | null>(null);

  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] =
    useState<EditForm | null>(null);

  const [statusTarget, setStatusTarget] =
    useState<ServiceCatalog | null>(null);

  const [nextStatus, setNextStatus] =
    useState<ServiceStatus>('INACTIVE');

  const [reason, setReason] = useState('');
  const [errorMessage, setErrorMessage] =
    useState<string | null>(null);

  const [notice, setNotice] =
    useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setKeyword(searchInput.trim());
      setPage(1);
    }, 350);

    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // [S2.8: REAL REFERENCE DATA]
  const departmentsQuery = useQuery({
    queryKey: ['s2', 'service-departments'],
    queryFn: loadServiceDepartments,
    staleTime: 60_000,
  });

  const specialtiesQuery = useQuery({
    queryKey: ['s2', 'service-specialties'],
    queryFn: loadServiceSpecialties,
    staleTime: 60_000,
  });

  const departments = useMemo(
    () => departmentsQuery.data ?? [],
    [departmentsQuery.data],
  );

  const specialties = useMemo(
    () => specialtiesQuery.data ?? [],
    [specialtiesQuery.data],
  );

  const departmentNames = useMemo(
    () => new Map(
      departments.map(item => [item.id, item.name]),
    ),
    [departments],
  );

  const specialtyNames = useMemo(
    () => new Map(
      specialties.map(item => [item.id, item.name]),
    ),
    [specialties],
  );

  // [S2.8: LIST QUERY]
  const servicesQuery = useQuery({
    queryKey: [
      ...QUERY_KEY,
      'list',
      page,
      keyword,
      statusFilter,
      typeFilter,
      departmentFilter,
      specialtyFilter,
      roomFilter,
    ],

    queryFn: () => listServiceCatalog({
      page,
      limit: PAGE_SIZE,

      ...(keyword
        ? { q: keyword }
        : {}),

      ...(statusFilter
        ? { status: statusFilter as ServiceStatus }
        : {}),

      ...(typeFilter
        ? { serviceType: typeFilter as ServiceType }
        : {}),

      ...(departmentFilter
        ? { departmentId: departmentFilter }
        : {}),

      ...(specialtyFilter
        ? { specialtyId: specialtyFilter }
        : {}),

      ...(roomFilter
        ? { requiresRoom: roomFilter === 'true' }
        : {}),
    }),
  });

  // [S2.8: DETAIL QUERY]
  const detailQuery = useQuery({
    queryKey: [...QUERY_KEY, 'detail', selectedId],
    queryFn: () => getServiceCatalog(selectedId!),
    enabled: selectedId !== null,
  });

  const selectedService = detailQuery.data;

  function refreshServices() {
    void queryClient.invalidateQueries({
      queryKey: QUERY_KEY,
    });
  }

  function closeDetail() {
    setSelectedId(null);
    setEditing(false);
    setEditForm(null);
    setErrorMessage(null);
  }

  function openDetail(item: ServiceCatalog) {
    setSelectedId(item.id);
    setEditing(false);
    setEditForm(null);
    setErrorMessage(null);
    setNotice(null);
  }

  function openStatus(item: ServiceCatalog) {
    closeDetail();

    setStatusTarget(item);
    setNextStatus(
      item.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
    );
    setReason('');
    setErrorMessage(null);
  }

  function departmentName(id: string | null): string {
    return id
      ? departmentNames.get(id) ?? id
      : 'Không gắn khoa';
  }

  function specialtyName(id: string | null): string {
    return id
      ? specialtyNames.get(id) ?? id
      : 'Không gắn chuyên khoa';
  }

  // [S2.8: CREATE MUTATION]
  const createMutation = useMutation({
    mutationFn: createServiceCatalog,

    onSuccess: result => {
      setCreateOpen(false);
      setCreateForm(emptyCreateForm());
      setErrorMessage(null);

      setNotice(
        result.changed
          ? 'Đã tạo dịch vụ thành công.'
          : 'Không có thay đổi.',
      );

      refreshServices();
    },
  });

  // [S2.8: UPDATE MUTATION]
  const updateMutation = useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: UpdateServiceInput;
    }) => updateServiceCatalog(id, input),

    onSuccess: result => {
      setEditing(false);
      setErrorMessage(null);

      setNotice(
        result.changed
          ? 'Đã cập nhật dịch vụ.'
          : 'Không có thay đổi.',
      );

      refreshServices();
    },
  });

  // [S2.8: STATUS MUTATION]
  const statusMutation = useMutation({
    mutationFn: ({
      id,
      expectedVersion,
      status,
      reason,
    }: {
      id: string;
      expectedVersion: number;
      status: ServiceStatus;
      reason: string;
    }) => setServiceCatalogStatus(id, {
      expectedVersion,
      status,
      reason,
    }),

    onSuccess: result => {
      setStatusTarget(null);
      setReason('');
      setErrorMessage(null);

      setNotice(
        result.changed
          ? 'Đã cập nhật trạng thái dịch vụ.'
          : 'Không có thay đổi.',
      );

      refreshServices();
    },
  });

  // [S2.8: CREATE FORM RULES]
  function changeCreateType(type: ServiceType) {
    setCreateForm(current => ({
      ...current,
      serviceType: type,

      // TELECONSULT không dùng phòng vật lý.
      requiresRoom:
        type === 'TELECONSULT'
          ? false
          : current.serviceType === 'TELECONSULT'
            ? true
            : current.requiresRoom,
    }));
  }

  const activeDepartments = departments.filter(
    department => department.status === 'ACTIVE',
  );

  const availableSpecialties = specialties.filter(
    specialty =>
      specialty.status === 'ACTIVE' &&
      (
        !createForm.departmentId ||
        specialty.departmentId === createForm.departmentId
      ),
  );

  function changeCreateDepartment(departmentId: string) {
    setCreateForm(current => {
      const selectedSpecialty = specialties.find(
        specialty => specialty.id === current.specialtyId,
      );

      const keepSpecialty =
        selectedSpecialty &&
        (
          !departmentId ||
          selectedSpecialty.departmentId === departmentId
        );

      return {
        ...current,
        departmentId,
        specialtyId: keepSpecialty
          ? current.specialtyId
          : '',
      };
    });
  }

  function changeCreateSpecialty(specialtyId: string) {
    const specialty = specialties.find(
      item => item.id === specialtyId,
    );

    setCreateForm(current => ({
      ...current,
      specialtyId,
      departmentId: specialty
        ? specialty.departmentId
        : current.departmentId,
    }));
  }

  async function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    const name = createForm.name.trim();
    const code = createForm.serviceCode.trim().toUpperCase();
    const durationMinutes =
      Number(createForm.durationMinutes);

    if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(code)) {
      setErrorMessage('Mã dịch vụ không hợp lệ.');
      return;
    }

    if (!name || name.length > 200) {
      setErrorMessage('Tên dịch vụ phải có 1–200 ký tự.');
      return;
    }

    if (!validDuration(durationMinutes)) {
      setErrorMessage(
        'Thời lượng phải là số nguyên từ 1 đến 1440 phút.',
      );
      return;
    }

    const specialty = specialties.find(
      item => item.id === createForm.specialtyId,
    );

    if (
      needsSpecialty(createForm.serviceType) &&
      !specialty
    ) {
      setErrorMessage(
        'Dịch vụ khám bệnh hoặc khám trực tuyến phải chọn chuyên khoa.',
      );
      return;
    }

    if (
      createForm.serviceType === 'TELECONSULT' &&
      createForm.requiresRoom
    ) {
      setErrorMessage(
        'Khám trực tuyến không được yêu cầu phòng vật lý.',
      );
      return;
    }

    const input: CreateServiceInput = {
      serviceCode: code,
      name,
      serviceType: createForm.serviceType,

      // Đảm bảo khoa khớp với chuyên khoa đã chọn.
      departmentId: specialty
        ? specialty.departmentId
        : createForm.departmentId || null,

      specialtyId: specialty?.id ?? null,
      durationMinutes,
      requiresRoom: createForm.requiresRoom,
    };

    try {
      await createMutation.mutateAsync(input);
    } catch (error) {
      setErrorMessage(serviceCatalogError(error));
    }
  }

  function beginEdit(service: ServiceCatalog) {
    setEditing(true);
    setEditForm({
      name: service.name,
      durationMinutes: String(service.durationMinutes),
      requiresRoom: service.requiresRoom,
    });
    setErrorMessage(null);
  }

  async function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedService || !editForm) return;

    const name = editForm.name.trim();
    const durationMinutes = Number(editForm.durationMinutes);

    if (!name || name.length > 200) {
      setErrorMessage('Tên dịch vụ phải có 1–200 ký tự.');
      return;
    }

    if (!validDuration(durationMinutes)) {
      setErrorMessage(
        'Thời lượng phải là số nguyên từ 1 đến 1440 phút.',
      );
      return;
    }

    const input: UpdateServiceInput = {
      expectedVersion: selectedService.version,
    };

    // Chỉ gửi các trường thực sự thay đổi.
    if (name !== selectedService.name) {
      input.name = name;
    }

    if (durationMinutes !== selectedService.durationMinutes) {
      input.durationMinutes = durationMinutes;
    }

    if (editForm.requiresRoom !== selectedService.requiresRoom) {
      input.requiresRoom = editForm.requiresRoom;
    }

    if (Object.keys(input).length === 1) {
      setEditing(false);
      return;
    }

    setErrorMessage(null);

    try {
      await updateMutation.mutateAsync({
        id: selectedService.id,
        input,
      });
    } catch (error) {
      setErrorMessage(serviceCatalogError(error));
      refreshServices();
    }
  }

  async function submitStatus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!statusTarget) return;

    const normalizedReason =
      reason.trim().replace(/\s+/g, ' ');

    if (
      !normalizedReason ||
      normalizedReason.length > 500
    ) {
      setErrorMessage(
        'Lý do phải có 1–500 ký tự.',
      );
      return;
    }

    if (nextStatus === statusTarget.status) {
      setErrorMessage(
        'Trạng thái mới phải khác trạng thái hiện tại.',
      );
      return;
    }

    setErrorMessage(null);

    try {
      await statusMutation.mutateAsync({
        id: statusTarget.id,
        expectedVersion: statusTarget.version,
        status: nextStatus,
        reason: normalizedReason,
      });
    } catch (error) {
      setErrorMessage(serviceCatalogError(error));
      refreshServices();
    }
  }

  return (
    <div>
      <PageHead
        title="Danh mục dịch vụ"
        desc="Quản lý các dịch vụ khám chữa bệnh từ Access Service."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              to="/settings"
              className="btn-ghost"
            >
              Cơ sở
            </Link>

            <Link
              to="/settings/specialties"
              className="btn-ghost"
            >
              Chuyên khoa
            </Link>

            <Link
              to="/settings/rooms"
              className="btn-ghost"
            >
              Phòng
                </Link>
                <Link
                    to="/scheduling/schedules"
                    className="btn-ghost"
                >
                    Lịch bác sĩ
                </Link>

                <Link
                    to="/scheduling/slots"
                    className="btn-ghost"
                >
                    Slot khám
                </Link>
                <button
              type="button"
              className="btn-primary"
              onClick={actionAccess.protect("cfg.service.create", () => {
                setCreateForm(emptyCreateForm());
                setErrorMessage(null);
                setCreateOpen(true);
              })} data-required-permission={String(("cfg.service.create"))} disabled={!actionAccess.can("cfg.service.create")}
            >
              + Thêm dịch vụ
            </button>
          </div>
        }
      />

      {notice && (
        <div
          role="status"
          className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
        >
          {notice}
        </div>
      )}

      {/* [S2.8: FILTERS] */}
      <Panel title="Tìm kiếm dịch vụ">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <Field label="Tên hoặc mã dịch vụ">
            <input
              className="field"
              placeholder="Nhập từ khóa..."
              value={searchInput}
              onChange={event =>
                setSearchInput(event.target.value)
              }
            />
          </Field>

          <Field label="Trạng thái">
            <SelectBox
              value={statusFilter}
              onChange={value => {
                setStatusFilter(value);
                setPage(1);
              }}
              options={[
                { value: '', label: 'Tất cả' },
                { value: 'ACTIVE', label: 'Đang hoạt động' },
                { value: 'INACTIVE', label: 'Ngừng hoạt động' },
              ]}
            />
          </Field>

          <Field label="Loại dịch vụ">
            <SelectBox
              value={typeFilter}
              onChange={value => {
                setTypeFilter(value);
                setPage(1);
              }}
              options={[
                { value: '', label: 'Tất cả' },
                ...TYPE_OPTIONS,
              ]}
            />
          </Field>

          <Field label="Khoa">
            <SelectBox
              value={departmentFilter}
              onChange={value => {
                setDepartmentFilter(value);
                setPage(1);
              }}
              options={[
                { value: '', label: 'Tất cả khoa' },
                ...departments.map(item => ({
                  value: item.id,
                  label: item.name,
                })),
              ]}
            />
          </Field>

          <Field label="Chuyên khoa">
            <SelectBox
              value={specialtyFilter}
              onChange={value => {
                setSpecialtyFilter(value);
                setPage(1);
              }}
              options={[
                { value: '', label: 'Tất cả chuyên khoa' },
                ...specialties.map(item => ({
                  value: item.id,
                  label: item.name,
                })),
              ]}
            />
          </Field>

          <Field label="Yêu cầu phòng">
            <SelectBox
              value={roomFilter}
              onChange={value => {
                setRoomFilter(value);
                setPage(1);
              }}
              options={[
                { value: '', label: 'Tất cả' },
                { value: 'true', label: 'Có' },
                { value: 'false', label: 'Không' },
              ]}
            />
          </Field>
        </div>

        {(departmentsQuery.isError ||
          specialtiesQuery.isError) && (
          <p className="mt-3 text-xs text-orange-700">
            Một số dữ liệu khoa hoặc chuyên khoa chưa tải được.
            Việc tìm kiếm dịch vụ vẫn có thể sử dụng.
          </p>
        )}
      </Panel>

      {/* [S2.8: LIST] */}
      <div className="mt-5">
        <Panel
          title="Danh sách dịch vụ"
          action={
            <button
              type="button"
              className="btn-outline"
              onClick={refreshServices}
            >
              Làm mới
            </button>
          }
        >
          {servicesQuery.isPending ? (
            <p className="py-8 text-center text-sm text-slate-500">
              Đang tải dịch vụ...
            </p>
          ) : servicesQuery.isError ? (
            <p role="alert" className="text-sm text-rose-600">
              {serviceCatalogError(servicesQuery.error)}
            </p>
          ) : servicesQuery.data.data.length === 0 ? (
            <Empty label="Không có dịch vụ phù hợp" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-xs text-slate-500">
                    <th className="px-3 py-3">Mã</th>
                    <th className="px-3 py-3">Tên dịch vụ</th>
                    <th className="px-3 py-3">Loại</th>
                    <th className="px-3 py-3">Thời lượng</th>
                    <th className="px-3 py-3">Trạng thái</th>
                    <th className="px-3 py-3">Thao tác</th>
                  </tr>
                </thead>

                <tbody>
                  {servicesQuery.data.data.map(item => (
                    <tr
                      key={item.id}
                      className="border-b border-slate-100"
                    >
                      <td className="px-3 py-3 font-semibold">
                        {item.serviceCode}
                      </td>

                      <td className="px-3 py-3">
                        {item.name}
                      </td>

                      <td className="px-3 py-3">
                        {TYPE_LABELS[item.serviceType]}
                      </td>

                      <td className="px-3 py-3">
                        {item.durationMinutes} phút
                      </td>

                      <td className="px-3 py-3">
                        <Badge
                          tone={
                            item.status === 'ACTIVE'
                              ? 'green'
                              : 'gray'
                          }
                        >
                          {STATUS_LABELS[item.status]}
                        </Badge>
                      </td>

                      <td className="px-3 py-3">
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            className="btn-ghost"
                            onClick={() => openDetail(item)}
                          >
                            Chi tiết
                          </button>

                                  <button
                                      type="button"
                                      className={
                                          item.status === 'ACTIVE'
                                              ? 'rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100'
                                              : 'rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100'
                                      }
                                      onClick={actionAccess.protect("cfg.service.set-status", () => openStatus(item))} data-required-permission={String(("cfg.service.set-status"))} disabled={!actionAccess.can("cfg.service.set-status")}
                                  >
                                      Trạng thái
                                  </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* [S2.8: PAGINATION] */}
          {servicesQuery.isSuccess && (
            <div className="mt-5 flex items-center justify-between border-t pt-4">
              <span className="text-xs text-slate-500">
                Trang {page}
              </span>

              <div className="flex gap-2">
                <button
                  type="button"
                  className="btn-outline"
                  disabled={page <= 1}
                  onClick={() => setPage(p => p - 1)}
                >
                  Trước
                </button>

                <button
                  type="button"
                  className="btn-outline"
                  disabled={!servicesQuery.data.pagination.hasMore}
                  onClick={() => setPage(p => p + 1)}
                >
                  Sau
                </button>
              </div>
            </div>
          )}
        </Panel>
      </div>

      {/* [S2.8: CREATE MODAL] */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Thêm dịch vụ"
        size="lg"
      >
        <form onSubmit={actionAccess.protect("cfg.service.create", submitCreate)} className="space-y-4">
          <Field label="Mã dịch vụ" required>
            <input
              className="field"
              maxLength={40}
              value={createForm.serviceCode}
              onChange={event =>
                setCreateForm(form => ({
                  ...form,
                  serviceCode: event.target.value.toUpperCase(),
                }))
              }
              required
            />
          </Field>

          <Field label="Tên dịch vụ" required>
            <input
              className="field"
              maxLength={200}
              value={createForm.name}
              onChange={event =>
                setCreateForm(form => ({
                  ...form,
                  name: event.target.value,
                }))
              }
              required
            />
          </Field>

          <Field label="Loại dịch vụ" required>
            <SelectBox
              value={createForm.serviceType}
              options={TYPE_OPTIONS}
              onChange={value =>
                changeCreateType(value as ServiceType)
              }
            />
          </Field>

          <Field label="Khoa">
            <SelectBox
              value={createForm.departmentId}
              onChange={changeCreateDepartment}
              options={[
                { value: '', label: 'Chưa chọn khoa' },
                ...activeDepartments.map(item => ({
                  value: item.id,
                  label: item.name,
                })),
              ]}
            />
          </Field>

          <Field
            label="Chuyên khoa"
            required={needsSpecialty(createForm.serviceType)}
          >
            <SelectBox
              value={createForm.specialtyId}
              onChange={changeCreateSpecialty}
              options={[
                { value: '', label: 'Chưa chọn chuyên khoa' },
                ...availableSpecialties.map(item => ({
                  value: item.id,
                  label: item.name,
                })),
              ]}
            />
          </Field>

          <Field label="Thời lượng (phút)" required>
            <input
              className="field"
              type="number"
              min={1}
              max={1440}
              step={1}
              value={createForm.durationMinutes}
              onChange={event =>
                setCreateForm(form => ({
                  ...form,
                  durationMinutes: event.target.value,
                }))
              }
              required
            />
          </Field>

          <label className="flex items-center gap-3 text-sm">
            <input
              type="checkbox"
              checked={createForm.requiresRoom}
              disabled={createForm.serviceType === 'TELECONSULT'}
              onChange={event =>
                setCreateForm(form => ({
                  ...form,
                  requiresRoom: event.target.checked,
                }))
              }
            />
            Dịch vụ yêu cầu phòng vật lý
          </label>

          {createForm.serviceType === 'TELECONSULT' && (
            <p className="text-xs text-slate-500">
              Khám trực tuyến luôn có requiresRoom = false.
            </p>
          )}

          {errorMessage && (
            <p role="alert" className="text-sm text-rose-600">
              {errorMessage}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-3">
            <button
              type="button"
              className="btn-outline"
              onClick={() => setCreateOpen(false)}
            >
              Hủy
            </button>

            <button
              type="submit"
              className="btn-primary"
              disabled={(createMutation.isPending) || !actionAccess.can("cfg.service.create")} data-required-permission={String(("cfg.service.create"))}
            >
              {createMutation.isPending
                ? 'Đang tạo...'
                : 'Tạo dịch vụ'}
            </button>
          </div>
        </form>
      </Modal>

      {/* [S2.8: DETAIL AND EDIT MODAL] */}
      <Modal
        open={selectedId !== null}
        onClose={closeDetail}
        title="Chi tiết dịch vụ"
        size="lg"
      >
        {detailQuery.isPending ? (
          <p className="text-sm text-slate-500">
            Đang tải chi tiết...
          </p>
        ) : detailQuery.isError ? (
          <p role="alert" className="text-sm text-rose-600">
            {serviceCatalogError(detailQuery.error)}
          </p>
        ) : selectedService ? (
          <div>
            <InfoPair
              name="Mã dịch vụ"
              value={selectedService.serviceCode}
            />

            <InfoPair
              name="Tên dịch vụ"
              value={selectedService.name}
            />

            <InfoPair
              name="Loại dịch vụ"
              value={TYPE_LABELS[selectedService.serviceType]}
            />

            <InfoPair
              name="Khoa"
              value={departmentName(selectedService.departmentId)}
            />

            <InfoPair
              name="Chuyên khoa"
              value={specialtyName(selectedService.specialtyId)}
            />

            <InfoPair
              name="Thời lượng"
              value={`${selectedService.durationMinutes} phút`}
            />

            <InfoPair
              name="Yêu cầu phòng"
              value={selectedService.requiresRoom ? 'Có' : 'Không'}
            />

            <InfoPair
              name="Trạng thái"
              value={STATUS_LABELS[selectedService.status]}
            />

            <InfoPair
              name="Phiên bản"
              value={selectedService.version}
            />

            {!editing ? (
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  className="btn-outline"
                  onClick={actionAccess.protect("cfg.service.set-status", () => openStatus(selectedService))} data-required-permission={String(("cfg.service.set-status"))} disabled={!actionAccess.can("cfg.service.set-status")}
                >
                  Đổi trạng thái
                </button>

                <button
                  type="button"
                  className="btn-primary"
                  onClick={actionAccess.protect("cfg.service.update", () => beginEdit(selectedService))} data-required-permission={String(("cfg.service.update"))} disabled={!actionAccess.can("cfg.service.update")}
                >
                  Cập nhật
                </button>
              </div>
            ) : editForm ? (
              <form
                onSubmit={actionAccess.protect("cfg.service.update", submitEdit)}
                className="mt-5 space-y-4"
              >
                <Field label="Tên dịch vụ" required>
                  <input
                    className="field"
                    maxLength={200}
                    value={editForm.name}
                    onChange={event =>
                      setEditForm(form => form && ({
                        ...form,
                        name: event.target.value,
                      }))
                    }
                    required
                  />
                </Field>

                <Field label="Thời lượng (phút)" required>
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    step={1}
                    className="field"
                    value={editForm.durationMinutes}
                    onChange={event =>
                      setEditForm(form => form && ({
                        ...form,
                        durationMinutes: event.target.value,
                      }))
                    }
                    required
                  />
                </Field>

                <label className="flex items-center gap-3 text-sm">
                  <input
                    type="checkbox"
                    checked={editForm.requiresRoom}
                    disabled={
                      selectedService.serviceType === 'TELECONSULT'
                    }
                    onChange={event =>
                      setEditForm(form => form && ({
                        ...form,
                        requiresRoom: event.target.checked,
                      }))
                    }
                  />
                  Yêu cầu phòng vật lý
                </label>

                <p className="text-xs text-slate-500">
                  API hiện tại không cho sửa mã, loại,
                  khoa hoặc chuyên khoa của dịch vụ.
                </p>

                {errorMessage && (
                  <p
                    role="alert"
                    className="text-sm text-rose-600"
                  >
                    {errorMessage}
                  </p>
                )}

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    className="btn-outline"
                    onClick={() => setEditing(false)}
                  >
                    Hủy
                  </button>

                  <button
                    type="submit"
                    className="btn-primary"
                    disabled={(updateMutation.isPending) || !actionAccess.can("cfg.service.update")} data-required-permission={String(("cfg.service.update"))}
                  >
                    {updateMutation.isPending
                      ? 'Đang lưu...'
                      : 'Lưu thay đổi'}
                  </button>
                </div>
              </form>
            ) : null}
          </div>
        ) : null}
      </Modal>

      {/* [S2.8: STATUS MODAL] */}
      <Modal
        open={statusTarget !== null}
        title="Cập nhật trạng thái dịch vụ"
        onClose={() => {
          setStatusTarget(null);
          setErrorMessage(null);
        }}
      >
        {statusTarget && (
          <form onSubmit={actionAccess.protect("cfg.service.set-status", submitStatus)} className="space-y-4">
            <p className="text-sm">
              <strong>Dịch vụ:</strong> {statusTarget.name}
            </p>

            <Field label="Trạng thái mới" required>
              <SelectBox
                value={nextStatus}
                onChange={value =>
                  setNextStatus(value as ServiceStatus)
                }
                options={[
                  {
                    value: 'ACTIVE',
                    label: 'Đang hoạt động',
                  },
                  {
                    value: 'INACTIVE',
                    label: 'Ngừng hoạt động',
                  },
                ]}
              />
            </Field>

            <Field label="Lý do thay đổi" required>
              <textarea
                className="field"
                rows={3}
                maxLength={500}
                value={reason}
                onChange={event =>
                  setReason(event.target.value)
                }
                required
              />
            </Field>

            {errorMessage && (
              <p role="alert" className="text-sm text-rose-600">
                {errorMessage}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="btn-outline"
                onClick={() => setStatusTarget(null)}
              >
                Hủy
              </button>

              <button
                type="submit"
                className="btn-primary"
                disabled={(statusMutation.isPending) || !actionAccess.can("cfg.service.set-status")} data-required-permission={String(("cfg.service.set-status"))}
              >
                {statusMutation.isPending
                  ? 'Đang lưu...'
                  : 'Xác nhận'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}