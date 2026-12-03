import { useActionAccess } from '../lib/action-access';
// [S2-FACILITY: ADDED]
// Màn hình quản lý thông tin cơ sở y tế bằng dữ liệu thật.

import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import axios from 'axios';
import { Building2, Save, RefreshCw } from 'lucide-react';

import { Badge, Field, PageHead, Panel } from '../components/UI';

import {
    getFacility,
    updateFacility,
    type FacilityDetail,
    type FacilityAddress,
    type UpdateFacilityInput,
} from '../features/facility-api';
import {AuthorizedLink as Link} from '../components/WorkspaceTools';

// =====================================================
// 1. Kiểu dữ liệu dành cho form
// =====================================================

interface FacilityForm {
    name: string;
    phone: string;
    address: FacilityAddress;
}

// Chuyển dữ liệu Backend thành dữ liệu form
function toForm(facility: FacilityDetail): FacilityForm {
    return {
        name: facility.name,
        phone: facility.phone ?? '',
        address: { ...facility.address },
    };
}

// =====================================================
// 2. Xử lý thông báo lỗi từ Backend
// =====================================================

function getErrorMessage(error: unknown): string {
    if (axios.isAxiosError(error)) {
        const response = error.response;

        if (!response) {
            return 'Không thể kết nối API Gateway hoặc Access Service.';
        }

        const body = response.data as {
            error?: {
                code?: string;
                message?: string;
            };
        } | undefined;

        const code = body?.error?.code;

        if (code === 'VERSION_CONFLICT') {
            return 'Thông tin cơ sở đã được người khác cập nhật. Vui lòng tải lại dữ liệu.';
        }

        if (response.status === 403) {
            return 'Tài khoản của bạn không có quyền thực hiện thao tác này.';
        }

        if (response.status === 401) {
            return 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.';
        }

        return body?.error?.message ?? 'Không thể hoàn thành yêu cầu.';
    }

    return 'Đã xảy ra lỗi không xác định.';
}

// =====================================================
// 3. Component chính
// =====================================================

