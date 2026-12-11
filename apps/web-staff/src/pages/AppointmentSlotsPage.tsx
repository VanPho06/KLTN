import { useActionAccess } from '../lib/action-access';
import { slotActionPermission } from '../lib/action-access-policy';
// [S2.9: NEW FILE]

import { useState, type FormEvent } from 'react';
import { SlotGenerationPanel } from '../components/SlotGenerationPanel';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  Badge, Empty, Field, InfoPair,
  Modal, PageHead, Panel, SelectBox,
} from '../components/UI';

import {
  addCalendarDays,
  changeSlotStatus,
  dateRangeValid,
  formatInZone,
  getSlot,
  listSlots,
  loadAllSchedules,
  schedulingError,
  todayLocal,
  type Slot,
  type SlotStatus,
  type ScheduleMode,
} from '../features/scheduling-api';

import { SchedulingHierarchyFields, useSchedulingHierarchy, hierarchyParams, scheduleMatchesHierarchy, type SchedulingHierarchy } from '../components/SchedulingHierarchyFields';

const KEY = ['s2', 'appointment-slots'] as const;

type SlotAction = 'block' | 'unblock' | 'close';

type SlotFilters = SchedulingHierarchy & {
  fromDate: string;
  toDate: string;
  futureOnly: boolean;
  status: string;
  mode: string;
  scheduleId: string;
};

function initialFilters(): SlotFilters {
  const today = todayLocal();

  return {
    fromDate: today,
    toDate: addCalendarDays(today, 6),
    futureOnly: true,
    status: '',
    mode: '',
    scheduleId: '',
    departmentId: '', specialtyId: '', practitionerId: '',
  };
}

function slotTone(status: SlotStatus) {
  if (status === 'OPEN') return 'green' as const;
  if (status === 'FULL') return 'blue' as const;
  if (status === 'BLOCKED') return 'orange' as const;
  return 'gray' as const;
}

