import { useActionAccess } from '../lib/action-access';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import axios from 'axios';

import type { Appointment } from '../features/appointments-api';
import type { Specialty } from '../features/specialties-api';

import {
  checkInAppointment,
  getReceptionAppointments,
  getReceptionSpecialties,
  getReceptionVisits,
  type CheckInReceipt,
  type Visit,
} from '../features/reception-api';
import {
  readJourneyRequest,
  saveJourneyRequest,
  type JourneyRequest,
} from '../features/journey-request-api';


function todayInVietnam(): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());

  const get = (name: string) =>
    parts.find(p => p.type === name)?.value ?? '';

  return `${get('year')}-${get('month')}-${get('day')}`;
}

function messageOf(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const body = error.response?.data as {
      error?: { message?: string };
    } | undefined;

    return body?.error?.message ??
      `Lỗi API: ${error.response?.status ?? 'không có phản hồi'}`;
  }

  return error instanceof Error
    ? error.message
    : 'Không thể thực hiện yêu cầu.';
}

function dateTime(value: string): string {
  return new Date(value).toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function ReceptionRealPage() {
  const actionAccess = useActionAccess();
  const [date, setDate] = useState(todayInVietnam);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [specialties, setSpecialties] = useState<Specialty[]>([]);

  const [selectedKey, setSelectedKey] = useState('');
  const [selectedSpecialties, setSelectedSpecialties] =
    useState<string[]>([]);

  const [notes, setNotes] = useState('');

  const [savedJourney, setSavedJourney] = useState<JourneyRequest | null>(null);

  const [receipt, setReceipt] = useState<CheckInReceipt | null>(null);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingJourney, setSavingJourney] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Giữ nguyên Idempotency-Key nếu retry cùng thao tác.
  const keysRef = useRef<Record<string, string>>({});

  // =====================================================
  // 1. ĐỌC DỮ LIỆU TỪ S2
  // =====================================================

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');

    const [a, v, s] = await Promise.allSettled([
      getReceptionAppointments(date),
      getReceptionVisits(date),
      getReceptionSpecialties(),
    ]);

    const nextAppointments =
      a.status === 'fulfilled' ? a.value : [];

    const nextVisits =
      v.status === 'fulfilled' ? v.value : [];

    setAppointments(nextAppointments);
    setVisits(nextVisits);

    if (s.status === 'fulfilled') {
      setSpecialties(s.value);
    }

    // A: Appointment, V: Visit
    setSelectedKey(previous => {
      if (
        previous.startsWith('A:') &&
        nextAppointments.some(x => `A:${x.id}` === previous)
      ) {
        return previous;
      }

      if (
        previous.startsWith('V:') &&
        nextVisits.some(x => `V:${x.id}` === previous)
      ) {
        return previous;
      }

      if (nextAppointments[0]) {
        return `A:${nextAppointments[0].id}`;
      }

      if (nextVisits[0]) {
        return `V:${nextVisits[0].id}`;
      }

      return '';
    });

    const failures = [a, v, s]
      .filter(item => item.status === 'rejected')
      .map(item =>
        messageOf((item as PromiseRejectedResult).reason)
      );

    if (failures.length) {
      setError(failures.join(' | '));
    }

    setLoading(false);
  }, [date]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // =====================================================
  // 2. BỆNH NHÂN ĐANG CHỌN
  // =====================================================

  const selected = useMemo(
    () => appointments.find(
      item => `A:${item.id}` === selectedKey
    ),
    [appointments, selectedKey]
  );

  const selectedVisit = useMemo(
    () => visits.find(
      item => `V:${item.id}` === selectedKey
    ),
    [visits, selectedKey]
  );


  useEffect(() => {
    setSelectedSpecialties([]);
    setNotes('');
    setSavedJourney(null);
  }, [selectedKey]);

  useEffect(() => {
    if (!selectedVisit) return;

    let active = true;

    void readJourneyRequest(selectedVisit.id)
      .then(item => {
        if (!active) return;

        setSavedJourney(item);
        setSelectedSpecialties(item.requestedSpecialtyIds);
        setNotes(item.notes);
      })
      .catch(error => {
        if (
          axios.isAxiosError(error) &&
          error.response?.status === 404
        ) {
          return;
        }

        if (active) {
          setError(messageOf(error));
        }
      });

    return () => {
      active = false;
    };
  }, [selectedVisit?.id]);


  // =====================================================
  // 3. NHU CẦU KHÁM NHIỀU CHUYÊN KHOA
  // =====================================================

  function toggleSpecialty(id: string) {
    setSelectedSpecialties(current =>
      current.includes(id)
        ? current.filter(value => value !== id)
        : [...current, id]
    );
  }


  async function saveJourney() {
    if (!actionAccess.canNow("apt.appointment.check-in")) return;
    if (
      !selectedVisit ||
      savedJourney ||
      savingJourney
    ) {
      return;
    }

    // Chỉ đăng ký sau khi bệnh nhân đã check-in.
    if (selectedVisit.status !== 'WAITING') {
      setError(
        'Chỉ ghi nhận nhu cầu khi lượt khám đang WAITING.'
      );
      return;
    }

    // Kiểm tra có ít nhất một chuyên khoa bổ sung.
    const additional = selectedSpecialties.filter(
      id => id !== selectedVisit.assignment.specialtyId
    );

    if (additional.length === 0) {
      setError(
        'Vui lòng chọn ít nhất một chuyên khoa khác ' +
        'với chuyên khoa đã check-in.'
      );
      return;
    }

    setSavingJourney(true);
    setError('');
    setNotice('');

    try {
      const result = await saveJourneyRequest(
        selectedVisit.id,
        {
          requestedSpecialtyIds: selectedSpecialties,
          notes: notes.trim(),
        }
      );

      setSavedJourney(result.data);

      setNotice(
        result.replayed
          ? 'Yêu cầu hành trình đã được ghi nhận trước đó.'
          : 'Đã lưu nhu cầu khám đa khoa thành công.'
      );
    } catch (error) {
      setError(messageOf(error));

      // Chỉ đọc lại trạng thái khi POST gặp lỗi.
      // Không tự động gửi lại POST để tránh ghi trùng.
      try {
        const existing = await readJourneyRequest(
          selectedVisit.id
        );

        setSavedJourney(existing);
      } catch {
        // Giữ thông báo lỗi ban đầu.
      }
    } finally {
      setSavingJourney(false);
    }
  }


  // =====================================================
  // 4. CHECK-IN THẬT QUA S2
  // =====================================================

  async function checkIn() {
    if (!actionAccess.canNow("apt.appointment.check-in")) return;
    if (!selected || saving) return;

    if (date !== todayInVietnam()) {
      setError('Chỉ được check-in lịch hẹn trong ngày.');
      return;
    }

    if (
      selected.mode !== 'IN_PERSON' ||
      selected.status !== 'CONFIRMED'
    ) {
      setError('Chỉ tiếp nhận lịch CONFIRMED khám trực tiếp.');
      return;
    }

    const keyId = `${selected.id}:${selected.version}`;

    const key =
      keysRef.current[keyId] ?? crypto.randomUUID();

    keysRef.current[keyId] = key;

    setSaving(true);
    setError('');

    try {
      const result = await checkInAppointment(
        selected.id,
        selected.version,
        key
      );

      setReceipt(result);
      setSelectedKey(`V:${result.visitId}`);

      setNotice(`Check-in thành công: ${result.visitCode}`);

      await refresh();
    } catch (e: unknown) {
      setError(messageOf(e));
    } finally {
      setSaving(false);
    }
  }

  // =====================================================
  // 5. GIAO DIỆN
  // =====================================================

  return (
    <div className="p-5 md:p-7 space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-800">
          Tiếp nhận bệnh nhân
        </h1>

        <p className="text-sm text-slate-500 mt-1">
          Check-in, tạo lượt khám và ghi nhận nhu cầu
          khám nhiều chuyên khoa.
        </p>
      </div>

      <div className="panel p-4 flex flex-wrap gap-3 items-end">
        <label className="text-sm font-semibold">
          Ngày khám
          <input
            type="date"
            className="field mt-1"
            value={date}
            onChange={e => {
              setDate(e.target.value);
              setReceipt(null);
              setNotice('');
            }}
          />
        </label>

        <button
          type="button"
          className="btn-ghost"
          disabled={loading || saving}
          onClick={() => void refresh()}
        >
          {loading ? 'Đang tải...' : 'Làm mới dữ liệu'}
        </button>
      </div>

      {error && (
        <div role="alert" className="bg-red-50 text-red-700 p-3 rounded-lg text-sm">
          {error}
        </div>
      )}

      {notice && (
        <div role="status" className="bg-green-50 text-green-700 p-3 rounded-lg text-sm">
          {notice}
        </div>
      )}

      {receipt && (
        <div className="panel p-4 text-sm">
          <b>Phiếu tiếp nhận:</b> {receipt.visitCode}
          {receipt.queue && (
            <span>
              {' · '}Số hàng chờ: <b>{receipt.queue.displayCode}</b>
            </span>
          )}
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-4">
        {/* BỆNH NHÂN */}
        <section className="panel p-5 space-y-4">
          <h2 className="font-bold text-lg">
            1. Chọn bệnh nhân
          </h2>

          <label className="block text-sm font-semibold">
            Lịch hẹn hoặc lượt khám

            <select
              className="field mt-2"
              value={selectedKey}
              onChange={e => setSelectedKey(e.target.value)}
            >
              {!appointments.length && !visits.length && (
                <option value="">Không có dữ liệu</option>
              )}

              <optgroup label="Chờ check-in">
                {appointments.map(a => (
                  <option key={a.id} value={`A:${a.id}`}>
                    {a.appointmentCode} · {a.patientSnapshot.fullName}
                  </option>
                ))}
              </optgroup>

              <optgroup label="Đã check-in / Có Visit">
                {visits.map(v => (
                  <option key={v.id} value={`V:${v.id}`}>
                    {v.visitCode} · {v.patientSnapshot.fullName}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>

          {selected && (
            <div className="rounded-lg bg-slate-50 p-4 text-sm space-y-2">
              <p><b>Bệnh nhân:</b> {selected.patientSnapshot.fullName}</p>
              <p><b>Mã BN:</b> {selected.patientSnapshot.patientCode}</p>
              <p><b>Dịch vụ:</b> {selected.serviceSnapshot.name}</p>
              <p><b>Thời gian:</b> {dateTime(selected.startAt)}</p>
              <p><b>Trạng thái:</b> {selected.status}</p>
            </div>
          )}

          {selectedVisit && (
            <div className="rounded-lg bg-slate-50 p-4 text-sm space-y-2">
              <p><b>Bệnh nhân:</b> {selectedVisit.patientSnapshot.fullName}</p>
              <p><b>Mã lượt khám:</b> {selectedVisit.visitCode}</p>
              <p><b>Dịch vụ:</b> {selectedVisit.serviceSnapshot.name}</p>
              <p><b>Trạng thái:</b> {selectedVisit.status}</p>
            </div>
          )}

          <button
            type="button"
            className="btn-primary"
            disabled={(!selected ||
              loading ||
              saving ||
              date !== todayInVietnam()) || !actionAccess.can("apt.appointment.check-in")}
            onClick={actionAccess.protect("apt.appointment.check-in", () => void checkIn())} data-required-permission={String(("apt.appointment.check-in"))}
          >
            {saving
              ? 'Đang check-in...'
              : 'Xác nhận check-in và tạo Visit'}
          </button>

          <p className="text-xs text-amber-700">
            Check-in chỉ áp dụng cho lịch CONFIRMED,
            khám trực tiếp và đúng ngày.
          </p>
        </section>

        {/* NHU CẦU KHÁM */}
        <section className="panel p-5 space-y-4">
          <h2 className="font-bold text-lg">
            2. Nhu cầu khám nhiều chuyên khoa
          </h2>

          <p className="text-sm text-slate-500">
            Chọn các chuyên khoa bệnh nhân muốn khám.
            Đây là nhu cầu được ghi nhận, không phải chẩn đoán.
          </p>

          <div className="max-h-56 overflow-y-auto border rounded-lg divide-y">
            {specialties.length === 0 && (
              <p className="p-3 text-sm text-slate-500">
                Chưa có chuyên khoa ACTIVE.
              </p>
            )}

            {specialties.map(s => (
              <label
                key={s.id}
                className="flex gap-2 items-center p-3 text-sm cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={selectedSpecialties.includes(s.id)}
                  disabled={
                    !selectedVisit ||
                    Boolean(savedJourney) ||
                    savingJourney
                  }
                  onChange={() => toggleSpecialty(s.id)}
                />

                <span>
                  {s.name}
                  <span className="text-slate-400">
                    {' '}({s.specialtyCode})
                  </span>
                </span>
              </label>
            ))}
          </div>

          <label className="block text-sm font-semibold">
            Ghi chú nhu cầu

            <textarea
              className="field mt-2 min-h-20"
              maxLength={500}
              value={notes}
              disabled={
                !selectedVisit ||
                Boolean(savedJourney) ||
                savingJourney
              }
              onChange={e => setNotes(e.target.value)}
              placeholder="VD: Muốn khám Nội tổng quát và Tim mạch..."
            />
          </label>

          <button
            type="button"
            className="btn-soft"
            disabled={(!selectedVisit ||
              selectedVisit.status !== 'WAITING' ||
              Boolean(savedJourney) ||
              savingJourney ||
              !selectedSpecialties.some(
                id => id !== selectedVisit.assignment.specialtyId
              )) || !actionAccess.can("apt.appointment.check-in")}
            onClick={actionAccess.protect("apt.appointment.check-in", () => void saveJourney())} data-required-permission={String(("apt.appointment.check-in"))}
          >
            {savingJourney
              ? 'Đang lưu yêu cầu...'
              : 'Lưu nhu cầu khám đa khoa'}
          </button>

          {!selectedVisit && (
            <p className="text-xs text-amber-700">
              Hãy check-in để tạo Visit trước khi lưu
              nhu cầu khám đa khoa.
            </p>
          )}

          {savedJourney && (
            <div className="rounded-lg bg-green-50 p-3 text-sm space-y-2">
              <p className="font-semibold">
                Yêu cầu hành trình đã lưu
              </p>

              <p>Mã yêu cầu: {savedJourney.id}</p>

              <p>Trạng thái: {savedJourney.status}</p>

              <p>
                Chuyên khoa:{' '}
                {specialties
                  .filter(s =>
                    savedJourney.requestedSpecialtyIds.includes(s.id)
                  )
                  .map(s => s.name)
                  .join(', ')}
              </p>

              <p className="text-xs text-green-800">
                Đã lưu MongoDB S2.
                Chưa chạy AI, chưa tạo thêm Queue hoặc Appointment.
              </p>
            </div>
          )}

        </section>
      </div>

      {/* LƯỢT KHÁM */}
      <section className="panel p-5">
        <h2 className="font-bold text-lg mb-3">
          3. Lượt khám đã tiếp nhận ({visits.length})
        </h2>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[650px] text-sm text-left">
            <thead>
              <tr className="border-b">
                <th className="p-2">Mã lượt</th>
                <th className="p-2">Bệnh nhân</th>
                <th className="p-2">Dịch vụ</th>
                <th className="p-2">Check-in</th>
                <th className="p-2">Trạng thái</th>
              </tr>
            </thead>

            <tbody>
              {visits.map(v => (
                <tr key={v.id} className="border-b">
                  <td className="p-2 font-semibold">
                    {v.visitCode}
                  </td>
                  <td className="p-2">
                    {v.patientSnapshot.fullName}
                  </td>
                  <td className="p-2">
                    {v.serviceSnapshot.name}
                  </td>
                  <td className="p-2">
                    {dateTime(v.reception.checkedInAt)}
                  </td>
                  <td className="p-2">
                    {v.status}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {visits.length === 0 && (
            <p className="p-4 text-sm text-slate-500">
              Chưa có lượt khám.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
