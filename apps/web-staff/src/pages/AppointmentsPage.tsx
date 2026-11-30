import { useActionAccess } from '../lib/action-access';
import { appointmentActionPermission } from '../lib/action-access-policy';
// [STEP-10: MODIFIED]
// src/pages/AppointmentsPage.tsx
// [STEP-10-FIX: ADDED]
import {
  loadAllPractitioners,
  type Practitioner,
} from '../features/scheduling-api';
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';

import {
  ArrowRightLeft,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Eye,
  Plus,
  RefreshCw,
  XCircle,
} from 'lucide-react';

import {
  PageHead,
  Panel,
  Badge,
  Field,
  Modal,
  Metric,
  Empty,
  InfoPair,
} from '../components/UI';

import { useStore } from '../mock/Store';

import {
  type Appointment,
  type AppointmentStatus,
  type AppointmentSlot,
  type BookingService,
  type PatientEligibility,
  appointmentError,
  appointmentStatusLabels,
  appointmentTime,
  todayLocal,
  addLocalDays,
  validAppointmentRange,
  serviceMatchesSlot,
  listAppointments,
  getAppointment,
  checkBookingEligibility,
  createAppointment,
  cancelAppointment,
  rescheduleAppointment,
  listBookableSlots,
  listActiveBookingServices,
} from '../features/appointments-api';


// ============================================================
// [STEP-10: ADDED] Helpers
// ============================================================

const mongoIdPattern = /^[a-f0-9]{24}$/i;

const statusOptions: AppointmentStatus[] = [
  'REQUESTED',
  'CONFIRMED',
  'CHECKED_IN',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
  'RESCHEDULED',
];

function canModifyAppointment(item: Appointment): boolean {
  return (
    item.status === 'CONFIRMED' &&
    item.checkedInAt === null &&
    new Date(item.startAt).getTime() > Date.now()
  );
}

function statusTone(
  status: AppointmentStatus
): 'green' | 'orange' | 'red' | 'blue' | 'purple' | 'gray' {
  switch (status) {
    case 'CONFIRMED':
      return 'green';
    case 'REQUESTED':
      return 'orange';
    case 'CANCELLED':
      return 'red';
    case 'CHECKED_IN':
      return 'blue';
    case 'RESCHEDULED':
      return 'purple';
    default:
      return 'gray';
  }
}


// ============================================================
// [STEP-10: ADDED] Popup tạo lịch hẹn
// ============================================================

