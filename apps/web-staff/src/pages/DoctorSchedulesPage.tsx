import { useActionAccess } from '../lib/action-access';
import { ScheduleEditorB } from '../components/ScheduleEditorB';
import { scheduleActionPermission } from '../lib/action-access-policy';
// [S2.9: NEW FILE]

import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  Badge, Empty, Field, InfoPair,
  Modal, PageHead, Panel, SelectBox,
} from '../components/UI';

import {
  addCalendarDays,
  changeScheduleStatus,
  createSchedule,
  dateRangeValid,
  getSchedule,
  listSchedules,
  loadAllActiveConsultationRooms,
  loadAllActiveSpecialties,
  loadAllPractitioners,
  minutesToTime,
  previewSchedule,
  schedulingError,
  todayLocal,
  updateSchedule,
  type CreateScheduleInput,
  type DoctorSchedule,
  type ScheduleConfiguration,
  type ScheduleStatus,
} from '../features/scheduling-api';

import type { Specialty } from '../features/specialties-api';
import { SchedulingHierarchyFields, useSchedulingHierarchy, hierarchyParams, type SchedulingHierarchy } from '../components/SchedulingHierarchyFields';

const KEY = ['s2', 'doctor-schedules'] as const;
type ScheduleAction = 'publish' | 'suspend' | 'expire';

