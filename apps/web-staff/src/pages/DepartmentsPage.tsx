import { useActionAccess } from '../lib/action-access';
// [S2-DEPARTMENT: ADDED]
// Màn hình danh sách khoa - dữ liệu từ Access Service.

import { useState, type FormEvent } from 'react';
import {AuthorizedLink as Link} from '../components/WorkspaceTools';

import {
    useQuery,
    useMutation,
    useQueryClient,
    keepPreviousData,
} from '@tanstack/react-query';

import axios from 'axios';

import {
    Building2,
    RefreshCw,
    Plus,
    Pencil,  // ADDED
    Save,    // ADDED
} from 'lucide-react';

import {
    PageHead,
    Panel,
    Badge,
    Empty,
    SelectBox,
    Modal,
    InfoPair,
    Field, // [S2-DEPARTMENT-CREATE: ADDED]
} from '../components/UI';
import {
    listDepartments,
    getDepartment,
    createDepartment,
    updateDepartment,

    // [S2-DEPARTMENT-STATUS: ADDED]
    setDepartmentStatus,

    type Department,
    type DepartmentStatus,
    type CreateDepartmentInput,
    type UpdateDepartmentInput,

    // [S2-DEPARTMENT-STATUS: ADDED]
    type SetDepartmentStatusInput,
} from '../features/departments-api';
interface EditDepartmentForm {
    name: string;
    description: string;

    // Dữ liệu gốc tại thời điểm bắt đầu chỉnh sửa
    originalName: string;
    originalDescription: string;

    // Phiên bản dữ liệu gốc
    expectedVersion: number;
}
// =====================================================
// 1. CONSTANTS & TYPES
// =====================================================

const PAGE_LIMIT = 10;

type StatusFilter = 'ALL' | DepartmentStatus;

// =====================================================
// 2. ERROR HANDLING
// =====================================================

function getErrorMessage(error: unknown): string {
    if (axios.isAxiosError(error)) {
        if (!error.response) {
            return 'Không thể kết nối API Gateway hoặc Access Service.';
        }

        if (error.response.status === 403) {
            return 'Bạn không có quyền xem danh sách khoa.';
        }

        if (error.response.status === 401) {
            return 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.';
        }

        const data: unknown = error.response.data;

        if (
            typeof data === 'object' &&
            data !== null &&
            'error' in data
        ) {
            const body = data as {
                error?: {
                    message?: string;
                };
            };

            if (typeof body.error?.message === 'string') {
                return body.error.message;
            }
        }
    }

    return 'Không thể tải danh sách khoa.';
}

// =====================================================
// 3. COMPONENT
// =====================================================