export function FacilitySettingsPage() {
  const actionAccess = useActionAccess();
    const queryClient = useQueryClient();

    const [form, setForm] = useState<FacilityForm | null>(null);
    const [message, setMessage] = useState('');

    // [S2-FACILITY: API READ]
    // GET /access/catalog/facility

    const facilityQuery = useQuery({
        queryKey: ['facility'],
        queryFn: getFacility,
        retry: false,
    });

    const facility = facilityQuery.data;

    // Đồng bộ dữ liệu Backend vào form
    useEffect(() => {
        if (facility) {
            setForm(toForm(facility));
        }
    }, [facility]);

    // [S2-FACILITY: API UPDATE]
    // PATCH /access/catalog/facility

    const updateMutation = useMutation({
        mutationFn: updateFacility,

        onSuccess: async ({ changed }) => {
            setMessage(
                changed
                    ? 'Cập nhật thông tin cơ sở thành công.'
                    : 'Thông tin cơ sở không có thay đổi.'
            );

            await queryClient.invalidateQueries({
                queryKey: ['facility'],
            });
        },

        onError: async (error) => {
            setMessage(getErrorMessage(error));

            if (
                axios.isAxiosError(error) &&
                error.response?.status === 409
            ) {
                await queryClient.invalidateQueries({
                    queryKey: ['facility'],
                });
            }
        },
    });

    // =====================================================
    // 4. Cập nhật form
    // =====================================================

    function updateField(
        field: 'name' | 'phone',
        value: string
    ) {
        setForm((prev) =>
            prev
                ? {
                    ...prev,
                    [field]: value,
                }
                : prev
        );
    }

    function updateAddress(
        field: keyof FacilityAddress,
        value: string
    ) {
        setForm((prev) =>
            prev
                ? {
                    ...prev,
                    address: {
                        ...prev.address,
                        [field]: value,
                    },
                }
                : prev
        );
    }

    // =====================================================
    // 5. Lưu thông tin
    // =====================================================

    function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();

        if (!facility || !form || updateMutation.isPending) {
            return;
        }

        setMessage('');

        const name = form.name.trim();
        const phone = form.phone.trim();

        const address: FacilityAddress = {
            line: form.address.line.trim(),
            ward: form.address.ward.trim(),
            district: form.address.district.trim(),
            province: form.address.province.trim(),
            countryCode: form.address.countryCode.trim().toUpperCase(),
        };

        if (!name || name.length > 200) {
            setMessage('Tên cơ sở phải có từ 1 đến 200 ký tự.');
            return;
        }

        if (phone && !/^\+?[0-9]{8,15}$/.test(phone)) {
            setMessage('Số điện thoại phải có 8–15 chữ số.');
            return;
        }

        if (Object.values(address).some((value) => !value)) {
            setMessage('Vui lòng nhập đầy đủ thông tin địa chỉ.');
            return;
        }

        if (!/^[A-Z]{2}$/.test(address.countryCode)) {
            setMessage('Mã quốc gia phải gồm hai chữ cái, ví dụ VN.');
            return;
        }

        // Chỉ gửi các trường thật sự thay đổi.
        const input: UpdateFacilityInput = {
            expectedVersion: facility.version,
        };

        if (name !== facility.name) {
            input.name = name;
        }

        if (phone !== (facility.phone ?? '')) {
            input.phone = phone || null;
        }

        if (
            JSON.stringify(address) !==
            JSON.stringify(facility.address)
        ) {
            input.address = address;
        }

        if (Object.keys(input).length === 1) {
            setMessage('Bạn chưa thay đổi thông tin nào.');
            return;
        }

        updateMutation.mutate(input);
    }

    // =====================================================
    // 6. Loading / Error
    // =====================================================

    if (facilityQuery.isPending) {
        return (
            <div className="panel p-6 text-sm text-slate-500">
                Đang tải thông tin cơ sở...
            </div>
        );
    }

    if (facilityQuery.isError || !facility || !form) {
        return (
            <div className="panel p-6 space-y-4">
                <p className="text-red-600 text-sm">
                    {getErrorMessage(facilityQuery.error)}
                </p>

                <button
                    type="button"
                    className="btn-primary"
                    onClick={() => void facilityQuery.refetch()}
                >
                    <RefreshCw size={16} />
                    Thử lại
                </button>
            </div>
        );
    }

    // =====================================================
    // 7. Giao diện
    // =====================================================

    return (
        <>
            <PageHead
                title="Thiết lập cơ sở y tế"
                desc="Quản lý thông tin cơ sở khám bệnh trong hệ thống SHMS."
                actions={
                    <>
                        <Link
                            to="/settings/departments"
                            className="btn-ghost"
                        >
                            Quản lý khoa
                        </Link>
                        {/* [S2-SPECIALTY: ADDED] */}
                        <Link
                            to="/settings/specialties"
                            className="btn-ghost"
                        >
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
                        <button
                            type="button"
                            className="btn-ghost"
                            onClick={() => {
                                setMessage('');
                                void facilityQuery.refetch();
                            }}
                            disabled={updateMutation.isPending}
                        >
                            <RefreshCw size={16} />
                            Tải lại
                        </button>
                    </>
                }
            />

            <div className="max-w-4xl">
                <Panel
                    title="Thông tin cơ sở"
                    icon={<Building2 size={18} />}
                >
                    <form onSubmit={actionAccess.protect("cfg.facility.update", handleSubmit)} className="space-y-5">
                        {/* Thông tin chỉ đọc */}

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <Field label="Mã cơ sở">
                                <input
                                    className="field bg-slate-50"
                                    value={facility.facilityCode}
                                    disabled
                                />
                            </Field>

                            <Field label="Trạng thái">
                                <div className="pt-2">
                                    <Badge
                                        tone={
                                            facility.status === 'ACTIVE'
                                                ? 'green'
                                                : 'red'
                                        }
                                    >
                                        {facility.status === 'ACTIVE'
                                            ? 'Đang hoạt động'
                                            : 'Ngừng hoạt động'}
                                    </Badge>
                                </div>
                            </Field>
                        </div>

                        <fieldset
                            disabled={(updateMutation.isPending) || !actionAccess.can("cfg.facility.update")}
                            className="space-y-5"
                        >
                            {/* Thông tin được phép cập nhật */}

                            <Field label="Tên cơ sở" required>
                                <input
                                    className="field"
                                    value={form.name}
                                    maxLength={200}
                                    onChange={(e) =>
                                        updateField('name', e.target.value)
                                    }
                                />
                            </Field>

                            <Field label="Số điện thoại">
                                <input
                                    className="field"
                                    value={form.phone}
                                    onChange={(e) =>
                                        updateField('phone', e.target.value)
                                    }
                                    placeholder="Ví dụ: 02812345678"
                                />
                            </Field>

                            <div className="border-t pt-5">
                                <h3 className="font-semibold mb-4">
                                    Địa chỉ cơ sở
                                </h3>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <Field label="Địa chỉ chi tiết" required>
                                        <input
                                            className="field"
                                            value={form.address.line}
                                            onChange={(e) =>
                                                updateAddress('line', e.target.value)
                                            }
                                        />
                                    </Field>

                                    <Field label="Phường / Xã" required>
                                        <input
                                            className="field"
                                            value={form.address.ward}
                                            onChange={(e) =>
                                                updateAddress('ward', e.target.value)
                                            }
                                        />
                                    </Field>

                                    <Field label="Quận / Huyện" required>
                                        <input
                                            className="field"
                                            value={form.address.district}
                                            onChange={(e) =>
                                                updateAddress('district', e.target.value)
                                            }
                                        />
                                    </Field>

                                    <Field label="Tỉnh / Thành phố" required>
                                        <input
                                            className="field"
                                            value={form.address.province}
                                            onChange={(e) =>
                                                updateAddress('province', e.target.value)
                                            }
                                        />
                                    </Field>

                                    <Field label="Mã quốc gia" required>
                                        <input
                                            className="field"
                                            value={form.address.countryCode}
                                            maxLength={2}
                                            onChange={(e) =>
                                                updateAddress('countryCode', e.target.value)
                                            }
                                        />
                                    </Field>

                                    <Field label="Múi giờ">
                                        <input
                                            className="field bg-slate-50"
                                            value={facility.timezone}
                                            disabled
                                        />
                                    </Field>
                                </div>
                            </div>

                            {message && (
                                <div
                                    role="status"
                                    className="rounded-lg bg-blue-50 p-4 text-sm text-blue-700"
                                >
                                    {message}
                                </div>
                            )}

                            <div className="flex items-center justify-between border-t pt-5">
                                <span className="text-xs text-slate-500">
                                    Phiên bản dữ liệu: {facility.version}
                                </span>

                                <button
                                    type="submit"
                                    className="btn-primary"
                                    disabled={(updateMutation.isPending) || !actionAccess.can("cfg.facility.update")} data-required-permission={String(("cfg.facility.update"))}
                                >
                                    <Save size={16} />

                                    {updateMutation.isPending
                                        ? 'Đang lưu...'
                                        : 'Lưu thay đổi'}
                                </button>
                            </div>
                        </fieldset>
                    </form>
                </Panel>
            </div>
        </>
    );
}