function CreateAppointmentModal({
  onClose,
  onSaved,
  doctors,
  doctorsLoading,
}: {
  onClose: () => void;
  onSaved: (message: string) => void;
  doctors: Practitioner[];
  doctorsLoading: boolean;
}) {
  const actionAccess = useActionAccess();
  const [patientId, setPatientId] = useState('');
  const [patient, setPatient] = useState<PatientEligibility | null>(
    null
  );
  const [practitionerId, setPractitionerId] = useState('');
  const [date, setDate] = useState(todayLocal());
  const [slots, setSlots] = useState<AppointmentSlot[]>([]);
  const [services, setServices] = useState<BookingService[]>([]);

  const [slotId, setSlotId] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [reason, setReason] = useState('');

  const [loadingSlots, setLoadingSlots] = useState(false);
  const [checkingPatient, setCheckingPatient] = useState(false);
  const [saving, setSaving] = useState(false);

  const [error, setError] = useState('');

  // [STEP-10: ADDED]
  // Lưu key để retry cùng payload không tạo lịch trùng.
  const bookingKey = useRef<{
    signature: string;
    key: string;
  } | null>(null);


  // Lấy danh mục dịch vụ thật.
  useEffect(() => {
    let active = true;

    listActiveBookingServices()
      .then((data) => {
        if (active) setServices(data);
      })
      .catch((err: unknown) => {
        if (active) setError(appointmentError(err));
      });

    return () => {
      active = false;
    };
  }, []);


  // Lấy slot còn chỗ khi thay đổi ngày.
  // =====================================================
  // [STEP-10-FIX: MODIFIED]
  // Lấy slot theo bác sĩ và ngày khám
  // =====================================================

  useEffect(() => {
    let active = true;

    setSlotId('');
    setServiceId('');
    setSlots([]);
    setError('');

    // Chưa chọn bác sĩ thì không gọi API slot
    if (!practitionerId) {
      setLoadingSlots(false);
      return;
    }

    setLoadingSlots(true);

    listBookableSlots(date, practitionerId)
      .then((data) => {
        if (!active) return;

        setSlots(data);
      })
      .catch((error: unknown) => {
        if (!active) return;

        setError(appointmentError(error));
      })
      .finally(() => {
        if (active) {
          setLoadingSlots(false);
        }
      });

    return () => {
      active = false;
    };
  }, [date, practitionerId]);


  const selectedSlot =
    slots.find((item) => item.id === slotId) ?? null;

  const compatibleServices = selectedSlot
    ? services.filter((service) =>
      serviceMatchesSlot(service, selectedSlot)
    )
    : [];


  // [STEP-10: ADDED] Xác minh hồ sơ bệnh nhân.
  async function verifyPatient() {
    setError('');
    setPatient(null);

    const normalizedId = patientId.trim().toLowerCase();

    if (!mongoIdPattern.test(normalizedId)) {
      setError('Patient ID phải là MongoDB ObjectId gồm 24 ký tự hex.');
      return;
    }

    setCheckingPatient(true);

    try {
      const result = await checkBookingEligibility(normalizedId);

      setPatient(result);
    } catch (err: unknown) {
      setError(appointmentError(err));
    } finally {
      setCheckingPatient(false);
    }
  }


  // [STEP-10: ADDED] Gửi request tạo lịch.
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');

    if (!patient || patient.patientId !== patientId.trim().toLowerCase()) {
      setError('Vui lòng kiểm tra bệnh nhân trước khi đặt lịch.');
      return;
    }

    if (
      !practitionerId ||
      !selectedSlot ||
      selectedSlot.practitionerId !== practitionerId ||
      !serviceId
    ) {
      setError(
        'Vui lòng chọn bác sĩ, slot và dịch vụ khám hợp lệ.'
      );
      return;
    }

    if (reason.length > 2000) {
      setError('Lý do khám không được vượt quá 2.000 ký tự.');
      return;
    }

    const input = {
      patientId: patient.patientId,
      slotId: selectedSlot.id,
      serviceId,
      reason: reason.trim() || null,
    };

    const signature = JSON.stringify(input);

    if (
      !bookingKey.current ||
      bookingKey.current.signature !== signature
    ) {
      bookingKey.current = {
        signature,
        key: crypto.randomUUID(),
      };
    }

    setSaving(true);

    try {
      const result = await createAppointment(
        input,
        bookingKey.current.key
      );

      bookingKey.current = null;

      onSaved(
        `Đặt lịch thành công: ${result.appointmentCode}`
      );
    } catch (err: unknown) {
      setError(appointmentError(err));
    } finally {
      setSaving(false);
    }
  }


  return (
    <Modal
      open
      onClose={() => {
        if (!saving) onClose();
      }}
      title="Đặt lịch khám cho bệnh nhân"
      size="lg"
    >
      <form onSubmit={actionAccess.protect("apt.appointment.create", handleSubmit)} className="space-y-5">

        {/* BỆNH NHÂN */}

        <div className="border rounded-xl p-4 space-y-3">

          <h3 className="font-bold text-sm">
            1. Thông tin bệnh nhân
          </h3>

          <Field
            label="Patient ID"
            required
            hint="Nhập ID hồ sơ bệnh nhân đã tồn tại trong IAM."
          >
            <div className="flex gap-2">
              <input
                className="field flex-1"
                value={patientId}
                onChange={(event) => {
                  setPatientId(event.target.value);
                  setPatient(null);
                }}
                placeholder="MongoDB ObjectId của bệnh nhân"
                required
              />

              <button
                type="button"
                className="btn-soft"
                disabled={checkingPatient}
                onClick={verifyPatient}
              >
                {checkingPatient ? 'Đang kiểm tra...' : 'Kiểm tra'}
              </button>
            </div>
          </Field>

          {patient && (
            <div className="rounded-lg bg-emerald-50 p-3 text-sm">
              <div className="flex items-center gap-2 text-emerald-700 font-semibold">
                <CheckCircle2 size={16} />
                Hồ sơ đủ điều kiện đặt lịch
              </div>

              <div className="mt-2">
                Bệnh nhân: <strong>{patient.fullName}</strong>
              </div>

              <div className="text-xs mt-1">
                Mã bệnh nhân: {patient.patientCode}
              </div>
            </div>
          )}

        </div>


        {/* SLOT */}

        <div className="border rounded-xl p-4 space-y-3">

          <h3 className="font-bold text-sm">
            2. Chọn thời gian khám
          </h3>
          <Field label="Bác sĩ" required>
            <select
              className="field"
              value={practitionerId}
              disabled={doctorsLoading || saving}
              onChange={(event) => {
                setPractitionerId(event.target.value);
              }}
              required
            >
              <option value="">
                {doctorsLoading
                  ? 'Đang tải danh sách bác sĩ...'
                  : 'Chọn bác sĩ'}
              </option>

              {doctors.map((doctor) => (
                <option
                  key={doctor.practitionerId}
                  value={doctor.practitionerId}
                >
                  {doctor.fullName} - {doctor.staffCode}
                </option>
              ))}
            </select>
          </Field>

          {!doctorsLoading && doctors.length === 0 && (
            <p className="text-sm text-amber-700">
              Không tìm thấy bác sĩ đang hoạt động trong cơ sở.
            </p>
          )}
          <Field label="Ngày khám" required>
            <input
              type="date"
              className="field"
              min={todayLocal()}
              value={date}
              onChange={(event) => setDate(event.target.value)}
              required
            />
          </Field>

          <Field label="Slot còn chỗ" required>
            <select
              className="field"
              value={slotId}
              disabled={!practitionerId || loadingSlots || saving}
              onChange={(event) => {
                setSlotId(event.target.value);
                setServiceId('');
              }}
              required
            >
              <option value="">
                {loadingSlots
                  ? 'Đang tải slot...'
                  : 'Chọn khung giờ khám'}
              </option>

              {slots.map((slot) => (
                <option key={slot.id} value={slot.id}>
                  {appointmentTime(slot.startAt)}
                  {' · '}
                  {slot.mode === 'ONLINE' ? 'Trực tuyến' : 'Tại cơ sở'}
                  {' · '}
                  Còn {slot.remainingCapacity} chỗ
                </option>
              ))}
            </select>
          </Field>

          {!loadingSlots && slots.length === 0 && (
            <p className="text-xs text-amber-700">
              Không có slot còn chỗ trong ngày này.
              Bạn cần tạo và phát hành lịch làm việc,
              sau đó sinh slot tại menu Lịch.
            </p>
          )}

        </div>


        {/* DỊCH VỤ */}

        <div className="border rounded-xl p-4 space-y-3">

          <h3 className="font-bold text-sm">
            3. Dịch vụ khám
          </h3>

          <Field label="Dịch vụ" required>
            <select
              className="field"
              value={serviceId}
              onChange={(event) => setServiceId(event.target.value)}
              disabled={!selectedSlot}
              required
            >
              <option value="">Chọn dịch vụ khám</option>

              {compatibleServices.map((service) => (
                <option key={service.id} value={service.id}>
                  {service.serviceCode}
                  {' · '}
                  {service.name}
                  {' · '}
                  ({service.durationMinutes} phút)
                </option>
              ))}
            </select>
          </Field>

          {selectedSlot && compatibleServices.length === 0 && (
            <p className="text-xs text-amber-700">
              Chưa có dịch vụ ACTIVE phù hợp với chuyên khoa,
              hình thức khám và thời lượng của slot này.
            </p>
          )}

          <Field label="Lý do khám">
            <textarea
              className="field min-h-[90px]"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={2000}
              placeholder="Nhập lý do đến khám (không bắt buộc)"
            />
          </Field>

        </div>


        {error && (
          <div
            role="alert"
            className="rounded-lg bg-rose-50 text-rose-700 p-3 text-sm"
          >
            {error}
          </div>
        )}


        {/* ACTIONS */}

        <div className="flex justify-end gap-2 pt-2">

          <button
            type="button"
            className="btn-ghost"
            disabled={saving}
            onClick={onClose}
          >
            Đóng
          </button>

          <button
            type="submit"
            className="btn-primary"
            disabled={(saving ||
              !patient ||
              !practitionerId ||
              !selectedSlot ||
              !serviceId) || !actionAccess.can("apt.appointment.create")} data-required-permission={String(("apt.appointment.create"))}
          >
            {saving ? 'Đang đặt lịch...' : 'Xác nhận đặt lịch'}
          </button>

        </div>

      </form>
    </Modal>
  );
}