export function AppointmentSlotsPage() {
  const actionAccess = useActionAccess();
  const client = useQueryClient();

  const [filters, setFilters] =
    useState<SlotFilters>(initialFilters);

  const [appliedFilters, setAppliedFilters] =
    useState<SlotFilters>(initialFilters);

  const [page, setPage] = useState(1);

  const [selectedId, setSelectedId] =
    useState<string | null>(null);

  const [statusTarget, setStatusTarget] =
    useState<{
      slot: Slot;
      action: SlotAction;
    } | null>(null);

  const [reason, setReason] = useState('');
  const [statusError, setStatusError] =
    useState<string | null>(null);

  const [notice, setNotice] =
    useState<string | null>(null);

  const schedulesQuery = useQuery({
    queryKey: ['s2', 'all-schedules-for-slots'],
    queryFn: loadAllSchedules,
  });

  const schedules = schedulesQuery.data ?? [];
  const hierarchyOptions = useSchedulingHierarchy();
  const sourceSchedules = schedules.filter(item => scheduleMatchesHierarchy(item, filters, hierarchyOptions.specialties));
  const doctorName = (id: string) => hierarchyOptions.practitioners.find(p => p.practitionerId === id)?.fullName ?? 'Chưa tra được tên bác sĩ';
  const specialtyName = (id: string) => hierarchyOptions.specialties.find(p => p.id === id)?.name ?? 'Chưa tra được tên chuyên khoa';
  const scheduleLabel = (item: (typeof schedules)[number]) =>
    `${doctorName(item.practitionerId)} · ${specialtyName(item.specialtyId)} · ${item.validFromDate} → ${item.validToDate} · ${item.status}`;

  // [S2.9: SLOT LIST]
  const slotsQuery = useQuery({
    queryKey: [...KEY, 'list', appliedFilters, page],

    queryFn: () => listSlots({
      fromDate: appliedFilters.fromDate,
      toDate: appliedFilters.toDate,
      futureOnly: appliedFilters.futureOnly,
      page,
      limit: 20,
      ...hierarchyParams(appliedFilters),

      ...(appliedFilters.status
        ? { status: appliedFilters.status as SlotStatus }
        : {}),

      ...(appliedFilters.mode
        ? { mode: appliedFilters.mode as ScheduleMode }
        : {}),

      ...(appliedFilters.scheduleId
        ? { scheduleId: appliedFilters.scheduleId }
        : {}),
    }),

    enabled: dateRangeValid(
      appliedFilters.fromDate,
      appliedFilters.toDate,
      31,
    ),
  });

  // [S2.9: SLOT DETAIL]
  const detailQuery = useQuery({
    queryKey: [...KEY, 'detail', selectedId],
    queryFn: () => getSlot(selectedId!),
    enabled: selectedId !== null,
  });

  // [S2.9: SLOT STATUS]
  const statusMutation = useMutation({
    mutationFn: ({
      slot,
      action,
      reason,
    }: {
      slot: Slot;
      action: SlotAction;
      reason: string;
    }) => changeSlotStatus(
      slot.id,
      action,
      {
        expectedVersion: slot.version,
        reason,
      },
    ),

    onSuccess: result => {
      setStatusTarget(null);
      setReason('');
      setStatusError(null);

      setNotice(
        result.changed
          ? 'Đã cập nhật trạng thái slot.'
          : 'Trạng thái không thay đổi.',
      );

      void client.invalidateQueries({
        queryKey: KEY,
      });
    },
  });

  function refresh() {
    void client.invalidateQueries({
      queryKey: KEY,
    });
  }

  function applyFilters() {
    if (!dateRangeValid(
      filters.fromDate,
      filters.toDate,
      31,
    )) {
      setNotice(
        'Khoảng tìm kiếm phải từ 1 đến 31 ngày.',
      );
      return;
    }

    setNotice(null);
    setPage(1);
    setAppliedFilters({ ...filters });
  }

  function openSlotAction(
    slot: Slot,
    action: SlotAction,
  ) {
    setSelectedId(null);
    setStatusTarget({ slot, action });
    setReason('');
    setStatusError(null);
  }

  async function submitStatus(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    if (!statusTarget) return;

    const normalizedReason =
      reason.trim().replace(/\s+/g, ' ');

    if (!normalizedReason || normalizedReason.length > 500) {
      setStatusError('Lý do phải có 1–500 ký tự.');
      return;
    }

    setStatusError(null);

    try {
      await statusMutation.mutateAsync({
        ...statusTarget,
        reason: normalizedReason,
      });
    } catch (error) {
      setStatusError(schedulingError(error));
      refresh();
    }
  }

  function renderSlotActions(slot: Slot) {
    if (
      slot.status === 'CLOSED' ||
      slot.status === 'FULL' ||
      slot.reservedCount > 0
    ) {
      return null;
    }

    return (
      <div className="flex flex-wrap gap-2">
        {slot.status === 'OPEN' && (
          <button
            type="button"
            className="btn-outline"
            onClick={actionAccess.protect("apt.slot.block", () => openSlotAction(slot, 'block'))} data-required-permission={String(("apt.slot.block"))} disabled={!actionAccess.can("apt.slot.block")}
          >
            Khóa
          </button>
        )}

        {slot.status === 'BLOCKED' && (
          <button
            type="button"
            className="btn-outline"
            onClick={actionAccess.protect("apt.slot.unblock", () => openSlotAction(slot, 'unblock'))} data-required-permission={String(("apt.slot.unblock"))} disabled={!actionAccess.can("apt.slot.unblock")}
          >
            Mở khóa
          </button>
        )}

        {['OPEN', 'BLOCKED'].includes(slot.status) && (
          <button
            type="button"
            className="btn-outline"
            onClick={actionAccess.protect("apt.slot.close", () => openSlotAction(slot, 'close'))} data-required-permission={String(("apt.slot.close"))} disabled={!actionAccess.can("apt.slot.close")}
          >
            Đóng
          </button>
        )}
      </div>
    );
  }

  const listTimeZone =
    slotsQuery.data?.timeZone ?? 'UTC';

  return (
    <div>
      <PageHead
        title="Quản lý slot khám"
        desc="Xem trước, sinh và quản lý khung giờ khám bệnh."
        actions={
          <Link
            className="btn-ghost"
            to="/scheduling/schedules"
          >
            Lịch làm việc bác sĩ
          </Link>
        }
      />

      {notice && (
        <p
          role="status"
          className="mb-4 rounded-lg bg-blue-50 p-3 text-sm text-blue-700"
        >
          {notice}
        </p>
      )}

      {/* [S2.9: GENERATE SLOTS] — separate state from list filters */}
      <SlotGenerationPanel schedules={schedules} options={hierarchyOptions}
        loading={schedulesQuery.isPending} error={schedulesQuery.error}
        onRefresh={() => { void schedulesQuery.refetch(); }} />

      {/* [S2.9: SLOT FILTERS] */}
      <div id="slot-list-filters" className="mt-5">
        <Panel title="Tìm kiếm slot">
          <p className="muted mb-3">Lọc theo lịch làm việc và ngày khám. Khung giờ được sinh từ lịch nguồn; thay đổi trạng thái không tự dời lịch hẹn.</p>
          <div className="grid gap-4 md:grid-cols-3">
            <SchedulingHierarchyFields value={filters} onChange={value => setFilters(current => ({ ...current, ...value, scheduleId: '' }))} options={hierarchyOptions} />
            <Field label="Từ ngày">
              <input
                type="date"
                className="field"
                value={filters.fromDate}
                onChange={event =>
                  setFilters(current => ({
                    ...current,
                    fromDate: event.target.value,
                  }))
                }
              />
            </Field>

            <Field label="Đến ngày">
              <input
                type="date"
                className="field"
                value={filters.toDate}
                onChange={event =>
                  setFilters(current => ({
                    ...current,
                    toDate: event.target.value,
                  }))
                }
              />
            </Field>

            <Field label="Trạng thái">
              <SelectBox
                value={filters.status}
                onChange={status =>
                  setFilters(current => ({
                    ...current,
                    status,
                  }))
                }
                options={[
                  { value: '', label: 'Tất cả' },
                  { value: 'OPEN', label: 'Còn chỗ' },
                  { value: 'FULL', label: 'Đầy' },
                  { value: 'BLOCKED', label: 'Bị khóa' },
                  { value: 'CLOSED', label: 'Đã đóng' },
                ]}
              />
            </Field>

            <Field label="Hình thức khám">
              <SelectBox
                value={filters.mode}
                onChange={mode =>
                  setFilters(current => ({
                    ...current,
                    mode,
                  }))
                }
                options={[
                  { value: '', label: 'Tất cả' },
                  { value: 'IN_PERSON', label: 'Trực tiếp' },
                  { value: 'ONLINE', label: 'Trực tuyến' },
                ]}
              />
            </Field>

            <Field label="Lịch nguồn">
              <SelectBox
                value={filters.scheduleId}
                onChange={scheduleId =>
                  setFilters(current => ({
                    ...current,
                    scheduleId,
                  }))
                }
                options={[
                  { value: '', label: 'Tất cả lịch' },
                  ...sourceSchedules.map(item => ({
                    value: item.id,
                    label: scheduleLabel(item),
                  })),
                ]}
              />
            </Field>

            <Field label="Thời gian">
              <SelectBox
                value={String(filters.futureOnly)}
                onChange={value =>
                  setFilters(current => ({
                    ...current,
                    futureOnly: value === 'true',
                  }))
                }
                options={[
                  { value: 'true', label: 'Chỉ slot tương lai' },
                  { value: 'false', label: 'Bao gồm slot quá khứ' },
                ]}
              />
            </Field>
          </div>

          {hierarchyOptions.error && <p role="alert" className="mt-2 text-sm text-rose-600">{hierarchyOptions.error}</p>}
          <div className="flex flex-wrap gap-2 mt-4">
            <button type="button" className="btn-primary" onClick={applyFilters}>Áp dụng bộ lọc</button>
            <button type="button" className="btn-ghost" onClick={() => { const next = initialFilters(); setFilters(next); setAppliedFilters(next); setPage(1); setNotice(null); }}>Đặt lại bộ lọc</button>
          </div>
        </Panel>
      </div>

      {/* [S2.9: SLOT LIST] */}
      <div className="mt-5">
        <Panel
          title="Danh sách slot"
          action={
            <button
              type="button"
              className="btn-outline"
              onClick={refresh}
            >
              Làm mới
            </button>
          }
        >
          {slotsQuery.isPending ? (
            <p>Đang tải slot...</p>
          ) : slotsQuery.isError ? (
            <p role="alert" className="text-sm text-rose-600">
              {schedulingError(slotsQuery.error)}
            </p>
          ) : slotsQuery.data.data.length === 0 ? (
            <Empty label="Không có slot phù hợp" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-slate-500">
                    <th className="p-3">Bắt đầu</th>
                    <th className="p-3">Bác sĩ</th>
                    <th className="p-3">Chuyên khoa</th>
                    <th className="p-3">Hình thức</th>
                    <th className="p-3">Chỗ còn lại</th>
                    <th className="p-3">Trạng thái</th>
                    <th className="p-3">Thao tác</th>
                  </tr>
                </thead>

                <tbody>
                  {slotsQuery.data.data.map(slot => (
                    <tr key={slot.id} className="border-b">
                      <td className="p-3">
                        {formatInZone(
                          slot.startAt,
                          listTimeZone,
                        )}
                      </td>

                      <td className="p-3">{doctorName(slot.practitionerId)}</td>
                      <td className="p-3">{specialtyName(slot.specialtyId)}</td>
                      <td className="p-3">
                        {slot.mode === 'ONLINE'
                          ? 'Trực tuyến'
                          : 'Trực tiếp'}
                      </td>

                      <td className="p-3">
                        {slot.remainingCapacity}/{slot.capacity}
                      </td>

                      <td className="p-3">
                        <Badge tone={slotTone(slot.status)}>
                          {slot.status}
                        </Badge>
                      </td>

                      <td className="p-3">
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            className="btn-outline"
                            onClick={() =>
                              setSelectedId(slot.id)
                            }
                          >
                            Chi tiết
                          </button>

                          {renderSlotActions(slot)}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {slotsQuery.isSuccess && (
            <div className="mt-4 flex justify-between border-t pt-4">
              <span>Trang {page}</span>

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
                  disabled={!slotsQuery.data.pagination.hasMore}
                  onClick={() => setPage(p => p + 1)}
                >
                  Sau
                </button>
              </div>
            </div>
          )}
        </Panel>
      </div>

      {/* [S2.9: SLOT DETAIL] */}
      <Modal
        open={selectedId !== null}
        title="Chi tiết slot khám"
        onClose={() => setSelectedId(null)}
      >
        {detailQuery.isPending ? (
          <p>Đang tải chi tiết...</p>
        ) : detailQuery.isError ? (
          <p role="alert" className="text-rose-600">
            {schedulingError(detailQuery.error)}
          </p>
        ) : detailQuery.data ? (
          <div>
            <InfoPair
              name="Slot ID"
              value={detailQuery.data.data.id}
            />

            <InfoPair
              name="Schedule ID"
              value={detailQuery.data.data.scheduleId}
            />

            <InfoPair
              name="Bắt đầu"
              value={formatInZone(
                detailQuery.data.data.startAt,
                detailQuery.data.timeZone,
              )}
            />

            <InfoPair
              name="Kết thúc"
              value={formatInZone(
                detailQuery.data.data.endAt,
                detailQuery.data.timeZone,
              )}
            />

            <InfoPair
              name="Trạng thái"
              value={detailQuery.data.data.status}
            />

            <InfoPair
              name="Sức chứa"
              value={detailQuery.data.data.capacity}
            />

            <InfoPair
              name="Đã giữ"
              value={detailQuery.data.data.reservedCount}
            />

            <InfoPair
              name="Còn lại"
              value={detailQuery.data.data.remainingCapacity}
            />

            <InfoPair
              name="Version"
              value={detailQuery.data.data.version}
            />

            <div className="mt-4">
              {renderSlotActions(detailQuery.data.data)}
            </div>
          </div>
        ) : null}
      </Modal>

      {/* [S2.9: SLOT ACTION MODAL] */}
      <Modal
        open={statusTarget !== null}
        title="Thay đổi trạng thái slot"
        onClose={() => setStatusTarget(null)}
      >
        {statusTarget && (
          <form
            onSubmit={actionAccess.protect(slotActionPermission(statusTarget?.action), submitStatus)}
            className="space-y-4"
          >
            <p className="text-sm">
              Hành động:{' '}
              <strong>{statusTarget.action}</strong>
            </p>

            <p className="text-xs text-slate-500">
              Slot: {statusTarget.slot.id}
            </p>

            <Field label="Lý do" required>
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

            {statusError && (
              <p role="alert" className="text-sm text-rose-600">
                {statusError}
              </p>
            )}

            <button
              type="submit"
              className="btn-primary"
              disabled={(statusMutation.isPending) || !actionAccess.can(slotActionPermission(statusTarget?.action))} data-required-permission={String((slotActionPermission(statusTarget?.action)) ?? '')}
            >
              Xác nhận
            </button>
          </form>
        )}
      </Modal>
    </div>
  );
}