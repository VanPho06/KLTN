import { useActionAccess } from '../lib/action-access';

import { useCallback, useEffect, useState } from "react";
import { authenticatedGateway } from "../lib/auth.api";
import axios from "axios";
import { generateAiProposal } from "../features/ai-generate.api";

type Assignment = {
    requestId: string;
    slotId: string;
    doctorId: string;
    roomId: string;
    startAt: string;
    endAt: string;
};

type AiProposal = {
    _id: string;
    serviceDate: string;
    status: string;
    algorithm: string;
    solverStatus: string;
    objectiveValue?: number;
    sourceHash: string;
    assignments: Assignment[];
    appointmentIds?: string[];
};

type AiRequest = {
    _id: string;
    requestCode?: string;
    serviceId: string;
    status: string;
    source?: string;
    earliestStartMinute: number;
    latestEndMinute: number;
    appointmentId?: string;
};

type Overview = {
    serviceDate: string;
    timeZone: string;
    proposals: AiProposal[];
    requests: AiRequest[];
    truncated: {
        proposals: boolean;
        requests: boolean;
    };
};

type ApiResponse<T> = {
    data?: T;
    error?: {
        code?: string;
        message?: string;
    };
};



function vietnamDateTomorrow(): string {
    const target = new Date(Date.now() + 86400000);

    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Ho_Chi_Minh",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
    }).formatToParts(target);

    const get = (type: string) =>
        parts.find(part => part.type === type)?.value ?? "";

    return `${get("year")}-${get("month")}-${get("day")}`;
}

