import { useActionAccess } from '../lib/action-access';
import { slotActionPermission } from '../lib/action-access-policy';
// [S2.9: NEW FILE]

import { useRef, useState, type FormEvent } from 'react';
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
  generateSlots,
  getSlot,
  listSlots,
  loadAllSchedules,
  previewSlots,
  schedulingError,
  todayLocal,
  type Slot,
  type SlotStatus,
  type ScheduleMode,
} from '../features/scheduling-api';

const KEY = ['s2', 'appointment-slots'] as const;

type SlotAction = 'block' | 'unblock' | 'close';

type SlotFilters = {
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

  // [S2.9: SLOT GENERATION STATE]
  const [generationScheduleId, setGenerationScheduleId] =
    useState('');

  const [generationFromDate, setGenerationFromDate] =
    useState(todayLocal());

  const [generationToDate, setGenerationToDate] =
    useState(addCalendarDays(todayLocal(), 6));

  // Giữ nguyên UUID v4 khi thử gửi lại đúng request.
  const generationKeyRef = useRef({
    fingerprint: '',
    key: '',
  });

  const schedulesQuery = useQuery({
    queryKey: ['s2', 'all-schedules-for-slots'],
    queryFn: loadAllSchedules,
  });

  const schedules = schedulesQuery.data ?? [];

  const publishedSchedules = schedules.filter(
    item => item.status === 'PUBLISHED',
  );

  const generationSchedule = publishedSchedules.find(
    item => item.id === generationScheduleId,
  );

  // [S2.9: SLOT LIST]
  const slotsQuery = useQuery({
    queryKey: [...KEY, 'list', appliedFilters, page],

    queryFn: () => listSlots({
      fromDate: appliedFilters.fromDate,
      toDate: appliedFilters.toDate,
      futureOnly: appliedFilters.futureOnly,
      page,
      limit: 20,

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

  // [S2.9: SLOT PREVIEW]
  const previewMutation = useMutation({
    mutationFn: ({
      scheduleId,
      fromDate,
      toDate,
    }: {
      scheduleId: string;
      fromDate: string;
      toDate: string;
    }) => previewSlots(
      scheduleId,
      fromDate,
      toDate,
    ),
  });

  // [S2.9: SLOT GENERATION]
  const generateMutation = useMutation({
    mutationFn: ({
      scheduleId,
      expectedScheduleVersion,
      fromDate,
      toDate,
      key,
    }: {
      scheduleId: string;
      expectedScheduleVersion: number;
      fromDate: string;
      toDate: string;
      key: string;
    }) => generateSlots(
      scheduleId,
      {
        expectedScheduleVersion,
        fromDate,
        toDate,
      },
      key,
    ),

    onSuccess: result => {
      setNotice(
        result.replayed
          ? 'Đã nhận lại kết quả của yêu cầu sinh slot trước đó.'
          : `Đã tạo ${result.data.createdCount} slot, ` +
            `${result.data.existingCount} slot đã tồn tại.`,
      );

      void client.invalidateQueries({
        queryKey: KEY,
      });
    },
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

  function selectGenerationSchedule(id: string) {
    setGenerationScheduleId(id);
    previewMutation.reset();
    generateMutation.reset();

    const item = publishedSchedules.find(
      schedule => schedule.id === id,
    );

    if (!item) return;

    const fromDate =
      todayLocal() > item.validFromDate
        ? todayLocal()
        : item.validFromDate;

    const weekEnd = addCalendarDays(fromDate, 6);

    setGenerationFromDate(fromDate);

    setGenerationToDate(
      weekEnd <= item.validToDate
        ? weekEnd
        : item.validToDate,
    );
  }

  function generationRangeValid(): boolean {
    return Boolean(
      generationSchedule &&
      dateRangeValid(
        generationFromDate,
        generationToDate,
        31,
      ) &&
      generationFromDate >= generationSchedule.validFromDate &&
      generationToDate <= generationSchedule.validToDate,
    );
  }

  function runPreview() {
    if (!generationSchedule || !generationRangeValid()) {
      return;
    }

    previewMutation.mutate({
      scheduleId: generationSchedule.id,
      fromDate: generationFromDate,
      toDate: generationToDate,
    });
  }

  async function runGeneration() {
    if (!generationSchedule || !generationRangeValid()) {
      return;
    }

    const fingerprint = JSON.stringify({
      scheduleId: generationSchedule.id,
      expectedScheduleVersion: generationSchedule.version,
      fromDate: generationFromDate,
      toDate: generationToDate,
    });

    // [S2.9: IDEMPOTENCY]
    // Request mới -> UUID mới.
    // Retry cùng request -> giữ UUID cũ.
    if (
      generationKeyRef.current.fingerprint !== fingerprint
    ) {
      generationKeyRef.current = {
        fingerprint,
        key: crypto.randomUUID(),
      };
    }

    try {
      await generateMutation.mutateAsync({
        scheduleId: generationSchedule.id,
        expectedScheduleVersion: generationSchedule.version,
        fromDate: generationFromDate,
        toDate: generationToDate,
        key: generationKeyRef.current.key,
      });
    } catch {
      // Mutation lưu error để giao diện hiển thị.
      // Không tạo UUID mới khi người dùng thử lại.
    }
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

      {/* [S2.9: GENERATE SLOTS] */}
      <Panel title="Sinh slot từ lịch đã công bố">
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="Lịch bác sĩ">
            <SelectBox
              value={generationScheduleId}
              onChange={selectGenerationSchedule}
              options={[
                { value: '', label: 'Chọn lịch PUBLISHED' },
                ...publishedSchedules.map(item => ({
                  value: item.id,
                  label:
                    `${item.validFromDate} → ${item.validToDate}` +
                    ` | ${item.practitionerId.slice(-6)}` +
                    ` | v${item.version}`,
                })),
              ]}
            />
          </Field>

          <Field label="Từ ngày">
            <input
              type="date"
              className="field"
              value={generationFromDate}
              onChange={event => {
                setGenerationFromDate(event.target.value);
                previewMutation.reset();
                generateMutation.reset();
              }}
            />
          </Field>

          <Field label="Đến ngày">
            <input
              type="date"
              className="field"
              value={generationToDate}
              onChange={event => {
                setGenerationToDate(event.target.value);
                previewMutation.reset();
                generateMutation.reset();
              }}
            />
          </Field>
        </div>

        {generationSchedule && (
          <p className="mt-3 text-xs text-slate-500">
            Lịch nguồn: phiên bản {generationSchedule.version},
            timezone {generationSchedule.timeZone}.
            Mỗi lần tối đa 31 ngày và 500 slot ứng viên.
          </p>
        )}

        {schedulesQuery.isError && (
          <p className="mt-3 text-sm text-rose-600">
            Không tải được lịch: {schedulingError(schedulesQuery.error)}
          </p>
        )}

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-outline"
            disabled={
              !generationRangeValid() ||
              previewMutation.isPending
            }
            onClick={runPreview}
          >
            Xem trước slot
          </button>

          <button
            type="button"
            className="btn-primary"
            disabled={(!generationRangeValid() ||
              generateMutation.isPending) || !actionAccess.can("apt.slot.generate")}
            onClick={actionAccess.protect("apt.slot.generate", () => void runGeneration())} data-required-permission={String(("apt.slot.generate"))}
          >
            {generateMutation.isPending
              ? 'Đang sinh...'
              : 'Sinh slot'}
          </button>
        </div>

        {previewMutation.isError && (
          <p role="alert" className="mt-3 text-sm text-rose-600">
            {schedulingError(previewMutation.error)}
          </p>
        )}

        {previewMutation.data && (
          <div className="mt-4 rounded-lg bg-slate-50 p-4 text-sm">
            <p>
              Tổng slot ứng viên:{' '}
              <strong>
                {previewMutation.data.totalCandidateCount}
              </strong>
            </p>

            <p>
              Bỏ qua vì đã qua thời gian:{' '}
              {previewMutation.data.skippedPastCount}
            </p>

            <p>
              Slot dự kiến còn lại:{' '}
              {previewMutation.data.slots.length}
            </p>

            <p className="mt-2 text-xs text-slate-500">
              Xem trước chưa ghi dữ liệu vào MongoDB.
            </p>

            <div className="mt-3 max-h-52 space-y-2 overflow-y-auto">
              {previewMutation.data.slots.slice(0, 30).map(
                (slot, index) => (
                  <div key={index} className="border-b py-2">
                    {formatInZone(
                      slot.startAt,
                      previewMutation.data.timeZone,
                    )}
                    {' · '}
                    {slot.mode}
                    {' · '}
                    {slot.capacity} chỗ
                  </div>
                ),
              )}
            </div>
          </div>
        )}

        {generateMutation.isError && (
          <p role="alert" className="mt-3 text-sm text-rose-600">
            {schedulingError(generateMutation.error)}
          </p>
        )}

        {generateMutation.data && (
          <div className="mt-4 rounded-lg bg-emerald-50 p-4 text-sm text-emerald-800">
            <p>
              Đã tạo: {generateMutation.data.data.createdCount}
            </p>

            <p>
              Đã tồn tại: {generateMutation.data.data.existingCount}
            </p>

            <p>
              Yêu cầu được phát lại:{' '}
              {generateMutation.data.replayed ? 'Có' : 'Không'}
            </p>

            <p className="mt-2 text-xs">
              Generation ID:{' '}
              {generateMutation.data.data.generationId}
            </p>
          </div>
        )}
      </Panel>

      {/* [S2.9: SLOT FILTERS] */}
      <div className="mt-5">
        <Panel title="Tìm kiếm slot">
          <div className="grid gap-4 md:grid-cols-3">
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
                  ...schedules.map(item => ({
                    value: item.id,
                    label: `${item.id.slice(-8)} · ${item.status}`,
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

          <button
            type="button"
            className="btn-primary mt-4"
            onClick={applyFilters}
          >
            Áp dụng bộ lọc
          </button>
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