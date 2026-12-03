
import { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { authenticatedGateway } from '../lib/auth.api';

type Method = 'FCFS' | 'CP_SAT';
type ViewMode = 'patient' | 'resource';

type Scenario = {
  id: string;
  scenarioId: string;
  title: string;
  anchorLocal: string | null;
};

type Step = {
  patientId: string;
  stepId: string;
  serviceCode: string;
  resourceId: string;
  startMinute: number;
  endMinute: number;
  durationMinutes: number;
  requiredResourceIds?: string[];
  resultLagMinutes?: number;
};

type PatientMetric = {
  patientId: string;
  arriveAtMinute?: number;
  firstServiceMinute?: number;
  finishMinute?: number;
  journeyMinutes: number;
  initialWaitMinutes: number;
  nonServiceMinutes: number;
};

type Summary = {
  totalJourneyMinutes?: number;
  meanJourneyMinutes?: number;
  meanInitialWaitMinutes?: number;
  maxInitialWaitMinutes?: number;
  makespanMinute?: number;
};

type SolveResponse = {
  scenarioId: string;
  method: Method;
  syntheticDemoOnly: boolean;
  productionReady: boolean;
  writesS2: boolean;
  result: {
    status: string;
    numPatients?: number;
    numSteps?: number;
    schedule?: Step[];
    patientMetrics?: PatientMetric[];
    summary?: Summary;
  };
};

function errorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const body: unknown = error.response?.data;

    if (body && typeof body === 'object' && 'error' in body) {
      const message = (
        body as { error?: { message?: unknown } }
      ).error?.message;

      if (typeof message === 'string') return message;
    }

    if (!error.response) {
      return 'Không kết nối được API Gateway, S2 hoặc FastAPI.';
    }

    return `Yêu cầu thất bại (HTTP ${error.response.status}).`;
  }

  return error instanceof Error
    ? error.message
    : 'Không thể xử lý yêu cầu.';
}

function minuteLabel(
  anchor: string | null,
  minute: number
): string {
  if (!anchor) return `+${minute} phút`;

  const start = Date.parse(anchor);
  if (!Number.isFinite(start)) return `+${minute} phút`;

  return new Date(start + minute * 60_000)
    .toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Ho_Chi_Minh',
    });
}

function metric(value?: number): string {
  return typeof value === 'number'
    ? `${value.toLocaleString('vi-VN')} phút`
    : '—';
}

function stepColor(code: string): string {
  if (/LAB|TEST/i.test(code)) return 'bg-emerald-500';
  if (/REVIEW|RESULT/i.test(code)) return 'bg-violet-500';
  return 'bg-blue-500';
}

