import { useActionAccess } from '../lib/action-access';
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
  timeToMinutes,
  todayLocal,
  updateSchedule,
  type CreateScheduleInput,
  type DoctorSchedule,
  type Practitioner,
  type ScheduleConfiguration,
  type ScheduleMode,
  type ScheduleStatus,
} from '../features/scheduling-api';

import type { Room } from '../features/rooms-api';
import type { Specialty } from '../features/specialties-api';

const KEY = ['s2', 'doctor-schedules'] as const;
const DAYS = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ nhật'];

type WindowForm = {
  dayOfWeek: number;
  start: string;
  end: string;
  mode: ScheduleMode;
};

type ExceptionForm = {
  date: string;
  start: string;
  end: string;
  reason: string;
};

function ScheduleEditor({
  initial,
  practitioners,
  specialties,
  rooms,
  pending,
  error,
  onSave,
}: {
  initial?: DoctorSchedule;
  practitioners: Practitioner[];
  specialties: Specialty[];
  rooms: Room[];
  pending: boolean;
  error: string | null;
  onSave: (
    configuration: ScheduleConfiguration,
    practitionerId: string,
    specialtyId: string,
  ) => Promise<void>;
}) {
  const actionAccess = useActionAccess();
  const [practitionerId, setPractitionerId] =
    useState(initial?.practitionerId ?? '');

  const [specialtyId, setSpecialtyId] =
    useState(initial?.specialtyId ?? '');

  const [roomId, setRoomId] =
    useState(initial?.roomId ?? '');

  const [fromDate, setFromDate] =
    useState(initial?.validFromDate ?? todayLocal());

  const [toDate, setToDate] =
    useState(
      initial?.validToDate ??
      addCalendarDays(todayLocal(), 6),
    );

  const [duration, setDuration] =
    useState(String(initial?.slotDurationMinutes ?? 30));

  const [capacity, setCapacity] =
    useState(String(initial?.capacityPerSlot ?? 1));

  const [windows, setWindows] = useState<WindowForm[]>(
    initial
      ? initial.weeklyWindows.map(item => ({
          dayOfWeek: item.dayOfWeek,
          start: minutesToTime(item.startMinute),
          end: minutesToTime(item.endMinute),
          mode: item.mode,
        }))
      : [{
          dayOfWeek: 1,
          start: '08:00',
          end: '12:00',
          mode: 'IN_PERSON',
        }],
  );

  const [exceptions, setExceptions] =
    useState<ExceptionForm[]>(
      initial
        ? initial.exceptions.map(item => ({
            date: item.date,
            start: minutesToTime(item.startMinute),
            end: minutesToTime(item.endMinute),
            reason: item.reason,
          }))
        : [],
    );

  const [validationError, setValidationError] =
    useState<string | null>(null);

  const chosenDoctor = practitioners.find(
    item => item.practitionerId === practitionerId,
  );

  const availableSpecialties = specialties.filter(
    item =>
      !chosenDoctor ||
      chosenDoctor.specialtyIds.includes(item.id),
  );

  const chosenSpecialty = specialties.find(
    item => item.id === specialtyId,
  );

  const availableRooms = rooms.filter(
    item =>
      !chosenSpecialty ||
      item.departmentId === null ||
      item.departmentId === chosenSpecialty.departmentId,
  );

  function changeWindow(
    index: number,
    patch: Partial<WindowForm>,
  ) {
    setWindows(current =>
      current.map((item, i) =>
        i === index ? { ...item, ...patch } : item,
      ),
    );
  }

  function changeException(
    index: number,
    patch: Partial<ExceptionForm>,
  ) {
    setExceptions(current =>
      current.map((item, i) =>
        i === index ? { ...item, ...patch } : item,
      ),
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidationError(null);

    if (!practitionerId || !specialtyId) {
      setValidationError('Hãy chọn bác sĩ và chuyên khoa.');
      return;
    }

    if (!dateRangeValid(fromDate, toDate, 180)) {
      setValidationError(
        'Khoảng hiệu lực phải hợp lệ và không quá 180 ngày.',
      );
      return;
    }

    if (windows.length < 1 || windows.length > 50) {
      setValidationError('Cần từ 1 đến 50 khoảng làm việc.');
      return;
    }

    if (exceptions.length > 200) {
      setValidationError('Chỉ được có tối đa 200 ngoại lệ.');
      return;
    }

    const slotDurationMinutes = Number(duration);
    const capacityPerSlot = Number(capacity);

    if (
      !Number.isSafeInteger(slotDurationMinutes) ||
      slotDurationMinutes < 1 ||
      slotDurationMinutes > 1440 ||
      !Number.isSafeInteger(capacityPerSlot) ||
      capacityPerSlot < 1 ||
      capacityPerSlot > 20
    ) {
      setValidationError(
        'Thời lượng slot phải từ 1–1440 phút; sức chứa từ 1–20.',
      );
      return;
    }

    if (
      windows.some(item => item.mode === 'IN_PERSON') &&
      !roomId
    ) {
      setValidationError(
        'Lịch khám trực tiếp bắt buộc phải chọn phòng.',
      );
      return;
    }

    if (
      windows.every(item => item.mode === 'ONLINE') &&
      roomId
    ) {
      setValidationError(
        'Lịch chỉ khám trực tuyến không được gắn phòng.',
      );
      return;
    }

    try {
      const configuration: ScheduleConfiguration = {
        roomId: roomId || null,
        validFromDate: fromDate,
        validToDate: toDate,
        slotDurationMinutes,
        capacityPerSlot,

        weeklyWindows: windows.map(item => ({
          dayOfWeek: item.dayOfWeek,
          startMinute: timeToMinutes(item.start),
          endMinute: timeToMinutes(item.end),
          mode: item.mode,
        })),

        exceptions: exceptions.map(item => ({
          date: item.date,
          startMinute: timeToMinutes(item.start),
          endMinute: timeToMinutes(item.end),
          type: 'BLOCK' as const,
          reason: item.reason.trim(),
        })),
      };

      await onSave(
        configuration,
        practitionerId,
        specialtyId,
      );
    } catch (err) {
      setValidationError(schedulingError(err));
    }
  }

  return (
    <form onSubmit={actionAccess.protect(initial ? "apt.schedule.update" : "apt.schedule.create", submit)} className="space-y-5">
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Bác sĩ" required>
          <SelectBox
            value={practitionerId}
            onChange={value => {
              setPractitionerId(value);
              setSpecialtyId('');
              setRoomId('');
            }}
            options={[
              { value: '', label: 'Chọn bác sĩ' },
              ...practitioners.map(item => ({
                value: item.practitionerId,
                label: `${item.fullName} (${item.staffCode})`,
              })),
            ]}
            className={initial ? 'pointer-events-none opacity-60' : ''}
          />
        </Field>

        <Field label="Chuyên khoa" required>
          <SelectBox
            value={specialtyId}
            onChange={value => {
              setSpecialtyId(value);
              setRoomId('');
            }}
            options={[
              { value: '', label: 'Chọn chuyên khoa' },
              ...availableSpecialties.map(item => ({
                value: item.id,
                label: item.name,
              })),
            ]}
            className={initial ? 'pointer-events-none opacity-60' : ''}
          />
        </Field>

        <Field label="Ngày bắt đầu" required>
          <input
            type="date"
            className="field"
            value={fromDate}
            onChange={event => setFromDate(event.target.value)}
            required
          />
        </Field>

        <Field label="Ngày kết thúc" required>
          <input
            type="date"
            className="field"
            value={toDate}
            onChange={event => setToDate(event.target.value)}
            required
          />
        </Field>

        <Field label="Thời lượng mỗi slot (phút)" required>
          <input
            type="number"
            min={1}
            max={1440}
            className="field"
            value={duration}
            onChange={event => setDuration(event.target.value)}
            required
          />
        </Field>

        <Field label="Sức chứa mỗi slot" required>
          <input
            type="number"
            min={1}
            max={20}
            className="field"
            value={capacity}
            onChange={event => setCapacity(event.target.value)}
            required
          />
        </Field>
      </div>

      <Field
        label="Phòng khám trực tiếp"
        hint="Phải là phòng CONSULTATION đang ACTIVE, cùng khoa hoặc phòng dùng chung."
      >
        <SelectBox
          value={roomId}
          onChange={setRoomId}
          options={[
            { value: '', label: 'Không chọn phòng' },
            ...availableRooms.map(item => ({
              value: item.id,
              label: `${item.roomCode} - ${item.name}`,
            })),
          ]}
        />
      </Field>

      {/* [S2.9: WEEKLY WINDOWS] */}
      <div className="rounded-xl border p-4">
        <div className="mb-4 flex justify-between gap-3">
          <h3 className="font-semibold">Khoảng làm việc hằng tuần</h3>

          <button
            type="button"
            className="btn-outline"
            disabled={windows.length >= 50}
            onClick={() =>
              setWindows(items => [
                ...items,
                {
                  dayOfWeek: 1,
                  start: '13:00',
                  end: '17:00',
                  mode: 'IN_PERSON',
                },
              ])
            }
          >
            + Thêm khoảng
          </button>
        </div>

        <div className="space-y-4">
          {windows.map((item, index) => (
            <div
              key={index}
              className="grid gap-2 rounded-lg bg-slate-50 p-3 md:grid-cols-5"
            >
              <SelectBox
                value={String(item.dayOfWeek)}
                onChange={value =>
                  changeWindow(index, {
                    dayOfWeek: Number(value),
                  })
                }
                options={DAYS.map((label, i) => ({
                  value: String(i + 1),
                  label,
                }))}
              />

              <input
                aria-label="Giờ bắt đầu"
                type="time"
                className="field"
                value={item.start}
                onChange={event =>
                  changeWindow(index, {
                    start: event.target.value,
                  })
                }
              />

              <input
                aria-label="Giờ kết thúc"
                type="time"
                className="field"
                value={item.end}
                onChange={event =>
                  changeWindow(index, {
                    end: event.target.value,
                  })
                }
              />

              <SelectBox
                value={item.mode}
                onChange={value =>
                  changeWindow(index, {
                    mode: value as ScheduleMode,
                  })
                }
                options={[
                  { value: 'IN_PERSON', label: 'Trực tiếp' },
                  { value: 'ONLINE', label: 'Trực tuyến' },
                ]}
              />

              <button
                type="button"
                className="btn-outline"
                disabled={windows.length === 1}
                onClick={() =>
                  setWindows(items =>
                    items.filter((_, i) => i !== index),
                  )
                }
              >
                Xóa
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* [S2.9: EXCEPTIONS] */}
      <div className="rounded-xl border p-4">
        <div className="mb-4 flex justify-between gap-3">
          <h3 className="font-semibold">
            Ngoại lệ nghỉ / chặn khoảng giờ
          </h3>

          <button
            type="button"
            className="btn-outline"
            disabled={exceptions.length >= 200}
            onClick={() =>
              setExceptions(items => [
                ...items,
                {
                  date: fromDate,
                  start: '08:00',
                  end: '09:00',
                  reason: '',
                },
              ])
            }
          >
            + Thêm ngoại lệ
          </button>
        </div>

        <div className="space-y-3">
          {exceptions.map((item, index) => (
            <div
              key={index}
              className="grid gap-2 rounded-lg bg-slate-50 p-3 md:grid-cols-5"
            >
              <input
                aria-label="Ngày ngoại lệ"
                type="date"
                className="field"
                value={item.date}
                onChange={event =>
                  changeException(index, {
                    date: event.target.value,
                  })
                }
              />

              <input
                aria-label="Bắt đầu ngoại lệ"
                type="time"
                className="field"
                value={item.start}
                onChange={event =>
                  changeException(index, {
                    start: event.target.value,
                  })
                }
              />

              <input
                aria-label="Kết thúc ngoại lệ"
                type="time"
                className="field"
                value={item.end}
                onChange={event =>
                  changeException(index, {
                    end: event.target.value,
                  })
                }
              />

              <input
                aria-label="Lý do ngoại lệ"
                className="field"
                maxLength={500}
                placeholder="Lý do"
                value={item.reason}
                onChange={event =>
                  changeException(index, {
                    reason: event.target.value,
                  })
                }
              />

              <button
                type="button"
                className="btn-outline"
                onClick={() =>
                  setExceptions(items =>
                    items.filter((_, i) => i !== index),
                  )
                }
              >
                Xóa
              </button>
            </div>
          ))}
        </div>
      </div>

      {(validationError || error) && (
        <p role="alert" className="text-sm text-rose-600">
          {validationError || error}
        </p>
      )}

      <button
        type="submit"
        className="btn-primary"
        disabled={(pending) || !actionAccess.can(initial ? "apt.schedule.update" : "apt.schedule.create")} data-required-permission={String((initial ? "apt.schedule.update" : "apt.schedule.create"))}
      >
        {pending ? 'Đang lưu...' : 'Lưu lịch làm việc'}
      </button>
    </form>
  );
}

type ScheduleAction = 'publish' | 'suspend' | 'expire';

export function DoctorSchedulesPage() {
  const actionAccess = useActionAccess();
  const client = useQueryClient();

  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [doctorFilter, setDoctorFilter] = useState('');

  const [editor, setEditor] = useState<
    { type: 'create' } |
    { type: 'edit'; item: DoctorSchedule } |
    null
  >(null);

  const [editorError, setEditorError] =
    useState<string | null>(null);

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
    queryKey: [...KEY, page, statusFilter, doctorFilter],
    queryFn: () => listSchedules({
      page,
      limit: 10,
      ...(statusFilter
        ? { status: statusFilter as ScheduleStatus }
        : {}),
      ...(doctorFilter
        ? { practitionerId: doctorFilter }
        : {}),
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
    )?.fullName ?? id;
  }

  function specialtyName(id: string) {
    return specialties.find(
      item => item.id === id,
    )?.name ?? id;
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
      setEditor(null);
      setNotice('Đã tạo lịch DRAFT.');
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
      setEditor(null);
      setNotice('Đã cập nhật lịch.');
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
    config: ScheduleConfiguration,
    practitionerId: string,
    specialtyId: string,
  ) {
    if (!actionAccess.canNow(editor ? (editor.type === "create" ? "apt.schedule.create" : "apt.schedule.update") : null)) return;
    if (!editor) return;

    setEditorError(null);

    try {
      if (editor.type === 'create') {
        const input: CreateScheduleInput = {
          ...config,
          practitionerId,
          specialtyId,
        };

        await createMutation.mutateAsync(input);
      } else {
        await updateMutation.mutateAsync({
          id: editor.item.id,
          input: {
            ...config,
            expectedVersion: editor.item.version,
          },
        });
      }
    } catch (error) {
      setEditorError(schedulingError(error));
    }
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
        <div className="grid gap-3 md:grid-cols-2">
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

          <Field label="Bác sĩ">
            <SelectBox
              value={doctorFilter}
              onChange={value => {
                setDoctorFilter(value);
                setPage(1);
              }}
              options={[
                { value: '', label: 'Tất cả bác sĩ' },
                ...practitioners.map(item => ({
                  value: item.practitionerId,
                  label: item.fullName,
                })),
              ]}
            />
          </Field>
        </div>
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
        onClose={() => setEditor(null)}
        size="xl"
      >
        {editor && (
          <ScheduleEditor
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
            rooms={rooms}
            pending={
              createMutation.isPending ||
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