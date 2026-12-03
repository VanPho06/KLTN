import { useActionAccess } from '../lib/action-access';
// [S2.7 ROOMS - NEW FILE]

import { useEffect, useMemo, useState } from 'react';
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
    ROOM_TYPES,
    createRoom,
    getRoom,
    listRooms,
    loadRoomDepartments,
    roomErrorMessage,
    setRoomStatus,
    updateRoom,
    type Room,
    type RoomStatus,
    type RoomType,
} from '../features/rooms-api';

const LIMIT = 10;
const ROOMS_QUERY_KEY = ['s2', 'rooms'] as const;

const ROOM_TYPE_LABELS: Record<RoomType, string> = {
    CONSULTATION: 'Phòng khám',
    LAB: 'Phòng xét nghiệm',
    IMAGING: 'Phòng chẩn đoán hình ảnh',
    PROCEDURE: 'Phòng thủ thuật',
    TELECONSULT: 'Phòng tư vấn trực tuyến',
    PHARMACY: 'Nhà thuốc',
    CASHIER: 'Quầy thu ngân',
};

const STATUS_LABELS: Record<RoomStatus, string> = {
    ACTIVE: 'Đang hoạt động',
    MAINTENANCE: 'Đang bảo trì',
    INACTIVE: 'Ngừng hoạt động',
};

const ROOM_TYPE_OPTIONS = ROOM_TYPES.map(type => ({
    value: type,
    label: ROOM_TYPE_LABELS[type],
}));

type CreateForm = {
    roomCode: string;
    name: string;
    departmentId: string;
    roomType: RoomType;
};

function initialCreateForm(): CreateForm {
    return {
        roomCode: '',
        name: '',
        departmentId: '',
        roomType: 'CONSULTATION',
    };
}

function statusTone(status: RoomStatus) {
    if (status === 'ACTIVE') return 'green' as const;
    if (status === 'MAINTENANCE') return 'orange' as const;
    return 'gray' as const;
}