// ============================================================
// [STEP-10: ADDED] Popup hủy / đổi lịch
// ============================================================

function AppointmentActionModal({
  appointment,
  action,
  onClose,
  onSaved,
}: {
  appointment: Appointment;
  action: 'cancel' | 'reschedule';
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const actionAccess = useActionAccess();
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(todayLocal());
  const [slots, setSlots] = useState<AppointmentSlot[]>([]);
  const [newSlotId, setNewSlotId] = useState('');

  const [loadingSlots, setLoadingSlots] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const rescheduleKey = useRef<{
    signature: string;
    key: string;
  } | null>(null);


  // Lấy các slot có thể dùng để đổi lịch.
  useEffect(() => {
    if (action !== 'reschedule') return;

    let active = true;

    setLoadingSlots(true);
    setSlots([]);
    setNewSlotId('');

    listBookableSlots(date)
      .then((data) => {
        if (active) setSlots(data);
      })
      .catch((err: unknown) => {
        if (active) setError(appointmentError(err));
      })
      .finally(() => {
        if (active) setLoadingSlots(false);
      });

    return () => {
      active = false;
    };
  }, [action, date]);


  // Chỉ hiển thị các slot có cùng chuyên khoa,
  // hình thức khám và đủ thời lượng dịch vụ.
  const eligibleSlots = slots.filter((slot) => {
    const duration =
      (new Date(slot.endAt).getTime() -
        new Date(slot.startAt).getTime()) /
      60000;

    return (
      slot.id !== appointment.slotId &&
      slot.specialtyId === appointment.specialtyId &&
      slot.mode === appointment.mode &&
      duration >= appointment.serviceSnapshot.durationMinutes &&
      slot.remainingCapacity > 0
    );
  });


  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');

    const normalizedReason = reason.trim();

    if (!normalizedReason || normalizedReason.length > 1000) {
      setError('Lý do phải có từ 1 đến 1.000 ký tự.');
      return;
    }

    if (!canModifyAppointment(appointment)) {
      setError(
        'Chỉ thao tác với lịch CONFIRMED, chưa check-in và chưa đến giờ khám.'
      );
      return;
    }

    setSaving(true);

    try {
      if (action === 'cancel') {
        await cancelAppointment(
          appointment.id,
          appointment.version,
          normalizedReason
        );

        onSaved('Đã hủy lịch hẹn thành công.');
      } else {
        if (!eligibleSlots.some((slot) => slot.id === newSlotId)) {
          throw new Error('Vui lòng chọn slot mới hợp lệ.');
        }

        const input = {
          expectedVersion: appointment.version,
          newSlotId,
          reason: normalizedReason,
        };

        const signature = JSON.stringify({
          appointmentId: appointment.id,
          ...input,
        });

        if (
          !rescheduleKey.current ||
          rescheduleKey.current.signature !== signature
        ) {
          rescheduleKey.current = {
            signature,
            key: crypto.randomUUID(),
          };
        }

        const result = await rescheduleAppointment(
          appointment.id,
          input,
          rescheduleKey.current.key
        );

        rescheduleKey.current = null;

        onSaved(
          `Đổi lịch thành công. Mã lịch mới: ${result.newAppointmentCode}`
        );
      }
    } catch (err: unknown) {
      setError(appointmentError(err));
    } finally {
      setSaving(false);
    }
  }


  return (
    <Modal
      open
      onClose={() => {
        if (!saving) onClose();
      }}
      title={
        action === 'cancel'
          ? 'Hủy lịch hẹn'
          : 'Đổi lịch hẹn'
      }
      size="lg"
    >
      <form onSubmit={actionAccess.protect(appointmentActionPermission(action), handleSubmit)} className="space-y-4">

        <div className="rounded-lg bg-slate-50 p-4 text-sm space-y-2">
          <InfoPair
            name="Mã lịch"
            value={appointment.appointmentCode}
          />

          <InfoPair
            name="Bệnh nhân"
            value={appointment.patientSnapshot.fullName}
          />

          <InfoPair
            name="Thời gian hiện tại"
            value={appointmentTime(
              appointment.startAt,
              appointment.timeZone
            )}
          />

          <InfoPair
            name="Dịch vụ"
            value={appointment.serviceSnapshot.name}
          />
        </div>


        {action === 'reschedule' && (
          <>
            <Field label="Ngày khám mới" required>
              <input
                type="date"
                min={todayLocal()}
                className="field"
                value={date}
                onChange={(event) => setDate(event.target.value)}
                required
              />
            </Field>

            <Field label="Chọn slot mới" required>
              <select
                className="field"
                value={newSlotId}
                onChange={(event) => setNewSlotId(event.target.value)}
                required
              >
                <option value="">
                  {loadingSlots
                    ? 'Đang tải slot...'
                    : 'Chọn slot mới'}
                </option>

                {eligibleSlots.map((slot) => (
                  <option key={slot.id} value={slot.id}>
                    {appointmentTime(slot.startAt, appointment.timeZone)}
                    {' · '}
                    Còn {slot.remainingCapacity} chỗ
                  </option>
                ))}
              </select>
            </Field>

            {!loadingSlots && eligibleSlots.length === 0 && (
              <p className="text-xs text-amber-700">
                Không tìm thấy slot phù hợp để đổi lịch
                trong ngày đã chọn.
              </p>
            )}
          </>
        )}


        <Field label="Lý do" required>
          <textarea
            className="field min-h-[100px]"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={1000}
            placeholder={
              action === 'cancel'
                ? 'Nhập lý do hủy lịch'
                : 'Nhập lý do thay đổi lịch'
            }
            required
          />
        </Field>


        {error && (
          <div
            role="alert"
            className="rounded-lg bg-rose-50 text-rose-700 p-3 text-sm"
          >
            {error}
          </div>
        )}


        <div className="flex justify-end gap-2">

          <button
            type="button"
            className="btn-ghost"
            disabled={saving}
            onClick={onClose}
          >
            Đóng
          </button>

          <button
            type="submit"
            disabled={(saving ||
              (action === 'reschedule' && !newSlotId)) || !actionAccess.can(appointmentActionPermission(action))}
            className={
              action === 'cancel'
                ? 'btn-danger'
                : 'btn-primary'
            } data-required-permission={String((appointmentActionPermission(action)) ?? '')}
          >
            {saving
              ? 'Đang xử lý...'
              : action === 'cancel'
                ? 'Xác nhận hủy lịch'
                : 'Xác nhận đổi lịch'}
          </button>

        </div>

      </form>
    </Modal>
  );
}