function timeFromMinute(minute: number): string {
    const hour = Math.floor(minute / 60);
    const min = minute % 60;

    return `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

function formatTime(value: string): string {
    const date = new Date(value);

    return new Intl.DateTimeFormat("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
    }).format(date);
}


async function callApi<T>(
    path: string,
    method: "GET" | "POST" = "GET"
): Promise<T> {
    try {
        const response =
            await authenticatedGateway.request<ApiResponse<T>>({
                url: path,
                method,
                headers: {
                    Accept: "application/json",
                },
            });

        if (response.data?.data === undefined) {
            throw new Error("API không trả về dữ liệu");
        }

        return response.data.data;
    } catch (error) {
        if (axios.isAxiosError(error)) {
            const body = error.response?.data as
                | ApiResponse<T>
                | undefined;

            const message =
                body?.error?.message ??
                body?.error?.code;

            if (message) {
                throw new Error(message);
            }
        }

        throw error;
    }
}

export default function AiSchedulingPage() {
  const actionAccess = useActionAccess();
    const [date, setDate] = useState(vietnamDateTomorrow);
    const [overview, setOverview] = useState<Overview | null>(null);
    const [loading, setLoading] = useState(false);
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");
    const [generating, setGenerating] = useState(false);


    async function handleGenerate() {
        const confirmed = window.confirm(
            `Tạo đề xuất AI cho ngày ${date}?\n` +
            "Hệ thống sẽ chạy CP-SAT và lưu phương án DRAFT. " +
            "Chưa tạo Appointment chính thức."
        );

        if (!confirmed) return;

        setGenerating(true);
        setError("");
        setMessage("");

        try {
            const result = await generateAiProposal(date);

            await reload();

            setMessage(
                result.existing
                    ? `Đã có Proposal ${result.proposalId} cho Snapshot hiện tại.`
                    : `Tạo Proposal thành công: ${result.proposalId}. ` +
                    `CP-SAT: ${result.solverStatus}. ` +
                    `Số lịch đề xuất: ${result.assignments}.`
            );
        } catch (err) {
            // Không gửi lại request Generate tự động.
            await reload();

            setError(
                err instanceof Error
                    ? err.message
                    : "Không thể tạo đề xuất AI"
            );
        } finally {
            setGenerating(false);
        }
    }

    const reload = useCallback(async () => {
        setLoading(true);
        setError("");

        try {
            const result = await callApi<Overview>(
                `/access/scheduling/ai/overview?date=${encodeURIComponent(date)}`
            );

            setOverview(result);
        } catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : "Không tải được dữ liệu AI Scheduling"
            );

            setOverview(null);
        } finally {
            setLoading(false);
        }
    }, [date]);


    useEffect(() => {
        void reload();
    }, [reload]);

    async function performAction(
        proposal: AiProposal,
        action: "approve" | "apply"
    ) {
        const label = action === "approve" ? "phê duyệt" : "áp dụng";

        const confirmed = window.confirm(
            `Bạn có chắc muốn ${label} đề xuất ${proposal._id}?\n` +
            (
                action === "apply"
                    ? "Thao tác áp dụng sẽ tạo Appointment chính thức."
                    : "Thao tác phê duyệt chưa tạo Appointment."
            )
        );

        if (!confirmed) return;

        setBusy(proposal._id);
        setError("");
        setMessage("");

        try {
            const result = await callApi<{
                status: string;
                appointmentIds?: string[];
            }>(
                `/access/scheduling/ai/proposals/${proposal._id}/${action}`,
                "POST"
            );

            setMessage(
                `${label.toUpperCase()} thành công: ${result.status}` +
                (
                    result.appointmentIds?.length
                        ? ` | Appointment: ${result.appointmentIds.join(", ")}`
                        : ""
                )
            );

            await reload();
        } catch (err) {
            // Tải trạng thái mới nhất, không gửi lại lệnh ghi.
            await reload();

            setError(
                err instanceof Error
                    ? err.message
                    : "Không thể thực hiện thao tác"
            );
        } finally {
            setBusy(null);
        }
    }

    const requests = overview?.requests ?? [];
    const proposals = overview?.proposals ?? [];

    const pendingCount = requests.filter(
        item => item.status === "PENDING"
    ).length;

    return (
        <main className="space-y-6 p-6">
            <header className="space-y-2">
                <h1 className="text-2xl font-bold">
                    AI Scheduling
                </h1>

                <p className="text-sm text-gray-500">
                    Xem yêu cầu khám, kiểm tra phương án CP-SAT,
                    phê duyệt và áp dụng lịch khám.
                </p>
            </header>

            <section className="flex flex-wrap items-end gap-3">
                <label className="space-y-1">
                    <span className="block text-sm font-medium">
                        Ngày khám
                    </span>

                    <input
                        type="date"
                        value={date}
                        onChange={e => setDate(e.target.value)}
                        className="rounded border px-3 py-2"
                    />
                </label>

                <button
                    type="button"
                    onClick={() => void reload()}
                    disabled={loading || Boolean(busy)}
                    className="rounded bg-slate-800 px-4 py-2 text-white disabled:opacity-50"
                >
                    {loading ? "Đang tải..." : "Làm mới"}
                </button>
                <button
                    type="button"
                    onClick={actionAccess.protect("apt.schedule.publish", () => void handleGenerate())}
                    disabled={(loading || generating || Boolean(busy) || pendingCount === 0) || !actionAccess.can("apt.schedule.publish")}
                    className="rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50" data-required-permission={String(("apt.schedule.publish"))}
                >
                    {generating ? "AI đang tối ưu..." : "Tạo đề xuất AI"}
                </button>
            </section>

            {error && (
                <div role="alert" className="rounded border border-red-300 p-3 text-red-700">
                    {error}
                </div>
            )}

            {message && (
                <div role="status" className="rounded border border-green-300 p-3 text-green-700">
                    {message}
                </div>
            )}

            {(overview?.truncated.requests ||
                overview?.truncated.proposals) && (
                    <p className="text-sm text-amber-700">
                        Danh sách vượt giới hạn 100 bản ghi.
                        Cần sử dụng API phân trang để xem đầy đủ.
                    </p>
                )}

            <section className="grid gap-4 sm:grid-cols-3">
                <div className="rounded-lg border p-4">
                    <p className="text-sm text-gray-500">
                        Yêu cầu đang chờ
                    </p>
                    <p className="text-2xl font-semibold">{pendingCount}</p>
                </div>

                <div className="rounded-lg border p-4">
                    <p className="text-sm text-gray-500">
                        Đề xuất AI
                    </p>
                    <p className="text-2xl font-semibold">
                        {proposals.length}
                    </p>
                </div>

                <div className="rounded-lg border p-4">
                    <p className="text-sm text-gray-500">
                        Đã áp dụng
                    </p>
                    <p className="text-2xl font-semibold">
                        {proposals.filter(p => p.status === "APPLIED").length}
                    </p>
                </div>
            </section>

            <section className="space-y-3">
                <h2 className="text-lg font-semibold">
                    Yêu cầu khám
                </h2>

                <div className="overflow-x-auto rounded-lg border">
                    <table className="w-full text-left text-sm">
                        <thead className="bg-gray-100">
                            <tr>
                                <th className="p-3">Mã yêu cầu</th>
                                <th className="p-3">Dịch vụ</th>
                                <th className="p-3">Khung giờ mong muốn</th>
                                <th className="p-3">Trạng thái</th>
                            </tr>
                        </thead>

                        <tbody>
                            {requests.map(request => (
                                <tr key={request._id} className="border-t">
                                    <td className="p-3">
                                        {request.requestCode ?? request._id}
                                    </td>
                                    <td className="p-3">
                                        {request.serviceId}
                                    </td>
                                    <td className="p-3">
                                        {timeFromMinute(request.earliestStartMinute)}
                                        {" – "}
                                        {timeFromMinute(request.latestEndMinute)}
                                    </td>
                                    <td className="p-3">
                                        {request.status}
                                    </td>
                                </tr>
                            ))}

                            {requests.length === 0 && (
                                <tr>
                                    <td colSpan={4} className="p-4 text-center text-gray-500">
                                        Không có yêu cầu khám cho ngày này.
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </section>

            <section className="space-y-3">
                <h2 className="text-lg font-semibold">
                    Phương án AI đề xuất
                </h2>

                {proposals.map(proposal => (
                    <article
                        key={proposal._id}
                        className="space-y-3 rounded-lg border p-4"
                    >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                                <h3 className="font-semibold">
                                    Proposal {proposal._id}
                                </h3>

                                <p className="text-sm text-gray-500">
                                    {proposal.algorithm} | {proposal.solverStatus}
                                </p>

                                <p className="text-xs text-gray-500">
                                    Snapshot: {proposal.sourceHash.slice(0, 16)}...
                                </p>
                            </div>

                            <span className="rounded bg-gray-100 px-3 py-1 text-sm font-medium">
                                {proposal.status}
                            </span>
                        </div>

                        <div className="overflow-x-auto">
                            <table className="w-full text-left text-sm">
                                <thead>
                                    <tr>
                                        <th className="p-2">Request</th>
                                        <th className="p-2">Bác sĩ</th>
                                        <th className="p-2">Phòng</th>
                                        <th className="p-2">Giờ khám</th>
                                    </tr>
                                </thead>

                                <tbody>
                                    {(proposal.assignments ?? []).map(item => (
                                        <tr key={item.requestId} className="border-t">
                                            <td className="p-2">{item.requestId}</td>
                                            <td className="p-2">{item.doctorId}</td>
                                            <td className="p-2">{item.roomId}</td>
                                            <td className="p-2">
                                                {formatTime(item.startAt)}
                                                {" – "}
                                                {formatTime(item.endAt)}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {proposal.status === "APPLIED" &&
                            Boolean(proposal.appointmentIds?.length) && (
                                <p className="text-sm text-green-700">
                                    Appointment đã tạo:{" "}
                                    {proposal.appointmentIds?.join(", ")}
                                </p>
                            )}

                        <div className="flex gap-2">
                            {proposal.status === "DRAFT" && (
                                <button
                                    type="button"
                                    disabled={(Boolean(busy)) || !actionAccess.can("apt.schedule.publish")}
                                    onClick={actionAccess.protect("apt.schedule.publish", () => void performAction(proposal, "approve"))}
                                    className="rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50" data-required-permission={String(("apt.schedule.publish"))}
                                >
                                    Phê duyệt
                                </button>
                            )}

                            {proposal.status === "APPROVED" && (
                                <button
                                    type="button"
                                    disabled={(Boolean(busy)) || !actionAccess.can(["apt.schedule.publish","apt.appointment.create"])}
                                    onClick={actionAccess.protect(["apt.schedule.publish","apt.appointment.create"], () => void performAction(proposal, "apply"))}
                                    className="rounded bg-green-700 px-4 py-2 text-white disabled:opacity-50" data-required-permission={String((["apt.schedule.publish","apt.appointment.create"]))}
                                >
                                    Áp dụng lịch khám
                                </button>
                            )}
                        </div>
                    </article>
                ))}

                {proposals.length === 0 && (
                    <p className="rounded-lg border p-4 text-sm text-gray-500">
                        Chưa có phương án AI cho ngày đã chọn.
                    </p>
                )}
            </section>

            <p className="text-sm text-gray-500">
                Phiên bản hiện tại hỗ trợ xem và xử lý đề xuất đã lưu.
                Chức năng tạo đề xuất mới trực tiếp từ Web Staff
                sẽ được kết nối với Python AI Service ở bước tiếp theo.
            </p>
        </main>
    );
}