export function RoomsPage() {
  const actionAccess = useActionAccess();
    const queryClient = useQueryClient();

    // [S2.7: FILTERS]
    const [keywordInput, setKeywordInput] = useState('');
    const [keyword, setKeyword] = useState('');

    const [statusFilter, setStatusFilter] = useState('');
    const [typeFilter, setTypeFilter] = useState('');
    const [departmentFilter, setDepartmentFilter] = useState('');

    const [page, setPage] = useState(1);

    // [S2.7: MODAL STATES]
    const [createOpen, setCreateOpen] = useState(false);
    const [createForm, setCreateForm] =
        useState<CreateForm>(initialCreateForm);

    const [selectedId, setSelectedId] =
        useState<string | null>(null);

    const [isEditing, setIsEditing] = useState(false);
    const [editName, setEditName] = useState('');

    const [statusTarget, setStatusTarget] =
        useState<Room | null>(null);

    const [nextStatus, setNextStatus] =
        useState<RoomStatus>('MAINTENANCE');

    const [statusReason, setStatusReason] = useState('');

    const [actionError, setActionError] =
        useState<string | null>(null);

    const [notice, setNotice] =
        useState<string | null>(null);

    // [S2.7: DEBOUNCED SEARCH]
    useEffect(() => {
        const timer = window.setTimeout(() => {
            setKeyword(keywordInput.trim());
            setPage(1);
        }, 350);

        return () => window.clearTimeout(timer);
    }, [keywordInput]);

    // [S2.7: REAL DEPARTMENT DATA]
    const departmentsQuery = useQuery({
        queryKey: ['s2', 'rooms', 'departments'],
        queryFn: loadRoomDepartments,
        staleTime: 60_000,
    });

    const departments = useMemo(
        () => departmentsQuery.data ?? [],
        [departmentsQuery.data],
    );

    const departmentNames = useMemo(
        () => new Map(
            departments.map(department => [
                department.id,
                department.name,
            ]),
        ),
        [departments],
    );

    // [S2.7: ROOM LIST]
    const roomsQuery = useQuery({
        queryKey: [
            ...ROOMS_QUERY_KEY,
            'list',
            page,
            keyword,
            statusFilter,
            typeFilter,
            departmentFilter,
        ],
        queryFn: () => listRooms({
            page,
            limit: LIMIT,
            ...(keyword ? { q: keyword } : {}),
            ...(statusFilter
                ? { status: statusFilter as RoomStatus }
                : {}),
            ...(typeFilter
                ? { roomType: typeFilter as RoomType }
                : {}),
            ...(departmentFilter
                ? { departmentId: departmentFilter }
                : {}),
        }),
    });

    // [S2.7: ROOM DETAIL]
    const detailQuery = useQuery({
        queryKey: [...ROOMS_QUERY_KEY, 'detail', selectedId],
        queryFn: () => getRoom(selectedId!),
        enabled: selectedId !== null,
    });

    const selectedRoom = detailQuery.data;

    function departmentLabel(id: string | null): string {
        if (!id) return 'Không thuộc khoa';

        return departmentNames.get(id) ?? id;
    }

    function closeDetail() {
        setSelectedId(null);
        setIsEditing(false);
        setActionError(null);
    }

    function openDetail(room: Room) {
        setSelectedId(room.id);
        setIsEditing(false);
        setActionError(null);
        setNotice(null);
    }

    function openStatus(room: Room) {
        // Đóng modal chi tiết để tránh hai modal chồng lên nhau.
        closeDetail();

        setStatusTarget(room);
        setNextStatus(
            room.status === 'ACTIVE' ? 'MAINTENANCE' : 'ACTIVE',
        );
        setStatusReason('');
        setActionError(null);
        setNotice(null);
    }

    function refreshRooms() {
        void queryClient.invalidateQueries({
            queryKey: ROOMS_QUERY_KEY,
        });
    }

    // [S2.7: CREATE MUTATION]
    const createMutation = useMutation({
        mutationFn: createRoom,
        onSuccess: result => {
            setCreateOpen(false);
            setCreateForm(initialCreateForm());
            setActionError(null);

            setNotice(
                result.changed
                    ? 'Đã tạo phòng thành công.'
                    : 'Không có dữ liệu thay đổi.',
            );

            refreshRooms();
        },
    });

    // [S2.7: UPDATE MUTATION]
    const updateMutation = useMutation({
        mutationFn: ({
            id,
            name,
            expectedVersion,
        }: {
            id: string;
            name: string;
            expectedVersion: number;
        }) => updateRoom(id, { name, expectedVersion }),

        onSuccess: result => {
            setIsEditing(false);
            setActionError(null);

            setNotice(
                result.changed
                    ? 'Đã cập nhật tên phòng.'
                    : 'Tên phòng không thay đổi.',
            );

            refreshRooms();
        },
    });

    // [S2.7: STATUS MUTATION]
    const statusMutation = useMutation({
        mutationFn: ({
            id,
            status,
            reason,
            expectedVersion,
        }: {
            id: string;
            status: RoomStatus;
            reason: string;
            expectedVersion: number;
        }) => setRoomStatus(id, {
            status,
            reason,
            expectedVersion,
        }),

        onSuccess: result => {
            setStatusTarget(null);
            setStatusReason('');
            setActionError(null);

            setNotice(
                result.changed
                    ? 'Đã cập nhật trạng thái phòng.'
                    : 'Trạng thái phòng không thay đổi.',
            );

            refreshRooms();
        },
    });

    async function submitCreate(
        event: React.FormEvent<HTMLFormElement>,
    ) {
        event.preventDefault();
        setActionError(null);

        const name = createForm.name.trim();
        const roomCode = createForm.roomCode.trim().toUpperCase();

        if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(roomCode)) {
            setActionError(
                'Mã phòng chỉ được dùng A–Z, 0–9, dấu gạch dưới hoặc gạch ngang; tối đa 40 ký tự.',
            );
            return;
        }

        if (!name || name.length > 150) {
            setActionError('Tên phòng phải có 1–150 ký tự.');
            return;
        }

        try {
            await createMutation.mutateAsync({
                roomCode,
                name,
                departmentId: createForm.departmentId || null,
                roomType: createForm.roomType,
            });
        } catch (error) {
            setActionError(roomErrorMessage(error));
        }
    }

    async function submitEdit(
        event: React.FormEvent<HTMLFormElement>,
    ) {
        event.preventDefault();

        if (!selectedRoom) return;

        const name = editName.trim();

        if (!name || name.length > 150) {
            setActionError('Tên phòng phải có 1–150 ký tự.');
            return;
        }

        if (name === selectedRoom.name) {
            setIsEditing(false);
            return;
        }

        setActionError(null);

        try {
            await updateMutation.mutateAsync({
                id: selectedRoom.id,
                expectedVersion: selectedRoom.version,
                name,
            });
        } catch (error) {
            setActionError(roomErrorMessage(error));

            refreshRooms();
        }
    }

    async function submitStatus(
        event: React.FormEvent<HTMLFormElement>,
    ) {
        event.preventDefault();

        if (!statusTarget) return;

        const reason = statusReason.trim().replace(/\s+/g, ' ');

        if (!reason || reason.length > 500) {
            setActionError(
                'Lý do phải có 1–500 ký tự.',
            );
            return;
        }

        if (nextStatus === statusTarget.status) {
            setActionError('Hãy chọn trạng thái khác hiện tại.');
            return;
        }

        setActionError(null);

        try {
            await statusMutation.mutateAsync({
                id: statusTarget.id,
                expectedVersion: statusTarget.version,
                status: nextStatus,
                reason,
            });
        } catch (error) {
            setActionError(roomErrorMessage(error));

            refreshRooms();
        }
    }

    const activeDepartments = departments.filter(
        department => department.status === 'ACTIVE',
    );

    return (
        <div>
            <PageHead
                title="Quản lý phòng"
                desc="Quản lý danh mục phòng từ Access Service."
                actions={
                    <div className="flex flex-wrap gap-2">
                        <Link
                            to="/settings"
                            className="btn-ghost"
                        >
                            Thiết lập cơ sở
                        </Link>

                        <Link
                            to="/settings/departments"
                            className="btn-ghost"
                        >
                            Khoa
                        </Link>

                        <Link
                            to="/settings/specialties"
                            className="btn-ghost"
                        >
                            Chuyên khoa
                        </Link>
                        
                        <Link
                            to="/settings/services"
                            className="btn-ghost"
                        >
                            Dịch vụ khám chữa bệnh
                        </Link>
                        <button
                            type="button"
                            className="btn-primary"
                            onClick={actionAccess.protect("cfg.room.create", () => {
                                setCreateForm(initialCreateForm());
                                setActionError(null);
                                setNotice(null);
                                setCreateOpen(true);
                            })} data-required-permission={String(("cfg.room.create"))} disabled={!actionAccess.can("cfg.room.create")}
                        >
                            + Thêm phòng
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

            {/* [S2.7: FILTER PANEL] */}
            <Panel title="Tìm kiếm và lọc phòng">
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                    <Field label="Tìm kiếm">
                        <input
                            className="field"
                            placeholder="Tên hoặc mã phòng"
                            value={keywordInput}
                            onChange={event =>
                                setKeywordInput(event.target.value)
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
                                { value: '', label: 'Tất cả trạng thái' },
                                { value: 'ACTIVE', label: 'Đang hoạt động' },
                                { value: 'MAINTENANCE', label: 'Đang bảo trì' },
                                { value: 'INACTIVE', label: 'Ngừng hoạt động' },
                            ]}
                        />
                    </Field>

                    <Field label="Loại phòng">
                        <SelectBox
                            value={typeFilter}
                            onChange={value => {
                                setTypeFilter(value);
                                setPage(1);
                            }}
                            options={[
                                { value: '', label: 'Tất cả loại phòng' },
                                ...ROOM_TYPE_OPTIONS,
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
                                ...departments.map(department => ({
                                    value: department.id,
                                    label: department.name,
                                })),
                            ]}
                        />
                    </Field>
                </div>

                {departmentsQuery.isError && (
                    <p className="mt-3 text-xs text-orange-700">
                        Chưa tải được danh sách khoa. Chức năng tìm kiếm
                        phòng vẫn hoạt động.
                    </p>
                )}
            </Panel>

            {/* [S2.7: ROOM TABLE] */}
            <div className="mt-5">
                <Panel
                    title="Danh sách phòng"
                    action={
                        <button
                            type="button"
                            className="btn-outline"
                            onClick={refreshRooms}
                        >
                            Làm mới
                        </button>
                    }
                >
                    {roomsQuery.isPending ? (
                        <p className="py-8 text-center text-sm text-slate-500">
                            Đang tải danh sách phòng...
                        </p>
                    ) : roomsQuery.isError ? (
                        <div
                            role="alert"
                            className="rounded-lg bg-rose-50 p-4 text-sm text-rose-700"
                        >
                            {roomErrorMessage(roomsQuery.error)}
                        </div>
                    ) : roomsQuery.data.data.length === 0 ? (
                        <Empty label="Không tìm thấy phòng phù hợp" />
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-left text-sm">
                                <thead>
                                    <tr className="border-b text-xs text-slate-500">
                                        <th className="px-3 py-3">Mã phòng</th>
                                        <th className="px-3 py-3">Tên phòng</th>
                                        <th className="px-3 py-3">Loại phòng</th>
                                        <th className="px-3 py-3">Khoa</th>
                                        <th className="px-3 py-3">Trạng thái</th>
                                        <th className="px-3 py-3">Thao tác</th>
                                    </tr>
                                </thead>

                                <tbody>
                                    {roomsQuery.data.data.map(room => (
                                        <tr
                                            key={room.id}
                                            className="border-b border-slate-100"
                                        >
                                            <td className="px-3 py-3 font-semibold">
                                                {room.roomCode}
                                            </td>

                                            <td className="px-3 py-3">
                                                {room.name}
                                            </td>

                                            <td className="px-3 py-3">
                                                {ROOM_TYPE_LABELS[room.roomType]}
                                            </td>

                                            <td className="px-3 py-3">
                                                {departmentLabel(room.departmentId)}
                                            </td>

                                            <td className="px-3 py-3">
                                                <Badge tone={statusTone(room.status)}>
                                                    {STATUS_LABELS[room.status]}
                                                </Badge>
                                            </td>

                                            <td className="px-3 py-3">
                                                <div className="flex flex-wrap gap-2">
                                                    <button
                                                        type="button"
                                                        className="btn-ghost"
                                                        onClick={() => openDetail(room)}
                                                    >
                                                        Chi tiết
                                                    </button>

                                                    <button
                                                        type="button"
                                                        className={
                                                            room.status === 'ACTIVE'
                                                                ? 'rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100'
                                                                : 'rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100'
                                                        }
                                                        onClick={actionAccess.protect("cfg.room.set-status", () => openStatus(room))} data-required-permission={String(("cfg.room.set-status"))} disabled={!actionAccess.can("cfg.room.set-status")}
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

                    {/* [S2.7: PAGINATION] */}
                    {roomsQuery.isSuccess && (
                        <div className="mt-5 flex items-center justify-between gap-3 border-t pt-4">
                            <span className="text-xs text-slate-500">
                                Trang {page}
                            </span>

                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    className="btn-outline"
                                    disabled={page <= 1}
                                    onClick={() => setPage(value => value - 1)}
                                >
                                    Trước
                                </button>

                                <button
                                    type="button"
                                    className="btn-outline"
                                    disabled={!roomsQuery.data.pagination.hasMore}
                                    onClick={() => setPage(value => value + 1)}
                                >
                                    Sau
                                </button>
                            </div>
                        </div>
                    )}
                </Panel>
            </div>

            {/* [S2.7: CREATE MODAL] */}
            <Modal
                open={createOpen}
                title="Thêm phòng"
                onClose={() => setCreateOpen(false)}
            >
                <form onSubmit={actionAccess.protect("cfg.room.create", submitCreate)} className="space-y-4">
                    <Field label="Mã phòng" required>
                        <input
                            className="field"
                            maxLength={40}
                            value={createForm.roomCode}
                            onChange={event =>
                                setCreateForm(current => ({
                                    ...current,
                                    roomCode: event.target.value.toUpperCase(),
                                }))
                            }
                            placeholder="VD: PK001"
                            required
                        />
                    </Field>

                    <Field label="Tên phòng" required>
                        <input
                            className="field"
                            maxLength={150}
                            value={createForm.name}
                            onChange={event =>
                                setCreateForm(current => ({
                                    ...current,
                                    name: event.target.value,
                                }))
                            }
                            placeholder="VD: Phòng khám Nội 01"
                            required
                        />
                    </Field>

                    <Field label="Loại phòng" required>
                        <SelectBox
                            value={createForm.roomType}
                            options={ROOM_TYPE_OPTIONS}
                            onChange={value =>
                                setCreateForm(current => ({
                                    ...current,
                                    roomType: value as RoomType,
                                }))
                            }
                        />
                    </Field>

                    <Field
                        label="Khoa"
                        hint="Có thể không gắn khoa cho phòng dùng chung."
                    >
                        <SelectBox
                            value={createForm.departmentId}
                            options={[
                                {
                                    value: '',
                                    label: 'Không thuộc khoa',
                                },
                                ...activeDepartments.map(department => ({
                                    value: department.id,
                                    label: department.name,
                                })),
                            ]}
                            onChange={value =>
                                setCreateForm(current => ({
                                    ...current,
                                    departmentId: value,
                                }))
                            }
                        />
                    </Field>

                    {actionError && (
                        <p role="alert" className="text-sm text-rose-600">
                            {actionError}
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
                            disabled={(createMutation.isPending) || !actionAccess.can("cfg.room.create")} data-required-permission={String(("cfg.room.create"))}
                        >
                            {createMutation.isPending
                                ? 'Đang tạo...'
                                : 'Tạo phòng'}
                        </button>
                    </div>
                </form>
            </Modal>

            {/* [S2.7: DETAIL AND UPDATE MODAL] */}
            <Modal
                open={selectedId !== null}
                title="Chi tiết phòng"
                onClose={closeDetail}
            >
                {detailQuery.isPending ? (
                    <p className="text-sm text-slate-500">
                        Đang tải chi tiết...
                    </p>
                ) : detailQuery.isError ? (
                    <p role="alert" className="text-sm text-rose-600">
                        {roomErrorMessage(detailQuery.error)}
                    </p>
                ) : selectedRoom ? (
                    <div>
                        <InfoPair
                            name="Mã phòng"
                            value={selectedRoom.roomCode}
                        />

                        <InfoPair
                            name="Tên phòng"
                            value={selectedRoom.name}
                        />

                        <InfoPair
                            name="Loại phòng"
                            value={ROOM_TYPE_LABELS[selectedRoom.roomType]}
                        />

                        <InfoPair
                            name="Khoa"
                            value={departmentLabel(selectedRoom.departmentId)}
                        />

                        <InfoPair
                            name="Trạng thái"
                            value={STATUS_LABELS[selectedRoom.status]}
                        />

                        <InfoPair
                            name="Phiên bản"
                            value={selectedRoom.version}
                        />

                        {!isEditing ? (
                            <div className="mt-5 flex justify-end gap-2">
                                <button
                                    type="button"
                                    className="btn-outline"
                                    onClick={actionAccess.protect("cfg.room.set-status", () => openStatus(selectedRoom))} data-required-permission={String(("cfg.room.set-status"))} disabled={!actionAccess.can("cfg.room.set-status")}
                                >
                                    Đổi trạng thái
                                </button>

                                <button
                                    type="button"
                                    className="btn-primary"
                                    onClick={actionAccess.protect("cfg.room.update", () => {
                                        setEditName(selectedRoom.name);
                                        setIsEditing(true);
                                        setActionError(null);
                                    })} data-required-permission={String(("cfg.room.update"))} disabled={!actionAccess.can("cfg.room.update")}
                                >
                                    Sửa tên
                                </button>
                            </div>
                        ) : (
                            <form
                                onSubmit={actionAccess.protect("cfg.room.update", submitEdit)}
                                className="mt-5 space-y-4"
                            >
                                <Field label="Tên phòng mới" required>
                                    <input
                                        className="field"
                                        maxLength={150}
                                        value={editName}
                                        onChange={event =>
                                            setEditName(event.target.value)
                                        }
                                        required
                                    />
                                </Field>

                                <p className="text-xs text-slate-500">
                                    Mã phòng, khoa và loại phòng không thể sửa
                                    bằng API hiện tại.
                                </p>

                                {actionError && (
                                    <p
                                        role="alert"
                                        className="text-sm text-rose-600"
                                    >
                                        {actionError}
                                    </p>
                                )}

                                <div className="flex justify-end gap-2">
                                    <button
                                        type="button"
                                        className="btn-outline"
                                        onClick={() => setIsEditing(false)}
                                    >
                                        Hủy
                                    </button>

                                    <button
                                        type="submit"
                                        className="btn-primary"
                                        disabled={(updateMutation.isPending) || !actionAccess.can("cfg.room.update")} data-required-permission={String(("cfg.room.update"))}
                                    >
                                        {updateMutation.isPending
                                            ? 'Đang lưu...'
                                            : 'Lưu'}
                                    </button>
                                </div>
                            </form>
                        )}
                    </div>
                ) : null}
            </Modal>

            {/* [S2.7: STATUS MODAL] */}
            <Modal
                open={statusTarget !== null}
                title="Cập nhật trạng thái phòng"
                onClose={() => {
                    setStatusTarget(null);
                    setActionError(null);
                }}
            >
                {statusTarget && (
                    <form onSubmit={actionAccess.protect("cfg.room.set-status", submitStatus)} className="space-y-4">
                        <div className="rounded-lg bg-slate-50 p-4 text-sm">
                            <p>
                                <strong>Phòng:</strong> {statusTarget.name}
                            </p>

                            <p className="mt-2">
                                <strong>Hiện tại:</strong>{' '}
                                {STATUS_LABELS[statusTarget.status]}
                            </p>
                        </div>

                        <Field label="Trạng thái mới" required>
                            <SelectBox
                                value={nextStatus}
                                onChange={value =>
                                    setNextStatus(value as RoomStatus)
                                }
                                options={[
                                    {
                                        value: 'ACTIVE',
                                        label: 'Đang hoạt động',
                                    },
                                    {
                                        value: 'MAINTENANCE',
                                        label: 'Đang bảo trì',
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
                                value={statusReason}
                                onChange={event =>
                                    setStatusReason(event.target.value)
                                }
                                placeholder="Nhập lý do thay đổi trạng thái"
                                required
                            />
                        </Field>

                        {actionError && (
                            <p role="alert" className="text-sm text-rose-600">
                                {actionError}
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
                                disabled={(statusMutation.isPending) || !actionAccess.can("cfg.room.set-status")} data-required-permission={String(("cfg.room.set-status"))}
                            >
                                {statusMutation.isPending
                                    ? 'Đang cập nhật...'
                                    : 'Xác nhận'}
                            </button>
                        </div>
                    </form>
                )}
            </Modal>
        </div>
    );
}