// ============================================================
// [STEP-10: MODIFIED] Trang quản lý lịch hẹn
// ============================================================

export function AppointmentsPage() {
  const actionAccess = useActionAccess();
  const { notify } = useStore();
  const [doctors, setDoctors] = useState<Practitioner[]>([]);
  const [doctorsLoading, setDoctorsLoading] = useState(true);
  const [doctorsError, setDoctorsError] = useState('');
  const [fromDate, setFromDate] = useState(todayLocal());
  const [toDate, setToDate] = useState(
    addLocalDays(todayLocal(), 6)
  );

  const [status, setStatus] = useState<
    AppointmentStatus | 'ALL'
  >('ALL');

  const [codeInput, setCodeInput] = useState('');
  const [appointmentCode, setAppointmentCode] = useState('');

  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const [appointments, setAppointments] = useState<Appointment[]>(
    []
  );

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [createOpen, setCreateOpen] = useState(false);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');

  const [selected, setSelected] = useState<Appointment | null>(
    null
  );

  const [action, setAction] = useState<
    'cancel' | 'reschedule' | null
  >(null);


  // ==========================================================
  // [STEP-10: ADDED] Tải danh sách lịch hẹn từ backend
  // ==========================================================
  // [STEP-10-FIX: ADDED]

  useEffect(() => {
    let active = true;

    setDoctorsLoading(true);
    setDoctorsError('');

    loadAllPractitioners()
      .then((result) => {
        if (!active) return;

        setDoctors(result);
      })
      .catch((error: unknown) => {
        if (!active) return;

        setDoctorsError(appointmentError(error));
        setDoctors([]);
      })
      .finally(() => {
        if (active) {
          setDoctorsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);
  // [STEP-10-FIX: ADDED]

  const doctorNames = new Map<string, string>(
    doctors.map((doctor) => [
      doctor.practitionerId,
      doctor.fullName,
    ])
  );

  function getDoctorName(practitionerId: string): string {
    return doctorNames.get(practitionerId) ?? practitionerId;
  }
  useEffect(() => {
    if (!validAppointmentRange(fromDate, toDate)) {
      setError('Khoảng thời gian phải từ 1 đến 31 ngày.');
      setAppointments([]);
      setHasMore(false);
      return;
    }

    let active = true;

    setLoading(true);
    setError('');

    listAppointments({
      fromDate,
      toDate,
      page,
      limit: 50,
      ...(status !== 'ALL' ? { status } : {}),
      ...(appointmentCode
        ? { appointmentCode }
        : {}),
    })
      .then((result) => {
        if (!active) return;

        setAppointments(result.data);
        setHasMore(result.pagination.hasMore);
      })
      .catch((err: unknown) => {
        if (!active) return;

        setError(appointmentError(err));
        setAppointments([]);
        setHasMore(false);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [
    fromDate,
    toDate,
    page,
    status,
    appointmentCode,
    reloadKey,
  ]);


  function refresh() {
    setReloadKey((value) => value + 1);
  }


  function handleSaved(message: string) {
    setCreateOpen(false);
    setAction(null);
    setSelected(null);
    setDetailOpen(false);

    refresh();
    notify(message);
  }


  // ==========================================================
  // [STEP-10: ADDED] Xem chi tiết từ backend
  // ==========================================================

  async function openDetail(id: string) {
    setDetailOpen(true);
    setDetailLoading(true);
    setDetailError('');
    setSelected(null);

    try {
      const result = await getAppointment(id);
      setSelected(result);
    } catch (err: unknown) {
      setDetailError(appointmentError(err));
    } finally {
      setDetailLoading(false);
    }
  }


  function openAction(
    item: Appointment,
    nextAction: 'cancel' | 'reschedule'
  ) {
    setSelected(item);
    setDetailOpen(false);
    setAction(nextAction);
  }


  const confirmedCount = appointments.filter(
    (item) => item.status === 'CONFIRMED'
  ).length;

  const cancelledCount = appointments.filter(
    (item) => item.status === 'CANCELLED'
  ).length;

  const checkedInCount = appointments.filter(
    (item) => item.status === 'CHECKED_IN'
  ).length;


  return (
    <>

      <PageHead
        title="Quản lý lịch hẹn"
        desc="Tra cứu, đặt lịch, hủy lịch và đổi lịch khám bằng dữ liệu thực tế từ Access Service."
        actions={
          <>
            <button
              type="button"
              className="btn-soft"
              onClick={refresh}
              disabled={loading}
            >
              <RefreshCw size={16} />
              Tải lại
            </button>

            <button
              type="button"
              className="btn-primary"
              onClick={actionAccess.protect("apt.appointment.create", () => setCreateOpen(true))} data-required-permission={String(("apt.appointment.create"))} disabled={!actionAccess.can("apt.appointment.create")}
            >
              <Plus size={16} />
              Đặt lịch mới
            </button>
          </>
        }
      />
      {doctorsError && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-700"
        >
          Không thể tải danh sách bác sĩ: {doctorsError}
        </div>
      )}

      {/* ====================================================
          [STEP-10: ADDED] Thống kê trong trang hiện tại
      ==================================================== */}

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 mb-4">

        <Metric
          title="Lịch hẹn"
          value={appointments.length}
          note="Trong trang dữ liệu hiện tại"
          icon={<CalendarDays />}
        />

        <Metric
          title="Đã xác nhận"
          value={confirmedCount}
          note="Đang chờ đến khám"
          icon={<CheckCircle2 />}
          tone="green"
        />

        <Metric
          title="Đã tiếp nhận"
          value={checkedInCount}
          note="Đã check-in"
          icon={<Clock3 />}
          tone="orange"
        />

        <Metric
          title="Đã hủy"
          value={cancelledCount}
          note="Không còn hiệu lực"
          icon={<XCircle />}
          tone="purple"
        />

      </div>


      {/* ====================================================
          [STEP-10: ADDED] Bộ lọc
      ==================================================== */}

      <Panel className="mb-4">

        <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">

          <Field label="Từ ngày">
            <input
              type="date"
              className="field"
              value={fromDate}
              onChange={(event) => {
                setFromDate(event.target.value);
                setPage(1);
              }}
            />
          </Field>

          <Field label="Đến ngày">
            <input
              type="date"
              className="field"
              value={toDate}
              onChange={(event) => {
                setToDate(event.target.value);
                setPage(1);
              }}
            />
          </Field>

          <Field label="Trạng thái">
            <select
              className="field"
              value={status}
              onChange={(event) => {
                setStatus(
                  event.target.value as AppointmentStatus | 'ALL'
                );
                setPage(1);
              }}
            >
              <option value="ALL">Tất cả trạng thái</option>

              {statusOptions.map((value) => (
                <option key={value} value={value}>
                  {appointmentStatusLabels[value]}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Mã lịch hẹn">
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();

                setAppointmentCode(
                  codeInput.trim().toUpperCase()
                );

                setPage(1);
              }}
            >
              <input
                className="field min-w-0 flex-1"
                value={codeInput}
                onChange={(event) =>
                  setCodeInput(event.target.value)
                }
                maxLength={100}
                placeholder="APT-..."
              />

              <button type="submit" className="btn-soft">
                Tìm
              </button>
            </form>
          </Field>

        </div>

      </Panel>


      {/* ERROR */}

      {error && (
        <div
          role="alert"
          className="mb-4 rounded-lg bg-rose-50 border border-rose-100 text-rose-700 p-4 text-sm"
        >
          {error}
        </div>
      )}


      {/* ====================================================
          [STEP-10: MODIFIED] Bảng lịch hẹn từ backend
      ==================================================== */}

      <Panel
        title="Danh sách lịch hẹn"
        icon={<CalendarDays size={18} />}
        noPad
      >

        <div className="table-shell">

          <table className="data-table">

            <thead>
              <tr>
                <th>Mã lịch</th>
                <th>Bệnh nhân</th>
                <th>Dịch vụ</th>
                <th>Bác sĩ</th>
                <th>Thời gian khám</th>
                <th>Trạng thái</th>
                <th>Nguồn</th>

                <th>Thao tác</th>
              </tr>
            </thead>

            <tbody>

              {appointments.map((item) => (
                <tr key={item.id}>

                  <td className="font-bold text-primary-600">
                    {item.appointmentCode}
                  </td>

                  <td>
                    <div className="font-semibold">
                      {item.patientSnapshot.fullName}
                    </div>

                    <div className="text-[11px] text-slate-400">
                      {item.patientSnapshot.patientCode}
                    </div>
                  </td>

                  <td>
                    <div className="font-semibold">
                      {item.serviceSnapshot.name}
                    </div>

                    <div className="text-[11px] text-slate-400">
                      {item.serviceSnapshot.serviceCode}
                    </div>
                  </td>
                  <td>
                    <div className="font-semibold">
                      {getDoctorName(item.practitionerId)}
                    </div>
                  </td>
                  <td>
                    {appointmentTime(
                      item.startAt,
                      item.timeZone
                    )}
                  </td>

                  <td>
                    <Badge tone={statusTone(item.status)}>
                      {appointmentStatusLabels[item.status]}
                    </Badge>
                  </td>

                  <td>
                    {item.source === 'PATIENT_PORTAL'
                      ? 'Bệnh nhân đặt'
                      : 'Nhân viên đặt'}
                  </td>

                  <td>
                    <button
                      type="button"
                      className="btn-soft !p-2"
                      title="Xem chi tiết lịch hẹn"
                      onClick={() => openDetail(item.id)}
                    >
                      <Eye size={16} />
                    </button>
                  </td>

                </tr>
              ))}

            </tbody>

          </table>


          {!loading && appointments.length === 0 && (
            <Empty label="Không tìm thấy lịch hẹn phù hợp" />
          )}

          {loading && (
            <div className="p-5 text-center text-sm text-slate-500">
              Đang tải lịch hẹn...
            </div>
          )}

        </div>


        {/* PAGINATION */}

        <div className="flex items-center justify-between border-t px-5 py-4">

          <span className="text-xs text-slate-500">
            Trang {page} · Tối đa 50 lịch/trang
          </span>

          <div className="flex gap-2">

            <button
              type="button"
              className="btn-ghost"
              disabled={page <= 1 || loading}
              onClick={() =>
                setPage((value) => Math.max(1, value - 1))
              }
            >
              Trước
            </button>

            <button
              type="button"
              className="btn-soft"
              disabled={!hasMore || loading}
              onClick={() =>
                setPage((value) => value + 1)
              }
            >
              Sau
            </button>

          </div>

        </div>

      </Panel>


      {/* ====================================================
          [STEP-10: ADDED] Popup chi tiết
      ==================================================== */}

      <Modal
        open={detailOpen}
        onClose={() => {
          setDetailOpen(false);
          setSelected(null);
        }}
        title="Chi tiết lịch hẹn"
        size="lg"
      >

        {detailLoading && (
          <p className="text-sm text-slate-500">
            Đang tải chi tiết lịch hẹn...
          </p>
        )}

        {detailError && (
          <p className="text-sm text-rose-600">
            {detailError}
          </p>
        )}

        {selected && !detailLoading && (
          <div className="space-y-4">

            <div>
              <InfoPair
                name="Mã lịch hẹn"
                value={selected.appointmentCode}
              />

              <InfoPair
                name="Mã bệnh nhân"
                value={selected.patientSnapshot.patientCode}
              />

              <InfoPair
                name="Họ tên bệnh nhân"
                value={selected.patientSnapshot.fullName}
              />

              <InfoPair
                name="Dịch vụ"
                value={selected.serviceSnapshot.name}
              />
              <InfoPair
                name="Bác sĩ"
                value={getDoctorName(selected.practitionerId)}
              />
              <InfoPair
                name="Ngày giờ khám"
                value={appointmentTime(
                  selected.startAt,
                  selected.timeZone
                )}
              />

              <InfoPair
                name="Hình thức"
                value={
                  selected.mode === 'ONLINE'
                    ? 'Trực tuyến'
                    : 'Tại cơ sở'
                }
              />

              <InfoPair
                name="Trạng thái"
                value={appointmentStatusLabels[selected.status]}
              />

              <InfoPair
                name="Nguồn đặt lịch"
                value={
                  selected.source === 'PATIENT_PORTAL'
                    ? 'Bệnh nhân'
                    : 'Nhân viên'
                }
              />

              <InfoPair
                name="Lý do khám"
                value={selected.reason || 'Không có'}
              />

              <InfoPair
                name="Phiên bản"
                value={selected.version}
              />

              {selected.cancelReason && (
                <InfoPair
                  name="Lý do hủy"
                  value={selected.cancelReason}
                />
              )}

              {selected.rescheduledToId && (
                <InfoPair
                  name="Lịch thay thế (ID)"
                  value={selected.rescheduledToId}
                />
              )}
            </div>


            {/* Chỉ cho phép hủy/đổi lịch khi đủ điều kiện */}

            {canModifyAppointment(selected) && (
              <div className="flex flex-wrap justify-end gap-2 border-t pt-4">

                <button
                  className="btn-danger"
                  onClick={actionAccess.protect("apt.appointment.cancel", () =>
                    openAction(selected, 'cancel'))} data-required-permission={String(("apt.appointment.cancel"))} disabled={!actionAccess.can("apt.appointment.cancel")}
                >
                  <XCircle size={16} />
                  Hủy lịch
                </button>

                <button
                  className="btn-primary"
                  onClick={actionAccess.protect("apt.appointment.reschedule", () =>
                    openAction(selected, 'reschedule'))} data-required-permission={String(("apt.appointment.reschedule"))} disabled={!actionAccess.can("apt.appointment.reschedule")}
                >
                  <ArrowRightLeft size={16} />
                  Đổi lịch
                </button>

              </div>
            )}

          </div>
        )}

      </Modal>


      {/* POPUP TẠO LỊCH */}

      {createOpen && (
        <CreateAppointmentModal
          doctors={doctors}
          doctorsLoading={doctorsLoading}
          onClose={() => setCreateOpen(false)}
          onSaved={handleSaved}
        />
      )}


      {/* POPUP HỦY / ĐỔI LỊCH */}

      {action && selected && (
        <AppointmentActionModal
          appointment={selected}
          action={action}
          onClose={() => setAction(null)}
          onSaved={handleSaved}
        />
      )}

    </>
  );
}