export function DepartmentsPage() {
  const actionAccess = useActionAccess();
    // Trang hiện tại
    const [page, setPage] = useState(1);

    // Nội dung đang nhập trong ô tìm kiếm
    const [searchInput, setSearchInput] = useState('');

    // Từ khóa đã được áp dụng để tìm kiếm
    const [keyword, setKeyword] = useState('');

    // Bộ lọc trạng thái
    const [status, setStatus] = useState<StatusFilter>('ALL');

    const [searchError, setSearchError] = useState('');

    const [selectedDepartmentId, setSelectedDepartmentId] = useState<string | null>(null);
    // =====================================================
    // CREATE DEPARTMENT STATE
    // =====================================================

    // [S2-DEPARTMENT-CREATE: ADDED]

    const queryClient = useQueryClient();

    // Điều khiển Modal
    const [isCreateOpen, setIsCreateOpen] = useState(false);
    // =====================================================
    // DEPARTMENT STATUS STATE
    // =====================================================

    // Khoa đang được chọn để thay đổi trạng thái
    const [statusTarget, setStatusTarget] =
        useState<Department | null>(null);

    // Lý do thay đổi trạng thái
    const [statusReason, setStatusReason] = useState('');

    // Thông báo lỗi
    const [statusError, setStatusError] = useState('');

    // Thông báo thành công
    const [statusSuccess, setStatusSuccess] = useState('');

    // Dữ liệu form
    const [createForm, setCreateForm] =
        useState<CreateDepartmentInput>({
            departmentCode: '',
            name: '',
            description: '',
        });

    // Thông báo lỗi trong form
    const [createError, setCreateError] = useState('');

    // Thông báo sau khi tạo thành công
    const [createSuccess, setCreateSuccess] = useState('');
    // =====================================================
    // UPDATE DEPARTMENT STATE
    // =====================================================

    // Có đang ở chế độ chỉnh sửa hay không
    const [isEditing, setIsEditing] = useState(false);

    // Dữ liệu form chỉnh sửa
    const [editForm, setEditForm] =
        useState<EditDepartmentForm | null>(null);

    // Thông báo lỗi
    const [editError, setEditError] = useState('');

    // Thông báo thành công
    const [editSuccess, setEditSuccess] = useState('');
    // =====================================================
    // 4. GET DEPARTMENTS
    // =====================================================

    // [S2-DEPARTMENT: API INTEGRATION]

    const departmentsQuery = useQuery({
        queryKey: [
            'departments',
            page,
            keyword,
            status,
        ],

        queryFn: () =>
            listDepartments({
                page,
                limit: PAGE_LIMIT,

                ...(keyword ? { q: keyword } : {}),

                ...(status !== 'ALL' ? { status } : {}),
            }),

        // Giữ dữ liệu trang trước trong khi tải trang mới
        placeholderData: keepPreviousData,

        retry: false,
    });
    const departmentDetailQuery = useQuery({
        queryKey: ['department', selectedDepartmentId],

        queryFn: () => {
            if (!selectedDepartmentId) {
                throw new Error('Chưa chọn khoa cần xem.');
            }

            return getDepartment(selectedDepartmentId);
        },

        enabled: selectedDepartmentId !== null,

        retry: false,
    });
    // =====================================================
    // CREATE DEPARTMENT MUTATION
    // =====================================================

    const createDepartmentMutation = useMutation({
        mutationFn: createDepartment,

        onSuccess: async (response) => {
            // Đóng Modal
            setIsCreateOpen(false);

            // Reset form
            setCreateForm({
                departmentCode: '',
                name: '',
                description: '',
            });

            setCreateError('');

            // Thông báo thành công
            setCreateSuccess(
                `Đã tạo khoa "${response.data.name}" thành công.`
            );

            // Quay về trang đầu tiên
            setPage(1);

            // Tải lại danh sách khoa
            await queryClient.invalidateQueries({
                queryKey: ['departments'],
            });
        },

        onError: (error: unknown) => {
            if (axios.isAxiosError(error)) {
                const response = error.response;

                const body = response?.data as {
                    error?: {
                        code?: string;
                        message?: string;
                    };
                } | undefined;

                if (response?.status === 403) {
                    setCreateError(
                        'Bạn không có quyền tạo khoa mới.'
                    );
                    return;
                }

                if (body?.error?.code === 'CATALOG_CODE_CONFLICT') {
                    setCreateError(
                        'Mã khoa đã tồn tại trong cơ sở. Vui lòng sử dụng mã khác.'
                    );
                    return;
                }

                if (typeof body?.error?.message === 'string') {
                    setCreateError(body.error.message);
                    return;
                }
            }

            setCreateError(
                'Không thể tạo khoa. Vui lòng thử lại.'
            );
        },
    });
    // =====================================================
    // UPDATE DEPARTMENT MUTATION
    // =====================================================

    const updateDepartmentMutation = useMutation({
        mutationFn: ({
            departmentId,
            input,
        }: {
            departmentId: string;
            input: UpdateDepartmentInput;
        }) => updateDepartment(departmentId, input),

        onSuccess: async (response, variables) => {
            setIsEditing(false);
            setEditForm(null);
            setEditError('');

            setEditSuccess(
                response.changed
                    ? 'Cập nhật thông tin khoa thành công.'
                    : 'Thông tin khoa không có thay đổi.'
            );

            // Làm mới danh sách
            await queryClient.invalidateQueries({
                queryKey: ['departments'],
            });

            // Làm mới chi tiết khoa vừa cập nhật
            await queryClient.invalidateQueries({
                queryKey: ['department', variables.departmentId],
            });
        },

        onError: (error: unknown) => {
            if (axios.isAxiosError(error)) {
                const response = error.response;

                const body = response?.data as {
                    error?: {
                        code?: string;
                        message?: string;
                    };
                } | undefined;

                if (response?.status === 403) {
                    setEditError(
                        'Bạn không có quyền chỉnh sửa khoa.'
                    );
                    return;
                }

                if (body?.error?.code === 'VERSION_CONFLICT') {
                    setEditError(
                        'Dữ liệu khoa đã được người khác cập nhật. Vui lòng tải lại thông tin mới nhất trước khi chỉnh sửa.'
                    );
                    return;
                }

                if (typeof body?.error?.message === 'string') {
                    setEditError(body.error.message);
                    return;
                }
            }

            setEditError(
                'Không thể cập nhật thông tin khoa.'
            );
        },
    });
    // =====================================================
    // SET DEPARTMENT STATUS MUTATION
    // =====================================================

    const setDepartmentStatusMutation = useMutation({
        mutationFn: ({
            departmentId,
            input,
        }: {
            departmentId: string;
            input: SetDepartmentStatusInput;
        }) => setDepartmentStatus(departmentId, input),

        onSuccess: async (response, variables) => {
            // Đóng Modal
            setStatusTarget(null);

            // Reset dữ liệu
            setStatusReason('');
            setStatusError('');

            // Thông báo thành công
            setStatusSuccess(
                response.changed
                    ? `Đã cập nhật trạng thái khoa "${response.data.name}" thành công.`
                    : 'Trạng thái khoa không có thay đổi.'
            );

            // Làm mới danh sách khoa
            await queryClient.invalidateQueries({
                queryKey: ['departments'],
            });

            // Làm mới dữ liệu chi tiết
            await queryClient.invalidateQueries({
                queryKey: ['department', variables.departmentId],
            });
        },

        onError: (error: unknown) => {
            if (axios.isAxiosError(error)) {
                const response = error.response;

                const body = response?.data as {
                    error?: {
                        code?: string;
                        message?: string;
                    };
                } | undefined;

                const code = body?.error?.code;

                if (response?.status === 403) {
                    setStatusError(
                        'Bạn không có quyền thay đổi trạng thái khoa.'
                    );
                    return;
                }

                if (code === 'VERSION_CONFLICT') {
                    setStatusError(
                        'Thông tin khoa đã được thay đổi bởi người khác. Vui lòng tải lại danh sách trước khi tiếp tục.'
                    );
                    return;
                }

                if (code === 'CATALOG_IN_USE') {
                    setStatusError(
                        body?.error?.message ??
                        'Khoa đang được sử dụng nên không thể thay đổi trạng thái.'
                    );
                    return;
                }

                if (typeof body?.error?.message === 'string') {
                    setStatusError(body.error.message);
                    return;
                }
            }

            setStatusError(
                'Không thể thay đổi trạng thái khoa. Vui lòng thử lại.'
            );
        },
    });
    // =====================================================
    // 5. SEARCH
    // =====================================================

    function handleSearch(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();

        const value = searchInput.trim();

        if (value.length > 80) {
            setSearchError('Từ khóa tìm kiếm tối đa 80 ký tự.');
            return;
        }

        setSearchError('');

        setKeyword(value);

        // Khi tìm kiếm, quay về trang đầu tiên
        setPage(1);
    }

    // =====================================================
    // 6. FILTER
    // =====================================================

    function handleStatusChange(value: string) {
        setStatus(value as StatusFilter);

        // Khi thay đổi bộ lọc, quay về trang 1
        setPage(1);
    }

    // =====================================================
    // 7. DATA
    // =====================================================

    const departments = departmentsQuery.data?.data ?? [];

    const pagination = departmentsQuery.data?.pagination;

    // =====================================================
    // CREATE DEPARTMENT HANDLERS
    // =====================================================

    // Mở Modal
    function handleOpenCreate() {
        setCreateError('');
        setCreateSuccess('');
        setIsCreateOpen(true);
    }

    // Đóng Modal
    function handleCloseCreate() {
        if (createDepartmentMutation.isPending) {
            return;
        }

        setCreateError('');
        setIsCreateOpen(false);
    }

    // Cập nhật dữ liệu form
    function updateCreateForm(
        field: keyof CreateDepartmentInput,
        value: string
    ) {
        setCreateForm((previous) => ({
            ...previous,
            [field]: value,
        }));

        setCreateError('');
    }

    // Submit
    function handleCreateDepartment(
        event: FormEvent<HTMLFormElement>
    ) {
        event.preventDefault();

        if (createDepartmentMutation.isPending) {
            return;
        }

        setCreateError('');

        const departmentCode =
            createForm.departmentCode.trim().toUpperCase();

        const name = createForm.name.trim();

        const description =
            createForm.description?.trim() ?? '';

        // Kiểm tra mã khoa
        if (
            !/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(departmentCode)
        ) {
            setCreateError(
                'Mã khoa phải có 1–40 ký tự, chỉ gồm A–Z, 0–9, dấu _ hoặc -.'
            );
            return;
        }

        // Kiểm tra tên khoa
        if (!name || name.length > 150) {
            setCreateError(
                'Tên khoa phải có từ 1 đến 150 ký tự.'
            );
            return;
        }

        // Kiểm tra mô tả
        if (
            description.length > 1000 ||
            /[\u0000-\u001f]/.test(description)
        ) {
            setCreateError(
                'Mô tả tối đa 1000 ký tự và không chứa ký tự điều khiển hoặc xuống dòng.'
            );
            return;
        }

        // Gửi dữ liệu đến Backend
        createDepartmentMutation.mutate({
            departmentCode,
            name,
            description: description || null,
        });
    }
    function handleStartEdit() {
        const department = departmentDetailQuery.data;

        if (!department) return;

        setEditForm({
            name: department.name,
            description: department.description ?? '',

            originalName: department.name,
            originalDescription: department.description ?? '',

            expectedVersion: department.version,
        });

        setEditError('');
        setEditSuccess('');
        setIsEditing(true);
    }
    // [S2-DEPARTMENT-UPDATE: ADDED]

    function handleCancelEdit() {
        if (updateDepartmentMutation.isPending) return;

        setIsEditing(false);
        setEditForm(null);
        setEditError('');
    }
    // [S2-DEPARTMENT-UPDATE: ADDED]

    function handleCloseDetail() {
        if (updateDepartmentMutation.isPending) return;

        setSelectedDepartmentId(null);

        setIsEditing(false);
        setEditForm(null);

        setEditError('');
        setEditSuccess('');
    }
    // [S2-DEPARTMENT-UPDATE: ADDED]

    function updateEditForm(
        field: 'name' | 'description',
        value: string
    ) {
        setEditForm((previous) =>
            previous
                ? {
                    ...previous,
                    [field]: value,
                }
                : previous
        );

        setEditError('');
    }
    // [S2-DEPARTMENT-UPDATE: ADDED]

    function handleUpdateDepartment(
        event: FormEvent<HTMLFormElement>
    ) {
        event.preventDefault();

        if (
            !selectedDepartmentId ||
            !editForm ||
            updateDepartmentMutation.isPending
        ) {
            return;
        }

        setEditError('');

        const name = editForm.name.trim();
        const description = editForm.description.trim();

        // Validate tên khoa
        if (
            !name ||
            name.length > 150 ||
            /[\u0000-\u001f]/.test(name)
        ) {
            setEditError(
                'Tên khoa phải có 1–150 ký tự và không chứa ký tự điều khiển.'
            );
            return;
        }

        // Validate mô tả
        if (
            description.length > 1000 ||
            /[\u0000-\u001f]/.test(description)
        ) {
            setEditError(
                'Mô tả tối đa 1000 ký tự và không chứa ký tự điều khiển hoặc xuống dòng.'
            );
            return;
        }

        // Tạo dữ liệu gửi Backend
        const input: UpdateDepartmentInput = {
            expectedVersion: editForm.expectedVersion,
        };

        // Chỉ gửi tên nếu có thay đổi
        if (name !== editForm.originalName) {
            input.name = name;
        }

        // Chỉ gửi mô tả nếu có thay đổi
        if (
            description !== editForm.originalDescription
        ) {
            input.description = description || null;
        }

        // Không có trường nào thay đổi
        if (Object.keys(input).length === 1) {
            setEditError(
                'Bạn chưa thay đổi thông tin nào.'
            );
            return;
        }

        // Gọi API
        updateDepartmentMutation.mutate({
            departmentId: selectedDepartmentId,
            input,
        });
    }
    async function handleReloadEditData() {
        const result = await departmentDetailQuery.refetch();

        if (!result.data) {
            setEditError('Không thể tải lại thông tin khoa.');
            return;
        }

        const department = result.data;

        setEditForm({
            name: department.name,
            description: department.description ?? '',

            originalName: department.name,
            originalDescription: department.description ?? '',

            expectedVersion: department.version,
        });

        setEditError('');
    }
    function handleOpenStatus(department: Department) {
        setStatusTarget(department);

        setStatusReason('');
        setStatusError('');
        setStatusSuccess('');
    }
    // [S2-DEPARTMENT-STATUS: ADDED]

    function handleCloseStatus() {
        if (setDepartmentStatusMutation.isPending) {
            return;
        }

        setStatusTarget(null);
        setStatusReason('');
        setStatusError('');
    }
    // [S2-DEPARTMENT-STATUS: ADDED]

    function handleSubmitStatus(
        event: FormEvent<HTMLFormElement>
    ) {
        event.preventDefault();

        if (
            !statusTarget ||
            setDepartmentStatusMutation.isPending
        ) {
            return;
        }

        setStatusError('');

        // Chuẩn hóa khoảng trắng
        const reason = statusReason
            .trim()
            .replace(/\s+/g, ' ');

        // Validate lý do
        if (!reason || reason.length > 500) {
            setStatusError(
                'Lý do phải có từ 1 đến 500 ký tự.'
            );
            return;
        }

        // Xác định trạng thái tiếp theo
        const nextStatus: DepartmentStatus =
            statusTarget.status === 'ACTIVE'
                ? 'INACTIVE'
                : 'ACTIVE';

        // Tạo request body
        const input: SetDepartmentStatusInput = {
            expectedVersion: statusTarget.version,
            status: nextStatus,
            reason,
        };

        // Gọi API
        setDepartmentStatusMutation.mutate({
            departmentId: statusTarget.id,
            input,
        });
    }
    // =====================================================
    // 8. UI
    // =====================================================

    return (
        <>
            <PageHead
                title="Quản lý khoa"
                desc="Tra cứu và quản lý danh mục khoa trong cơ sở khám bệnh."
                actions={
                    <>
                        <button
                            type="button"
                            className="btn-primary"
                            onClick={actionAccess.protect("cfg.department.create", handleOpenCreate)} data-required-permission={String(("cfg.department.create"))} disabled={!actionAccess.can("cfg.department.create")}
                        >
                            <Plus size={16} />
                            Thêm khoa
                        </button>

                        <button
                            type="button"
                            className="btn-ghost"
                            disabled={departmentsQuery.isFetching}
                            onClick={() => {
                                void departmentsQuery.refetch();
                            }}
                        >
                            <RefreshCw size={16} />
                            Làm mới
                        </button>
                    </>
                }
            />
            {createSuccess && (
                <div
                    role="status"
                    className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700"
                >
                    {createSuccess}
                </div>
            )}
            {editSuccess && (
                <div
                    role="status"
                    className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700"
                >
                    {editSuccess}
                </div>
            )}
            {statusSuccess && (
                <div
                    role="status"
                    className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700"
                >
                    {statusSuccess}
                </div>
            )}

            {/* Điều hướng trong mục Thiết lập */}

            <div className="flex flex-wrap gap-2 mb-5">
                <Link
                    to="/settings"
                    className="btn-ghost"
                >
                    Thông tin cơ sở
                </Link>

                <Link
                    to="/settings/departments"
                    className="btn-primary"
                >
                    Quản lý khoa
                </Link>
                {/* [S2-SPECIALTY: ADDED] */}
                <Link to="/settings/specialties" className="btn-ghost">
                    Quản lý chuyên khoa
                </Link>
                <Link
                    to="/settings/rooms"
                    className="btn-ghost"
                >
                    Quản lý phòng
                </Link>
                
                <Link
                    to="/settings/services"
                    className="btn-ghost"
                >
                    Dịch vụ khám chữa bệnh
                </Link>
            </div>

            <Panel
                title="Danh sách khoa"
                icon={<Building2 size={18} />}
            >
                {/* ========================================= */}
                {/* SEARCH & FILTER */}
                {/* ========================================= */}

                <form
                    onSubmit={handleSearch}
                    className="flex flex-wrap gap-3 mb-5"
                >
                    <div className="flex-1 min-w-[220px]">
                        <input
                            className="field"
                            placeholder="Tìm kiếm tên khoa hoặc mã khoa..."
                            value={searchInput}
                            maxLength={80}
                            onChange={(event) => {
                                setSearchInput(event.target.value);
                                setSearchError('');
                            }}
                        />
                    </div>

                    <div className="w-[180px]">
                        <SelectBox
                            label="Lọc trạng thái khoa"
                            value={status}
                            onChange={handleStatusChange}
                            options={[
                                {
                                    value: 'ALL',
                                    label: 'Tất cả trạng thái',
                                },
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
                    </div>

                    <button
                        type="submit"
                        className="btn-primary"
                    >
                        Tìm kiếm
                    </button>
                </form>

                {searchError && (
                    <p className="text-red-600 text-sm mb-4">
                        {searchError}
                    </p>
                )}

                {/* ========================================= */}
                {/* LOADING */}
                {/* ========================================= */}

                {departmentsQuery.isPending && (
                    <div className="py-10 text-center text-slate-500">
                        Đang tải danh sách khoa...
                    </div>
                )}

                {/* ========================================= */}
                {/* ERROR */}
                {/* ========================================= */}

                {departmentsQuery.isError && (
                    <div className="rounded-lg bg-red-50 p-4 text-red-700 text-sm">
                        <p>{getErrorMessage(departmentsQuery.error)}</p>

                        <button
                            type="button"
                            className="mt-3 underline"
                            onClick={() => {
                                void departmentsQuery.refetch();
                            }}
                        >
                            Thử lại
                        </button>
                    </div>
                )}

                {/* ========================================= */}
                {/* TABLE */}
                {/* ========================================= */}

                {departmentsQuery.isSuccess && (
                    <>
                        {departments.length === 0 ? (
                            <Empty label="Không tìm thấy khoa phù hợp." />
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm">
                                    <thead>
                                        <tr className="border-b bg-slate-50 text-left">
                                            <th className="p-3">Mã khoa</th>
                                            <th className="p-3">Tên khoa</th>
                                            <th className="p-3">Mô tả</th>
                                            <th className="p-3">Trạng thái</th>
                                            <th className="p-3">Phiên bản</th>
                                            <th className="p-3">Thao tác</th>
                                        </tr>
                                    </thead>

                                    <tbody>
                                        {departments.map((department) => (
                                            <tr
                                                key={department.id}
                                                className="border-b hover:bg-slate-50"
                                            >
                                                <td className="p-3 font-medium">
                                                    {department.departmentCode}
                                                </td>

                                                <td className="p-3">
                                                    {department.name}
                                                </td>

                                                <td className="p-3 text-slate-500">
                                                    {department.description || '—'}
                                                </td>

                                                <td className="p-3">
                                                    <Badge
                                                        tone={
                                                            department.status === 'ACTIVE'
                                                                ? 'green'
                                                                : 'red'
                                                        }
                                                    >
                                                        {department.status === 'ACTIVE'
                                                            ? 'Đang hoạt động'
                                                            : 'Ngừng hoạt động'}
                                                    </Badge>
                                                </td>

                                                <td className="p-3">
                                                    {department.version}
                                                </td>
                                                <td className="p-3">
                                                    <div className="flex flex-wrap gap-2">
                                                        {/* Xem chi tiết */}

                                                        <button
                                                            type="button"
                                                            className="btn-ghost"
                                                            onClick={() => {
                                                                setSelectedDepartmentId(department.id);
                                                            }}
                                                        >
                                                            Xem chi tiết
                                                        </button>

                                                        {/* Thay đổi trạng thái */}

                                                        <button
                                                            type="button"
                                                            className={
                                                                department.status === 'ACTIVE'
                                                                    ? 'rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100'
                                                                    : 'rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100'
                                                            }
                                                            onClick={actionAccess.protect("cfg.department.set-status", () => {
                                                                handleOpenStatus(department);
                                                            })} data-required-permission={String(("cfg.department.set-status"))} disabled={!actionAccess.can("cfg.department.set-status")}
                                                        >
                                                            {department.status === 'ACTIVE'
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

                        {/* ========================================= */}
                        {/* PAGINATION */}
                        {/* ========================================= */}

                        {pagination && (
                            <div className="flex items-center justify-between mt-5 border-t pt-4">
                                <p className="text-sm text-slate-500">
                                    Trang {pagination.page}
                                    {' · '}
                                    Tối đa {pagination.limit} khoa/trang
                                </p>

                                <div className="flex gap-2">
                                    <button
                                        type="button"
                                        className="btn-ghost"
                                        disabled={
                                            page <= 1 ||
                                            departmentsQuery.isFetching
                                        }
                                        onClick={() => {
                                            setPage((current) =>
                                                Math.max(1, current - 1)
                                            );
                                        }}
                                    >
                                        Trang trước
                                    </button>

                                    <button
                                        type="button"
                                        className="btn-primary"
                                        disabled={
                                            !pagination.hasMore ||
                                            page >= 1000 ||
                                            departmentsQuery.isFetching
                                        }
                                        onClick={() => {
                                            setPage((current) => current + 1);
                                        }}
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
            {/* DEPARTMENT DETAIL MODAL */}
            {/* ================================================= */}

            {/* [S2-DEPARTMENT-DETAIL: ADDED] */}

            <Modal
                open={selectedDepartmentId !== null}
                onClose={handleCloseDetail}
                title={isEditing ? 'Chỉnh sửa khoa' : 'Chi tiết khoa'}
                size="md"
            >
                {/* Loading */}

                {departmentDetailQuery.isPending && (
                    <div className="py-8 text-center text-slate-500 text-sm">
                        Đang tải thông tin khoa...
                    </div>
                )}

                {/* Error */}

                {departmentDetailQuery.isError && (
                    <div className="rounded-lg bg-red-50 p-4 text-red-700 text-sm">
                        <p>
                            {getErrorMessage(departmentDetailQuery.error)}
                        </p>

                        <button
                            type="button"
                            className="mt-3 underline"
                            onClick={() => {
                                void departmentDetailQuery.refetch();
                            }}
                        >
                            Thử lại
                        </button>
                    </div>
                )}

                {/* Detail */}

                {departmentDetailQuery.isSuccess && !isEditing && (
                    <div className="space-y-2">
                        <InfoPair
                            name="Mã khoa"
                            value={departmentDetailQuery.data.departmentCode}
                        />

                        <InfoPair
                            name="Tên khoa"
                            value={departmentDetailQuery.data.name}
                        />

                        <InfoPair
                            name="Mô tả"
                            value={
                                departmentDetailQuery.data.description || 'Không có mô tả'
                            }
                        />

                        <InfoPair
                            name="Trạng thái"
                            value={
                                <Badge
                                    tone={
                                        departmentDetailQuery.data.status === 'ACTIVE'
                                            ? 'green'
                                            : 'red'
                                    }
                                >
                                    {departmentDetailQuery.data.status === 'ACTIVE'
                                        ? 'Đang hoạt động'
                                        : 'Ngừng hoạt động'}
                                </Badge>
                            }
                        />

                        <InfoPair
                            name="Phiên bản"
                            value={departmentDetailQuery.data.version}
                        />

                        <InfoPair
                            name="Mã cơ sở"
                            value={departmentDetailQuery.data.facilityId}
                        />

                        <div className="flex justify-end gap-3 border-t pt-4 mt-4">
                            <button
                                type="button"
                                className="btn-ghost"
                                onClick={handleCloseDetail}
                            >
                                Đóng
                            </button>

                            <button
                                type="button"
                                className="btn-primary"
                                onClick={actionAccess.protect("cfg.department.update", handleStartEdit)} data-required-permission={String(("cfg.department.update"))} disabled={!actionAccess.can("cfg.department.update")}
                            >
                                <Pencil size={16} />
                                Chỉnh sửa
                            </button>
                        </div>
                    </div>
                )}
                {/* ================================================= */}
                {/* EDIT DEPARTMENT FORM */}
                {/* ================================================= */}

                {departmentDetailQuery.data && isEditing && editForm && (
                    <form
                        onSubmit={actionAccess.protect("cfg.department.update", handleUpdateDepartment)}
                        className="space-y-5"
                    >
                        <fieldset
                            disabled={updateDepartmentMutation.isPending}
                            className="space-y-5"
                        >
                            {/* Mã khoa - không được chỉnh sửa */}

                            <Field label="Mã khoa">
                                <input
                                    className="field bg-slate-50"
                                    value={departmentDetailQuery.data.departmentCode}
                                    disabled
                                />
                            </Field>

                            {/* Tên khoa */}

                            <Field label="Tên khoa" required>
                                <input
                                    className="field"
                                    value={editForm.name}
                                    maxLength={150}
                                    required
                                    onChange={(event) =>
                                        updateEditForm('name', event.target.value)
                                    }
                                />
                            </Field>

                            {/* Mô tả */}

                            <Field label="Mô tả">
                                <textarea
                                    className="field min-h-[100px]"
                                    value={editForm.description}
                                    maxLength={1000}
                                    onChange={(event) =>
                                        updateEditForm('description', event.target.value)
                                    }
                                />
                            </Field>

                            {/* Phiên bản */}

                            <p className="text-xs text-slate-500">
                                Phiên bản đang chỉnh sửa: {editForm.expectedVersion}
                            </p>

                            {/* Lỗi */}

                            {editError && (
                                <div
                                    role="alert"
                                    className="rounded-lg bg-red-50 p-4 text-red-700 text-sm"
                                >
                                    {editError}
                                </div>
                            )}

                            {/* Nút tải lại dữ liệu */}

                            <button
                                type="button"
                                className="btn-ghost"
                                onClick={() => {
                                    void handleReloadEditData();
                                }}
                                disabled={
                                    updateDepartmentMutation.isPending ||
                                    departmentDetailQuery.isFetching
                                }
                            >
                                <RefreshCw size={16} />
                                Tải lại dữ liệu từ Backend
                            </button>

                            <p className="text-xs text-amber-700">
                                Lưu ý: Tải lại dữ liệu sẽ thay thế những thay đổi chưa lưu
                                trong form.
                            </p>

                            {/* Action buttons */}

                            <div className="flex justify-end gap-3 border-t pt-4">
                                <button
                                    type="button"
                                    className="btn-ghost"
                                    onClick={handleCancelEdit}
                                    disabled={updateDepartmentMutation.isPending}
                                >
                                    Hủy sửa
                                </button>

                                <button
                                    type="submit"
                                    className="btn-primary"
                                    disabled={(updateDepartmentMutation.isPending) || !actionAccess.can("cfg.department.update")} data-required-permission={String(("cfg.department.update"))}
                                >
                                    <Save size={16} />

                                    {updateDepartmentMutation.isPending
                                        ? 'Đang lưu...'
                                        : 'Lưu thay đổi'}
                                </button>
                            </div>
                        </fieldset>
                    </form>
                )}
            </Modal>
            {/* ================================================= */}
            {/* CREATE DEPARTMENT MODAL */}
            {/* ================================================= */}

            <Modal
                open={isCreateOpen}
                onClose={handleCloseCreate}
                title="Thêm khoa mới"
                size="md"
            >
                <form
                    onSubmit={actionAccess.protect("cfg.department.create", handleCreateDepartment)}
                    className="space-y-5"
                >
                    <fieldset
                        disabled={createDepartmentMutation.isPending}
                        className="space-y-5"
                    >
                        {/* Mã khoa */}

                        <Field
                            label="Mã khoa"
                            required
                            hint="Tối đa 40 ký tự. Chỉ dùng chữ cái, số, _ hoặc -."
                        >
                            <input
                                className="field"
                                value={createForm.departmentCode}
                                maxLength={40}
                                placeholder="Ví dụ: KNOI"
                                required
                                onChange={(event) =>
                                    updateCreateForm(
                                        'departmentCode',
                                        event.target.value
                                    )
                                }
                            />
                        </Field>

                        {/* Tên khoa */}

                        <Field
                            label="Tên khoa"
                            required
                        >
                            <input
                                className="field"
                                value={createForm.name}
                                maxLength={150}
                                placeholder="Ví dụ: Khoa Nội"
                                required
                                onChange={(event) =>
                                    updateCreateForm(
                                        'name',
                                        event.target.value
                                    )
                                }
                            />
                        </Field>

                        {/* Mô tả */}

                        <Field
                            label="Mô tả"
                            hint="Không bắt buộc. Tối đa 1000 ký tự, không xuống dòng."
                        >
                            <textarea
                                className="field min-h-[100px]"
                                value={createForm.description ?? ''}
                                maxLength={1000}
                                placeholder="Nhập mô tả khoa..."
                                onChange={(event) =>
                                    updateCreateForm(
                                        'description',
                                        event.target.value
                                    )
                                }
                            />
                        </Field>

                        {/* Error */}

                        {createError && (
                            <div
                                role="alert"
                                className="rounded-lg bg-red-50 p-4 text-red-700 text-sm"
                            >
                                {createError}
                            </div>
                        )}

                        {/* Actions */}

                        <div className="flex justify-end gap-3 border-t pt-4">
                            <button
                                type="button"
                                className="btn-ghost"
                                onClick={handleCloseCreate}
                                disabled={createDepartmentMutation.isPending}
                            >
                                Hủy
                            </button>

                            <button
                                type="submit"
                                className="btn-primary"
                                disabled={(createDepartmentMutation.isPending) || !actionAccess.can("cfg.department.create")} data-required-permission={String(("cfg.department.create"))}
                            >
                                <Plus size={16} />

                                {createDepartmentMutation.isPending
                                    ? 'Đang tạo...'
                                    : 'Tạo khoa'}
                            </button>
                        </div>
                    </fieldset>
                </form>
            </Modal>
            {/* ================================================= */}
            {/* SET DEPARTMENT STATUS MODAL */}
            {/* ================================================= */}

            <Modal
                open={statusTarget !== null}
                onClose={handleCloseStatus}
                title={
                    statusTarget?.status === 'ACTIVE'
                        ? 'Ngừng hoạt động khoa'
                        : 'Kích hoạt khoa'
                }
                size="md"
            >
                {statusTarget && (
                    <form
                        onSubmit={actionAccess.protect("cfg.department.set-status", handleSubmitStatus)}
                        className="space-y-5"
                    >
                        <fieldset
                            disabled={setDepartmentStatusMutation.isPending}
                            className="space-y-5"
                        >
                            {/* Thông tin khoa */}

                            <div className="rounded-lg bg-slate-50 p-4">
                                <p className="text-xs text-slate-500">
                                    Khoa được chọn
                                </p>

                                <p className="font-semibold mt-1">
                                    {statusTarget.name}
                                </p>

                                <p className="text-xs text-slate-500 mt-1">
                                    Mã khoa: {statusTarget.departmentCode}
                                </p>

                                <div className="mt-3">
                                    <Badge
                                        tone={
                                            statusTarget.status === 'ACTIVE'
                                                ? 'green'
                                                : 'red'
                                        }
                                    >
                                        {statusTarget.status === 'ACTIVE'
                                            ? 'Đang hoạt động'
                                            : 'Ngừng hoạt động'}
                                    </Badge>
                                </div>
                            </div>

                            {/* Cảnh báo */}

                            <div className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">
                                {statusTarget.status === 'ACTIVE'
                                    ? 'Bạn đang yêu cầu ngừng hoạt động khoa này. Hệ thống sẽ kiểm tra các ràng buộc nghiệp vụ trước khi cho phép thay đổi.'
                                    : 'Bạn đang yêu cầu kích hoạt lại khoa này.'}
                            </div>

                            {/* Lý do */}

                            <Field
                                label="Lý do thay đổi trạng thái"
                                required
                                hint="Bắt buộc nhập lý do, tối đa 500 ký tự."
                            >
                                <textarea
                                    className="field min-h-[100px]"
                                    value={statusReason}
                                    maxLength={500}
                                    required
                                    placeholder="Nhập lý do thay đổi trạng thái..."
                                    onChange={(event) => {
                                        setStatusReason(event.target.value);
                                        setStatusError('');
                                    }}
                                />
                            </Field>

                            {/* Version */}

                            <p className="text-xs text-slate-500">
                                Phiên bản dữ liệu: {statusTarget.version}
                            </p>

                            {/* Error */}

                            {statusError && (
                                <div
                                    role="alert"
                                    className="rounded-lg bg-red-50 p-4 text-red-700 text-sm"
                                >
                                    {statusError}
                                </div>
                            )}

                            {/* Actions */}

                            <div className="flex justify-end gap-3 border-t pt-4">
                                <button
                                    type="button"
                                    className="btn-ghost"
                                    onClick={handleCloseStatus}
                                    disabled={setDepartmentStatusMutation.isPending}
                                >
                                    Hủy
                                </button>

                                <button
                                    type="submit"
                                    className="btn-primary"
                                    disabled={(setDepartmentStatusMutation.isPending) || !actionAccess.can("cfg.department.set-status")} data-required-permission={String(("cfg.department.set-status"))}
                                >
                                    {setDepartmentStatusMutation.isPending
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