// Biểu đồ Gantt: không cần cài thêm thư viện.
function Gantt({
  steps,
  anchor,
  mode,
}: {
  steps: Step[];
  anchor: string | null;
  mode: ViewMode;
}) {
  const groups = useMemo(() => {
    const map = new Map<string, Step[]>();

    for (const step of steps) {
      const keys =
        mode === 'patient'
          ? [step.patientId]
          : [
            ...new Set([
              step.resourceId,
              ...(step.requiredResourceIds ?? []),
            ]),
          ];

      for (const key of keys) {
        map.set(key, [...(map.get(key) ?? []), step]);
      }
    }

    return [...map.entries()].sort(([a], [b]) =>
      a.localeCompare(b)
    );
  }, [steps, mode]);

  const maxMinute = Math.max(
    60,
    ...steps.map((step) => step.endMinute)
  );

  const width = Math.ceil(maxMinute / 15) * 15;
  const tickGap = width > 300 ? 60 : width > 120 ? 30 : 15;

  const ticks = Array.from(
    { length: Math.floor(width / tickGap) + 1 },
    (_, i) => i * tickGap
  );

  if (steps.length === 0) {
    return (
      <p className="text-sm text-slate-500">
        Không có lịch hoàn chỉnh để hiển thị Gantt.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      <div
        className="p-4"
        style={{ minWidth: Math.max(760, width * 3 + 140) }}
      >
        <div className="flex items-center gap-3 mb-2">
          <div className="w-28 shrink-0 text-xs text-slate-500">
            {mode === 'patient' ? 'Bệnh nhân' : 'Tài nguyên'}
          </div>

          <div className="relative flex-1 h-7">
            {ticks.map((minute) => (
              <span
                key={minute}
                className="absolute top-0 -translate-x-1/2 text-[10px] text-slate-500"
                style={{ left: `${(minute / width) * 100}%` }}
              >
                {minuteLabel(anchor, minute)}
              </span>
            ))}
          </div>
        </div>

        {groups.map(([key, jobs]) => (
          <div
            key={key}
            className="flex items-center gap-3 py-2 border-t border-slate-100"
          >
            <div className="w-28 shrink-0 text-xs font-semibold text-slate-700 break-all">
              {key}
            </div>

            <div className="relative flex-1 h-9 rounded bg-slate-50">
              {ticks.map((minute) => (
                <div
                  key={minute}
                  className="absolute top-0 bottom-0 border-l border-dashed border-slate-200"
                  style={{
                    left: `${(minute / width) * 100}%`,
                  }}
                />
              ))}

              {jobs.map((step) => (
                <div
                  key={`${step.patientId}-${step.stepId}-${step.startMinute}`}
                  title={`${step.patientId} · ${step.serviceCode} · ${step.resourceId} · ${minuteLabel(anchor, step.startMinute)} – ${minuteLabel(anchor, step.endMinute)}`}
                  className={`absolute top-1.5 h-6 rounded ${stepColor(step.serviceCode)} text-white text-[10px] flex items-center justify-center px-1 overflow-hidden whitespace-nowrap`}
                  style={{
                    left: `${(step.startMinute / width) * 100}%`,
                    width: `${((step.endMinute - step.startMinute) / width) * 100}%`,
                  }}
                >
                  {step.durationMinutes >= 12
                    ? step.serviceCode
                    : ''}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AiSchedulingPreviewPage() {
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  const [results, setResults] = useState<
    Partial<Record<Method, SolveResponse>>
  >({});

  const [activeMethod, setActiveMethod] = useState<Method>('CP_SAT');
  const [maxSeconds, setMaxSeconds] = useState(5);

  const [maxInitialWait, setMaxInitialWait] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>('patient');
  // Bệnh nhân đang xem.
  // ALL = toàn bộ bệnh nhân trong kịch bản.
  const [selectedPatientId, setSelectedPatientId] =
    useState<string>('ALL');
  // 1. Lấy kịch bản được import từ MongoDB qua S2.
  useEffect(() => {
    let active = true;

    authenticatedGateway
      .get<{ data: Scenario[] }>('/access/ai/scenarios')
      .then(({ data }) => {
        if (!active) return;
        setScenarios(data.data);
        setSelectedId(data.data[0]?.id ?? '');
      })
      .catch((e: unknown) => {
        if (active) setError(errorMessage(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const selected = scenarios.find(
    (s) => s.id === selectedId
  );

  const displayed = results[activeMethod];
  const schedule = displayed?.result.schedule ?? [];

  // Danh sách bệnh nhân có trong phương án AI đang xem.
  const patientIds = useMemo(() => {
    const ids = new Set<string>();

    for (const item of displayed?.result.patientMetrics ?? []) {
      ids.add(item.patientId);
    }

    for (const step of displayed?.result.schedule ?? []) {
      ids.add(step.patientId);
    }

    return [...ids].sort((a, b) => a.localeCompare(b));
  }, [displayed]);

  // Các bước khám đang hiển thị, được sắp xếp theo thời gian.
  const visibleSteps = useMemo(() => {
    const allSteps = displayed?.result.schedule ?? [];

    const filtered =
      selectedPatientId === 'ALL'
        ? allSteps
        : allSteps.filter(
          (step) => step.patientId === selectedPatientId
        );

    return [...filtered].sort(
      (a, b) => a.startMinute - b.startMinute
    );
  }, [displayed, selectedPatientId]);

  // Chỉ số của bệnh nhân đang chọn.
  const selectedPatientMetric =
    displayed?.result.patientMetrics?.find(
      (item) => item.patientId === selectedPatientId
    );

  // Reset bộ lọc nếu chuyển sang phương án không có bệnh nhân này.
  useEffect(() => {
    if (
      selectedPatientId !== 'ALL' &&
      !patientIds.includes(selectedPatientId)
    ) {
      setSelectedPatientId('ALL');
    }
  }, [patientIds, selectedPatientId]);

  const isFeasible = (method: Method) => {
    const status = results[method]?.result.status;

    return status === 'FEASIBLE' || status === 'OPTIMAL';
  };
  const fcfs = results.FCFS?.result.summary;
  const cp = results.CP_SAT?.result.summary;

  // 2. So sánh trên cùng một kịch bản.
  const improvement =
    isFeasible('FCFS') &&
      isFeasible('CP_SAT') &&
      typeof fcfs?.totalJourneyMinutes === 'number' &&
      fcfs.totalJourneyMinutes > 0 &&
      typeof cp?.totalJourneyMinutes === 'number'
      ? (
        (fcfs.totalJourneyMinutes - cp.totalJourneyMinutes) /
        fcfs.totalJourneyMinutes
      ) * 100
      : null;

  async function runBoth() {
    if (!selectedId || running) return;

    setError('');
    setResults({});
    setRunning(true);

    const endpoint =
      `/access/ai/scenarios/${encodeURIComponent(selectedId)}/solve`;

    const methods: Method[] = ['FCFS', 'CP_SAT'];

    try {
      const settled = await Promise.allSettled(
        methods.map(async (method) => {
          const response = await authenticatedGateway.post<{
            data: SolveResponse;
          }>(
            endpoint,
            {
              method,

              ...(method === 'CP_SAT'
                ? {
                  maxSeconds,

                  ...(maxInitialWait === ''
                    ? {}
                    : {
                      maxInitialWaitMinutes: Number(maxInitialWait),
                    }),
                }
                : {}),
            }
          );

          return response.data.data;
        })
      );

      const updated: Partial<
        Record<Method, SolveResponse>
      > = {};

      const failures: string[] = [];

      settled.forEach((item, index) => {
        const method = methods[index];

        if (item.status === 'fulfilled') {
          updated[method] = item.value;
        } else {
          failures.push(
            `${method}: ${errorMessage(item.reason)}`
          );
        }
      });

      setResults(updated);

      if (failures.length) {
        setError(failures.join(' | '));
      }

      if (!updated.CP_SAT && updated.FCFS) {
        setActiveMethod('FCFS');
      }
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold text-slate-800">
          AI lập lịch khám – mô phỏng
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          So sánh FCFS và CP-SAT trên dữ liệu mô phỏng
          được import thủ công vào MongoDB.
        </p>
      </div>

      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
        Chế độ nghiên cứu: kết quả chỉ là lịch đề xuất,
        không thay đổi Appointment, Slot hoặc Visit.
      </div>

      {/* CHỌN KỊCH BẢN */}
      <div className="panel p-5 grid grid-cols-1 md:grid-cols-[1fr_auto] gap-4 items-end">
        <label className="text-sm font-medium text-slate-700">
          Kịch bản dữ liệu

          <select
            className="field mt-2"
            value={selectedId}
            disabled={loading || running}
            onChange={(e) => {
              setSelectedId(e.target.value);
              setResults({});
              setError('');
              setSelectedPatientId('ALL');
            }}
          >
            {scenarios.length === 0 && (
              <option value="">Chưa có kịch bản</option>
            )}

            {scenarios.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title} ({s.scenarioId})
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          className="btn-primary"
          disabled={!selectedId || running || loading}
          onClick={() => void runBoth()}
        >
          {running
            ? 'Đang tính lịch...'
            : 'Chạy và so sánh FCFS / CP-SAT'}
        </button>
        <section className="panel p-5 space-y-3">
          <h2 className="text-lg font-bold text-slate-800">
            Thiết lập mô phỏng
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="text-sm font-medium text-slate-700">
              Thời gian tìm lời giải tối đa

              <select
                className="field mt-2"
                value={maxSeconds}
                disabled={running}
                onChange={(event) => {
                  setMaxSeconds(Number(event.target.value));
                  setResults({});
                }}
              >
                {[1, 3, 5, 10].map((seconds) => (
                  <option key={seconds} value={seconds}>
                    {seconds} giây
                  </option>
                ))}
              </select>
            </label>

            <label className="text-sm font-medium text-slate-700">
              Giới hạn thời gian chờ ban đầu

              <select
                className="field mt-2"
                value={maxInitialWait}
                disabled={running}
                onChange={(event) => {
                  setMaxInitialWait(event.target.value);
                  setResults({});
                }}
              >
                <option value="">Không đặt giới hạn</option>

                {[20, 30, 40, 60, 90].map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {minutes} phút
                  </option>
                ))}
              </select>
            </label>
          </div>

          <p className="text-xs text-slate-500">
            Các tham số trên chỉ áp dụng cho CP-SAT.
            FCFS được giữ làm phương án cơ sở để so sánh.
          </p>
        </section>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
        >
          {error}
        </div>
      )}

      {!loading && scenarios.length === 0 && !error && (
        <p className="text-sm text-amber-700">
          Chưa tìm thấy kịch bản thuộc cơ sở đang đăng nhập.
          Hãy kiểm tra collection ai_research_scenarios.
        </p>
      )}

      {(results.FCFS || results.CP_SAT) && (
        <>
          {/* BẢNG SO SÁNH */}
          <section className="panel p-5 space-y-3">
            <h2 className="text-lg font-bold">
              So sánh kết quả
            </h2>

            <div className="overflow-x-auto">
              <table className="min-w-[600px] w-full text-sm text-left">
                <thead>
                  <tr className="border-b text-slate-500">
                    <th className="p-3">Chỉ số</th>
                    <th className="p-3">FCFS</th>
                    <th className="p-3">CP-SAT</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b">
                    <td className="p-3">Trạng thái</td>
                    <td className="p-3 font-semibold">
                      {results.FCFS?.result.status ?? '—'}
                    </td>
                    <td className="p-3 font-semibold">
                      {results.CP_SAT?.result.status ?? '—'}
                    </td>
                  </tr>
                  <tr className="border-b">
                    <td className="p-3">Tổng hành trình</td>
                    <td className="p-3">
                      {metric(fcfs?.totalJourneyMinutes)}
                    </td>
                    <td className="p-3">
                      {metric(cp?.totalJourneyMinutes)}
                    </td>
                  </tr>
                  <tr className="border-b">
                    <td className="p-3">Hành trình trung bình</td>
                    <td className="p-3">
                      {metric(fcfs?.meanJourneyMinutes)}
                    </td>
                    <td className="p-3">
                      {metric(cp?.meanJourneyMinutes)}
                    </td>
                  </tr>
                  <tr className="border-b">
                    <td className="p-3">Chờ ban đầu trung bình</td>
                    <td className="p-3">
                      {metric(fcfs?.meanInitialWaitMinutes)}
                    </td>
                    <td className="p-3">
                      {metric(cp?.meanInitialWaitMinutes)}
                    </td>
                  </tr>
                  <tr>
                    <td className="p-3">
                      Thời điểm hoàn tất cuối (phút)
                    </td>
                    <td className="p-3">
                      {metric(fcfs?.makespanMinute)}
                    </td>
                    <td className="p-3">
                      {metric(cp?.makespanMinute)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {improvement !== null && (
              <p className="text-sm font-semibold text-slate-700">
                CP-SAT{' '}
                {improvement >= 0 ? 'giảm' : 'tăng'}{' '}
                {Math.abs(improvement).toFixed(2)}%
                {' '}tổng thời gian hành trình so với FCFS
                trên kịch bản này.
              </p>
            )}
          </section>
          {results.CP_SAT && !isFeasible('CP_SAT') && (
            <div
              role="status"
              className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
            >
              <strong>
                CP-SAT: {results.CP_SAT.result.status}
              </strong>

              <p className="mt-2">
                {results.CP_SAT.result.status === 'INFEASIBLE'
                  ? 'Không tồn tại lịch thỏa mãn các ràng buộc hiện tại.'
                  : 'Chưa tìm được lịch khả thi trong thời gian cho phép. Điều này không đồng nghĩa với vô nghiệm.'}
              </p>
            </div>
          )}
          {/* BIỂU ĐỒ GANTT */}
          <section className="panel p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-bold">
                Biểu đồ Gantt
              </h2>

              <div className="flex gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={!results.CP_SAT}
                  onClick={() => setActiveMethod('CP_SAT')}
                  className={`px-3 py-2 rounded-lg text-sm ${activeMethod === 'CP_SAT'
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 text-slate-700'
                    }`}
                >
                  CP-SAT
                </button>

                <button
                  type="button"
                  disabled={!results.FCFS}
                  onClick={() => setActiveMethod('FCFS')}
                  className={`px-3 py-2 rounded-lg text-sm ${activeMethod === 'FCFS'
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 text-slate-700'
                    }`}
                >
                  FCFS
                </button>

                <select
                  className="field text-sm"
                  value={viewMode}
                  onChange={(e) =>
                    setViewMode(e.target.value as ViewMode)
                  }
                >
                  <option value="patient">
                    Theo bệnh nhân
                  </option>
                  <option value="resource">
                    Theo bác sĩ, phòng và thiết bị
                  </option>
                </select>
              </div>
            </div>

            <p className="text-xs text-slate-500">
              Kịch bản: {selected?.scenarioId ?? '—'}
              {' · '}
              Trạng thái: {displayed?.result.status ?? '—'}
              {' · '}
              Mốc giờ: {selected?.anchorLocal ?? '—'}
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="text-sm font-medium text-slate-700">
                Xem lịch của bệnh nhân

                <select
                  className="field mt-2"
                  value={selectedPatientId}
                  onChange={(event) => {
                    setSelectedPatientId(event.target.value);
                  }}
                >
                  <option value="ALL">Tất cả bệnh nhân</option>

                  {patientIds.map((patientId) => (
                    <option key={patientId} value={patientId}>
                      Bệnh nhân {patientId}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex items-end">
                <p className="text-sm text-slate-500">
                  {selectedPatientId === 'ALL'
                    ? `Đang hiển thị ${patientIds.length} bệnh nhân`
                    : `Đang xem hành trình của ${selectedPatientId}`}
                </p>
              </div>
            </div>

            <Gantt
              steps={visibleSteps}
              anchor={selected?.anchorLocal ?? null}
              mode={viewMode}
            />

            <div className="flex flex-wrap gap-4 text-xs text-slate-600">
              <span>🔵 Khám</span>
              <span>🟢 Xét nghiệm</span>
              <span>🟣 Đọc kết quả</span>
            </div>

            <p className="text-xs text-slate-500">
              Chế độ tài nguyên nhóm theo resourceId chính.
              Các tài nguyên bổ sung nằm trong bảng chi tiết.
            </p>
          </section>
          {/* HÀNH TRÌNH KHÁM CỦA MỘT BỆNH NHÂN */}
          {selectedPatientId !== 'ALL' && (
            <section className="panel p-5 space-y-5">
              <div>
                <h2 className="text-lg font-bold text-slate-800">
                  Hành trình khám – {selectedPatientId}
                </h2>
                <p className="text-sm text-slate-500 mt-1">
                  Các bước được đề xuất bởi {activeMethod}.
                </p>
              </div>

              {selectedPatientMetric && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-lg bg-blue-50 p-4">
                    <p className="text-xs text-blue-700">
                      Tổng hành trình
                    </p>
                    <p className="text-xl font-bold text-blue-900">
                      {metric(selectedPatientMetric.journeyMinutes)}
                    </p>
                  </div>

                  <div className="rounded-lg bg-amber-50 p-4">
                    <p className="text-xs text-amber-700">
                      Chờ ban đầu
                    </p>
                    <p className="text-xl font-bold text-amber-900">
                      {metric(selectedPatientMetric.initialWaitMinutes)}
                    </p>
                  </div>

                  <div className="rounded-lg bg-emerald-50 p-4">
                    <p className="text-xs text-emerald-700">
                      Thời gian không thực hiện dịch vụ
                    </p>
                    <p className="text-xl font-bold text-emerald-900">
                      {metric(selectedPatientMetric.nonServiceMinutes)}
                    </p>
                  </div>
                </div>
              )}

              {selectedPatientMetric &&
                typeof selectedPatientMetric.arriveAtMinute === 'number' && (
                  <p className="text-sm text-slate-600">
                    <span className="font-semibold">Đến cơ sở: </span>
                    {minuteLabel(
                      selected?.anchorLocal ?? null,
                      selectedPatientMetric.arriveAtMinute
                    )}
                  </p>
                )}

              {visibleSteps.length === 0 ? (
                <p className="text-sm text-slate-500">
                  Chưa có lịch hoàn chỉnh cho bệnh nhân này.
                </p>
              ) : (
                <div className="space-y-3">
                  {visibleSteps.map((step, index) => {
                    const previous =
                      index > 0 ? visibleSteps[index - 1] : null;

                    const gapMinutes = previous
                      ? Math.max(
                        0,
                        step.startMinute - previous.endMinute
                      )
                      : 0;

                    return (
                      <div
                        key={`${step.patientId}-${step.stepId}`}
                        className="space-y-3"
                      >
                        {previous && gapMinutes > 0 && (
                          <div className="ml-5 border-l-2 border-dashed border-slate-300 pl-5 py-2">
                            <p className="text-xs text-amber-700">
                              Khoảng giữa hai bước: {gapMinutes} phút
                            </p>
                            <p className="text-xs text-slate-500">
                              Có thể bao gồm chờ tài nguyên
                              hoặc chờ kết quả xét nghiệm.
                            </p>
                          </div>
                        )}

                        <div className="flex gap-4">
                          <div className="flex flex-col items-center">
                            <div className="w-9 h-9 rounded-full bg-blue-600 text-white flex items-center justify-center text-sm font-bold">
                              {index + 1}
                            </div>

                            {index < visibleSteps.length - 1 && (
                              <div className="w-px flex-1 bg-slate-200 mt-2" />
                            )}
                          </div>

                          <div className="flex-1 rounded-xl border border-slate-200 p-4">
                            <p className="text-xs text-slate-500">
                              {minuteLabel(
                                selected?.anchorLocal ?? null,
                                step.startMinute
                              )}
                              {' – '}
                              {minuteLabel(
                                selected?.anchorLocal ?? null,
                                step.endMinute
                              )}
                            </p>

                            <h3 className="font-bold text-slate-800 mt-1">
                              {step.serviceCode}
                            </h3>

                            <p className="text-sm text-slate-600 mt-2">
                              Tài nguyên: {step.resourceId}
                            </p>

                            {(step.requiredResourceIds?.length ?? 0) > 0 && (
                              <p className="text-sm text-slate-600">
                                Tài nguyên bổ sung:{' '}
                                {step.requiredResourceIds?.join(', ')}
                              </p>
                            )}

                            <p className="text-sm text-slate-600">
                              Thời lượng: {step.durationMinutes} phút
                            </p>

                            {(step.resultLagMinutes ?? 0) > 0 && (
                              <p className="text-xs text-violet-600 mt-2">
                                Độ trễ kết quả sau bước này:{' '}
                                {step.resultLagMinutes} phút
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
          {/* BẢNG CÁC BƯỚC KHÁM */}
          <section className="panel p-5 space-y-3">
            <h2 className="text-lg font-bold">
              Các bước khám ({visibleSteps.length})
            </h2>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-sm text-left">
                <thead>
                  <tr className="border-b text-slate-500">
                    <th className="p-2">Bệnh nhân</th>
                    <th className="p-2">Dịch vụ</th>
                    <th className="p-2">Tài nguyên</th>
                    <th className="p-2">Bắt đầu</th>
                    <th className="p-2">Kết thúc</th>
                    <th className="p-2">Thời lượng</th>
                  </tr>
                </thead>

                <tbody>
                  {visibleSteps.map((step) => (
                    <tr
                      key={`${step.patientId}-${step.stepId}`}
                      className="border-b last:border-0"
                    >
                      <td className="p-2 font-semibold">
                        {step.patientId}
                      </td>
                      <td className="p-2">
                        {step.serviceCode}
                      </td>
                      <td className="p-2">
                        {step.resourceId}
                        {step.requiredResourceIds?.length
                          ? ` + ${step.requiredResourceIds.join(', ')}`
                          : ''}
                      </td>
                      <td className="p-2">
                        {minuteLabel(
                          selected?.anchorLocal ?? null,
                          step.startMinute
                        )}
                      </td>
                      <td className="p-2">
                        {minuteLabel(
                          selected?.anchorLocal ?? null,
                          step.endMinute
                        )}
                      </td>
                      <td className="p-2">
                        {step.durationMinutes} phút
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* CHỈ SỐ THEO BỆNH NHÂN */}
            {displayed?.result.patientMetrics && (
              <div className="pt-3">
                <h3 className="font-semibold text-sm mb-2">
                  Chỉ số theo bệnh nhân
                </h3>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[550px] text-sm text-left">
                    <thead>
                      <tr className="border-b">
                        <th className="p-2">Bệnh nhân</th>
                        <th className="p-2">Hành trình</th>
                        <th className="p-2">Chờ ban đầu</th>
                        <th className="p-2">
                          Không thực hiện dịch vụ
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayed.result.patientMetrics
                        .filter(
                          (p) =>
                            selectedPatientId === 'ALL' ||
                            p.patientId === selectedPatientId
                        )
                        .map((p) => (
                          <tr
                            key={p.patientId}
                            className="border-b"
                          >
                            <td className="p-2">
                              {p.patientId}
                            </td>
                            <td className="p-2">
                              {metric(p.journeyMinutes)}
                            </td>
                            <td className="p-2">
                              {metric(p.initialWaitMinutes)}
                            </td>
                            <td className="p-2">
                              {metric(p.nonServiceMinutes)}
                            </td>
                          </tr>
                        )
                        )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