export function DoctorSchedulesPage() {
  const actionAccess = useActionAccess();
  const client = useQueryClient();

  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [hierarchy, setHierarchy] = useState<SchedulingHierarchy>({ departmentId: '', specialtyId: '', practitionerId: '' });
  const hierarchyOptions = useSchedulingHierarchy();

  const [editor, setEditor] = useState<
    { type: 'create' } |
    { type: 'edit'; item: DoctorSchedule } |
    null
  >(null);

  const [editorError, setEditorError] =
    useState<string | null>(null);
  const [editorSaving, setEditorSaving] = useState(false);

  const [selectedId, setSelectedId] =
    useState<string | null>(null);

  const [actionTarget, setActionTarget] = useState<{
    item: DoctorSchedule;
    action: ScheduleAction;
  } | null>(null);

  const [actionReason, setActionReason] = useState('');
  const [actionError, setActionError] =
    useState<string | null>(null);

  const [previewRange, setPreviewRange] = useState({
    fromDate: todayLocal(),
    toDate: todayLocal(),
  });

  const [notice, setNotice] =
    useState<string | null>(null);

  const practitionersQuery = useQuery({
    queryKey: ['s2', 'practitioners'],
    queryFn: loadAllPractitioners,
  });

  const specialtiesQuery = useQuery({
    queryKey: ['s2', 'active-specialties-for-scheduling'],
    queryFn: loadAllActiveSpecialties,
  });

  const roomsQuery = useQuery({
    queryKey: ['s2', 'active-consultation-rooms'],
    queryFn: loadAllActiveConsultationRooms,
  });

  const practitioners = practitionersQuery.data ?? [];
  const specialties = specialtiesQuery.data ?? [];
  const rooms = roomsQuery.data ?? [];

  const schedulesQuery = useQuery({
    queryKey: [...KEY, page, statusFilter, hierarchy],
    queryFn: () => listSchedules({
      page,
      limit: 10,
      ...(statusFilter
        ? { status: statusFilter as ScheduleStatus }
        : {}),
      ...hierarchyParams(hierarchy),
    }),
  });

  const detailQuery = useQuery({
    queryKey: [...KEY, 'detail', selectedId],
    queryFn: () => getSchedule(selectedId!),
    enabled: selectedId !== null,
  });

  const previewMutation = useMutation({
    mutationFn: ({
      id, fromDate, toDate,
    }: {
      id: string;
      fromDate: string;
      toDate: string;
    }) => previewSchedule(id, fromDate, toDate),
  });

  function refresh() {
    void client.invalidateQueries({ queryKey: KEY });
  }

  function doctorName(id: string) {
    return practitioners.find(
      item => item.practitionerId === id,
    )?.fullName ?? 'Chưa tra được tên bác sĩ';
  }

  function specialtyName(id: string) {
    return hierarchyOptions.specialties.find(
      item => item.id === id,
    )?.name ?? specialties.find(item => item.id === id)?.name ?? 'Chưa tra được tên chuyên khoa';
  }

  function openDetail(item: DoctorSchedule) {
    setSelectedId(item.id);
    setActionError(null);
    previewMutation.reset();

    const fromDate = item.validFromDate;
    const weekEnd = addCalendarDays(fromDate, 6);

    setPreviewRange({
      fromDate,
      toDate:
        weekEnd <= item.validToDate
          ? weekEnd
          : item.validToDate,
    });
  }

  const createMutation = useMutation({
    mutationFn: createSchedule,
    onSuccess: () => {
      // UI-05: create completed; saveSchedule owns the final notice.
      refresh();
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id, input,
    }: {
      id: string;
      input: ScheduleConfiguration & {
        expectedVersion: number;
      };
    }) => updateSchedule(id, input),

    onSuccess: () => {
      // UI-05: update completed; saveSchedule owns the final notice.
      refresh();
    },
  });

  const actionMutation = useMutation({
    mutationFn: ({
      item, action, reason,
    }: {
      item: DoctorSchedule;
      action: ScheduleAction;
      reason: string;
    }) => changeScheduleStatus(
      item.id,
      action,
      {
        expectedVersion: item.version,
        reason,
      },
    ),

    onSuccess: () => {
      setActionTarget(null);
      setSelectedId(null);
      setNotice('Đã cập nhật trạng thái lịch.');
      refresh();
    },
  });

  async function saveSchedule(
    config: ScheduleConfiguration, practitionerId: string, specialtyId: string, publishReason?: string,
  ) {
    if (!editor || !actionAccess.canNow(editor.type === 'create' ? 'apt.schedule.create' : 'apt.schedule.update')) throw new Error('Không có quyền lưu lịch.');
    if (publishReason && !actionAccess.canNow('apt.schedule.publish')) throw new Error('Không có quyền công bố lịch.');
    setEditorError(null);
    setEditorSaving(true);
    try {
      const result = editor.type === 'create'
        ? await createMutation.mutateAsync({...config, practitionerId, specialtyId} satisfies CreateScheduleInput)
        : await updateMutation.mutateAsync({id:editor.item.id,input:{...config,expectedVersion:editor.item.version}});
      const saved = result.data;
      let message = `Đã lưu lịch ${saved.status} (${saved.id}).`;
      if (publishReason) {
        try {
          if (!actionAccess.canNow('apt.schedule.publish')) throw new Error('Quyền công bố không còn hiệu lực');
          const published = await changeScheduleStatus(saved.id,'publish',{expectedVersion:saved.version,reason:publishReason});
          message = `Đã lưu và công bố lịch ${published.data.id}. Chưa sinh slot.`;
        } catch (error) {
          message = `Đã lưu lịch ${saved.id}, nhưng chưa xác nhận công bố thành công: ${schedulingError(error)}. Hãy kiểm tra trạng thái lịch trước khi thử lại; không tạo lịch mới.`;
        }
      }
      setEditor(null);
      setNotice(message);
      refresh();
    } catch (error) {
      setEditorError(schedulingError(error));
      throw error;
    } finally { setEditorSaving(false); }
  }

  async function submitAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!actionTarget) return;

    const reason = actionReason.trim().replace(/\s+/g, ' ');

    if (!reason || reason.length > 500) {
      setActionError('Lý do phải có 1–500 ký tự.');
      return;
    }

    setActionError(null);

    try {
      await actionMutation.mutateAsync({
        item: actionTarget.item,
        action: actionTarget.action,
        reason,
      });
    } catch (error) {
      setActionError(schedulingError(error));
      refresh();
    }
  }

  function openAction(
    item: DoctorSchedule,
    action: ScheduleAction,
  ) {
    setActionTarget({ item, action });
    setActionReason('');
    setActionError(null);
    setSelectedId(null);
  }

  const detail = detailQuery.data;

  return (
    <div>
      <PageHead
        title="Lịch làm việc bác sĩ"
        desc="Quản lý lịch làm việc và thời gian khám theo cơ sở."
        actions={
          <div className="flex gap-2">
            <Link
              to="/scheduling/slots"
              className="btn-ghost"
            >
              Quản lý slot
            </Link>

            <button
              type="button"
              className="btn-primary"
              onClick={actionAccess.protect("apt.schedule.create", () => {
                setEditor({ type: 'create' });
                setEditorError(null);
              })} data-required-permission={String(("apt.schedule.create"))} disabled={!actionAccess.can("apt.schedule.create")}
            >
              + Tạo lịch
            </button>
          </div>
        }
      />

      {notice && (
        <p
          role="status"
          className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700"
        >
          {notice}
        </p>
      )}

      <Panel title="Bộ lọc lịch">
        <p className="muted mb-3">Chọn khoa, chuyên khoa hoặc bác sĩ để tìm lịch làm việc. Kiểm tra ngày và trạng thái trước khi chỉnh sửa.</p>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <SchedulingHierarchyFields value={hierarchy} onChange={value => { setHierarchy(value); setPage(1); }} options={hierarchyOptions} />
          <Field label="Trạng thái">
            <SelectBox
              value={statusFilter}
              onChange={value => {
                setStatusFilter(value);
                setPage(1);
              }}
              options={[
                { value: '', label: 'Tất cả' },
                { value: 'DRAFT', label: 'Nháp' },
                { value: 'PUBLISHED', label: 'Đã công bố' },
                { value: 'SUSPENDED', label: 'Tạm ngừng' },
                { value: 'EXPIRED', label: 'Hết hạn' },
              ]}
            />
          </Field>

        </div>
        {hierarchyOptions.error && <p role="alert" className="mt-2 text-sm text-rose-600">{hierarchyOptions.error}</p>}
        <button type="button" className="btn-ghost mt-3" onClick={() => { setHierarchy({ departmentId: '', specialtyId: '', practitionerId: '' }); setStatusFilter(''); setPage(1); }}>Đặt lại bộ lọc</button>
      </Panel>

      <div className="mt-5">
        <Panel title="Danh sách lịch làm việc">
          {schedulesQuery.isPending ? (
            <p>Đang tải lịch...</p>
          ) : schedulesQuery.isError ? (
            <p role="alert" className="text-rose-600">
              {schedulingError(schedulesQuery.error)}
            </p>
          ) : schedulesQuery.data.data.length === 0 ? (
            <Empty label="Chưa có lịch phù hợp" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-slate-500">
                    <th className="p-3">Bác sĩ</th>
                    <th className="p-3">Chuyên khoa</th>
                    <th className="p-3">Hiệu lực</th>
                    <th className="p-3">Trạng thái</th>
                    <th className="p-3">Thao tác</th>
                  </tr>
                </thead>

                <tbody>
                  {schedulesQuery.data.data.map(item => (
                    <tr key={item.id} className="border-b">
                      <td className="p-3">
                        {doctorName(item.practitionerId)}
                      </td>

                      <td className="p-3">
                        {specialtyName(item.specialtyId)}
                      </td>

                      <td className="p-3">
                        {item.validFromDate} → {item.validToDate}
                      </td>

                      <td className="p-3">
                        <Badge
                          tone={
                            item.status === 'PUBLISHED'
                              ? 'green'
                              : item.status === 'SUSPENDED'
                                ? 'orange'
                                : 'gray'
                          }
                        >
                          {item.status}
                        </Badge>
                      </td>

                      <td className="p-3">
                        <button
                          type="button"
                          className="btn-outline"
                          onClick={() => openDetail(item)}
                        >
                          Chi tiết
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {schedulesQuery.isSuccess && (
            <div className="mt-4 flex justify-between border-t pt-4">
              <span>Trang {page}</span>

              <div className="flex gap-2">
                <button
                  className="btn-outline"
                  disabled={page === 1}
                  onClick={() => setPage(p => p - 1)}
                >
                  Trước
                </button>

                <button
                  className="btn-outline"
                  disabled={!schedulesQuery.data.pagination.hasMore}
                  onClick={() => setPage(p => p + 1)}
                >
                  Sau
                </button>
              </div>
            </div>
          )}
        </Panel>
      </div>

      {/* [S2.9: CREATE / UPDATE] */}
      <Modal
        open={editor !== null}
        title={
          editor?.type === 'edit'
            ? 'Sửa lịch làm việc'
            : 'Tạo lịch làm việc'
        }
        onClose={() => { if (!editorSaving) setEditor(null); }}
        size="xl"
      >
        {editor && (
          <ScheduleEditorB
            key={
              editor.type === 'create'
                ? 'new'
                : editor.item.id
            }
            initial={
              editor.type === 'edit'
                ? editor.item
                : undefined
            }
            practitioners={practitioners}
            specialties={specialties}
            departments={hierarchyOptions.departments}
            rooms={rooms}
            catalogError={hierarchyOptions.error || (roomsQuery.isError ? schedulingError(roomsQuery.error) : null) || (specialtiesQuery.isError ? schedulingError(specialtiesQuery.error) : null) || (practitionersQuery.isError ? schedulingError(practitionersQuery.error) : null)}
            catalogLoading={hierarchyOptions.loading || roomsQuery.isPending || specialtiesQuery.isPending}
            pending={
              editorSaving || createMutation.isPending ||
              updateMutation.isPending
            }
            error={editorError}
            onSave={saveSchedule}
          />
        )}
      </Modal>

      {/* [S2.9: DETAIL / PREVIEW] */}
      <Modal
        open={selectedId !== null}
        title="Chi tiết lịch bác sĩ"
        size="xl"
        onClose={() => setSelectedId(null)}
      >
        {detailQuery.isPending ? (
          <p>Đang tải chi tiết...</p>
        ) : detailQuery.isError ? (
          <p role="alert" className="text-rose-600">
            {schedulingError(detailQuery.error)}
          </p>
        ) : detail ? (
          <div className="space-y-4">
            <InfoPair
              name="Bác sĩ"
              value={doctorName(detail.practitionerId)}
            />
            <InfoPair
              name="Chuyên khoa"
              value={specialtyName(detail.specialtyId)}
            />
            <InfoPair name="Trạng thái" value={detail.status} />
            <InfoPair name="Timezone" value={detail.timeZone} />
            <InfoPair name="Phiên bản" value={detail.version} />
            <InfoPair
              name="Slot"
              value={`${detail.slotDurationMinutes} phút / ${detail.capacityPerSlot} chỗ`}
            />

            <div className="flex flex-wrap gap-2">
              {(['DRAFT', 'SUSPENDED'] as const).includes(
                detail.status as 'DRAFT' | 'SUSPENDED',
              ) && (
                <>
                  <button
                    className="btn-outline"
                    onClick={actionAccess.protect("apt.schedule.update", () => {
                      setEditor({ type: 'edit', item: detail });
                      setSelectedId(null);
                      setEditorError(null);
                    })} data-required-permission={String(("apt.schedule.update"))} disabled={!actionAccess.can("apt.schedule.update")}
                  >
                    Sửa lịch
                  </button>

                  <button
                    className="btn-primary"
                    onClick={actionAccess.protect("apt.schedule.publish", () => openAction(detail, 'publish'))} data-required-permission={String(("apt.schedule.publish"))} disabled={!actionAccess.can("apt.schedule.publish")}
                  >
                    Công bố
                  </button>
                </>
              )}

              {detail.status === 'PUBLISHED' && (
                <button
                  className="btn-outline"
                  onClick={actionAccess.protect("apt.schedule.suspend", () => openAction(detail, 'suspend'))} data-required-permission={String(("apt.schedule.suspend"))} disabled={!actionAccess.can("apt.schedule.suspend")}
                >
                  Tạm ngừng
                </button>
              )}

              {detail.status !== 'EXPIRED' && (
                <button
                  className="btn-outline"
                  onClick={actionAccess.protect("apt.schedule.expire", () => openAction(detail, 'expire'))} data-required-permission={String(("apt.schedule.expire"))} disabled={!actionAccess.can("apt.schedule.expire")}
                >
                  Đánh dấu hết hạn
                </button>
              )}
            </div>

            <div className="border-t pt-4">
              <h3 className="mb-3 font-semibold">
                Xem trước khoảng làm việc
              </h3>

              <div className="grid gap-3 md:grid-cols-3">
                <input
                  type="date"
                  className="field"
                  value={previewRange.fromDate}
                  onChange={event =>
                    setPreviewRange(current => ({
                      ...current,
                      fromDate: event.target.value,
                    }))
                  }
                />

                <input
                  type="date"
                  className="field"
                  value={previewRange.toDate}
                  onChange={event =>
                    setPreviewRange(current => ({
                      ...current,
                      toDate: event.target.value,
                    }))
                  }
                />

                <button
                  type="button"
                  className="btn-primary"
                  disabled={
                    previewMutation.isPending ||
                    !dateRangeValid(
                      previewRange.fromDate,
                      previewRange.toDate,
                      31,
                    )
                  }
                  onClick={() =>
                    previewMutation.mutate({
                      id: detail.id,
                      ...previewRange,
                    })
                  }
                >
                  Xem trước
                </button>
              </div>

              {previewMutation.isError && (
                <p className="mt-3 text-sm text-rose-600">
                  {schedulingError(previewMutation.error)}
                </p>
              )}

              {previewMutation.data && (
                <div className="mt-4 space-y-2">
                  <p className="text-sm font-semibold">
                    {previewMutation.data.intervals.length}
                    {' '}khoảng làm việc (chưa phải slot đặt được)
                  </p>

                  <div className="max-h-64 overflow-y-auto">
                    {previewMutation.data.intervals.map(
                      (interval, index) => (
                        <div
                          key={index}
                          className="border-b py-2 text-sm"
                        >
                          {interval.date} ·{' '}
                          {minutesToTime(interval.startMinute)}
                          {' – '}
                          {minutesToTime(interval.endMinute)}
                          {' · '}
                          {interval.mode}
                        </div>
                      ),
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : null}
      </Modal>

      {/* [S2.9: ACTION MODAL] */}
      <Modal
        open={actionTarget !== null}
        title="Thay đổi trạng thái lịch"
        onClose={() => setActionTarget(null)}
      >
        {actionTarget && (
          <form
            className="space-y-4"
            onSubmit={actionAccess.protect(scheduleActionPermission(actionTarget?.action), submitAction)}
          >
            <p className="text-sm">
              Hành động: <strong>{actionTarget.action}</strong>
            </p>

            <Field label="Lý do" required>
              <textarea
                className="field"
                maxLength={500}
                value={actionReason}
                onChange={event =>
                  setActionReason(event.target.value)
                }
                required
              />
            </Field>

            {actionError && (
              <p role="alert" className="text-sm text-rose-600">
                {actionError}
              </p>
            )}

            <button
              className="btn-primary"
              type="submit"
              disabled={(actionMutation.isPending) || !actionAccess.can(scheduleActionPermission(actionTarget?.action))} data-required-permission={String((scheduleActionPermission(actionTarget?.action)) ?? '')}
            >
              Xác nhận
            </button>
          </form>
        )}
      </Modal>
    </div>
  );
}