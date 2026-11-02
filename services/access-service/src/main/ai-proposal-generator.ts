
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import mongoose, { type Connection } from "mongoose";

import { buildOperationalSnapshot } from
    "../application/ai-scheduling/build-operational-snapshot.js";

import type { CatalogAuthorizationPort } from
    "../application/ports/catalog-authorization.port.js";

import { CatalogError } from
    "../application/errors/catalog.error.js";

const ALGORITHM = "CP_SAT_SLOT_ASSIGNMENT_V1";

type SolverAssignment = {
    requestId: string;
    slotId: string;
};

type SolverResult = {
    status: string;
    objectiveValue?: number;
    assignments: SolverAssignment[];
};

type GeneratorDependencies = {
    authorization: CatalogAuthorizationPort;
    connection: Connection;
};

type GenerateResult = {
    proposalId: string;
    status: string;
    existing: boolean;
    solverStatus: string;
    assignments: number;
    sourceHash: string;
};

function vietnamToday(): string {
    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Ho_Chi_Minh",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).formatToParts(new Date());

    const get = (type: string) =>
        parts.find(p => p.type === type)?.value ?? "";

    return `${get("year")}-${get("month")}-${get("day")}`;
}

function validateDate(serviceDate: string): void {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)) {
        throw new CatalogError(
            "INVALID_INPUT",
            "Ngày khám phải có định dạng YYYY-MM-DD"
        );
    }

    const check = new Date(`${serviceDate}T00:00:00Z`);

    if (
        Number.isNaN(check.getTime()) ||
        check.toISOString().slice(0, 10) !== serviceDate
    ) {
        throw new CatalogError(
            "INVALID_INPUT",
            "Ngày khám không hợp lệ"
        );
    }

    // Bản tích hợp đầu tiên chỉ tối ưu ngày tương lai.
    // Tránh solver chọn slot đã bắt đầu trong ngày hiện tại.
    if (serviceDate <= vietnamToday()) {
        throw new CatalogError(
            "INVALID_INPUT",
            "Hãy chọn ngày khám trong tương lai"
        );
    }
}

function solverPaths() {
    const root = path.resolve(process.cwd(), "../..");

    const directory = path.join(
        root,
        "infrastructure",
        "ai-scheduling-service"
    );

    const python = process.env.SHMS_AI_PYTHON ??
        path.join(
            directory,
            ".venv",
            process.platform === "win32" ? "Scripts" : "bin",
            process.platform === "win32" ? "python.exe" : "python"
        );

    const script = process.env.SHMS_AI_SOLVER_SCRIPT ??
        path.join(
            directory,
            "scripts",
            "30_solve_operational_snapshot.py"
        );

    return { python, script };
}

async function solveWithPython(
    payload: unknown
): Promise<SolverResult> {
    const { python, script } = solverPaths();

    return new Promise<SolverResult>((resolve, reject) => {
        const child = spawn(python, [script], {
            windowsHide: true,
            stdio: ["pipe", "pipe", "pipe"],
        });

        let stdout = "";
        let stderr = "";
        let timedOut = false;
        let exceededLimit = false;
        let settled = false;

        const timer = setTimeout(() => {
            timedOut = true;
            child.kill();
        }, 15000);

        function fail(error: Error) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(error);
        }

        function succeed(result: SolverResult) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(result);
        }

        child.stdout.on("data", (chunk: Buffer) => {
            stdout += chunk.toString("utf8");

            if (Buffer.byteLength(stdout) > 5 * 1024 * 1024) {
                exceededLimit = true;
                child.kill();
            }
        });

        child.stderr.on("data", (chunk: Buffer) => {
            stderr += chunk.toString("utf8");

            if (Buffer.byteLength(stderr) > 1024 * 1024) {
                exceededLimit = true;
                child.kill();
            }
        });

        child.once("error", error => {
            fail(error);
        });

        child.once("close", code => {
            clearTimeout(timer);

            if (timedOut) {
                fail(new Error("AI_SOLVER_TIMEOUT"));
                return;
            }

            if (exceededLimit) {
                fail(new Error("AI_SOLVER_OUTPUT_TOO_LARGE"));
                return;
            }

            if (code !== 0) {
                fail(new Error(
                    `AI_SOLVER_FAILED: ${stderr.slice(0, 2000)}`
                ));
                return;
            }

            try {
                const result: unknown = JSON.parse(stdout);

                if (
                    !result ||
                    typeof result !== "object" ||
                    Array.isArray(result)
                ) {
                    throw new Error("Kết quả solver không hợp lệ");
                }

                const value = result as Record<string, unknown>;

                if (
                    typeof value.status !== "string" ||
                    !Array.isArray(value.assignments) ||
                    value.assignments.length > 200 ||
                    !value.assignments.every(
                        (item: unknown) =>
                            item !== null &&
                            typeof item === "object" &&
                            !Array.isArray(item) &&
                            typeof (item as SolverAssignment).requestId === "string" &&
                            typeof (item as SolverAssignment).slotId === "string"
                    )
                ) {
                    throw new Error("Định dạng kết quả solver không hợp lệ");
                }

                if (
                    value.objectiveValue !== undefined &&
                    (
                        typeof value.objectiveValue !== "number" ||
                        !Number.isFinite(value.objectiveValue)
                    )
                ) {
                    throw new Error("Objective value không hợp lệ");
                }

                succeed(value as SolverResult);
            } catch (error) {
                fail(
                    error instanceof Error
                        ? error
                        : new Error("Không đọc được kết quả Python")
                );
            }
        });

        child.stdin.on("error", () => {
            // Lỗi tiến trình đóng stdin sẽ được xử lý qua close.
        });

        child.stdin.end(JSON.stringify(payload));
    });
}

export function createAiProposalGenerator(
    dependencies: GeneratorDependencies
) {
    let generating = false;

    return async function generate(
        token: string,
        serviceDate: string
    ): Promise<GenerateResult> {
        const actor = await dependencies.authorization.authorize(
            token,
            "apt.schedule.publish"
        );

        validateDate(serviceDate);

        if (generating) {
            throw new Error("AI_GENERATION_BUSY");
        }

        generating = true;

        try {
            const connection = dependencies.connection;
            const database = connection.db;

            if (!database || database.databaseName !== "shms_access") {
                throw new Error("S2_DATABASE_NOT_READY");
            }
            const s2: NonNullable<Connection["db"]> = database;
            const s1 = connection
                .getClient()
                .db("shms_identity_patient");

            const facilityId = actor.facilityId;
            const F = new mongoose.Types.ObjectId(facilityId);

            async function loadSnapshot() {
                const session = await connection.startSession();

                try {
                    return await session.withTransaction(
                        () => buildOperationalSnapshot({
                            s1,
                            s2,
                            session,
                            facilityId,
                            serviceDate,
                        }),
                        {
                            readPreference: "primary",
                            readConcern: { level: "snapshot" },
                        }
                    );
                } finally {
                    await session.endSession();
                }
            }

            // 1. Snapshot có tính nhất quán.
            const snapshot = await loadSnapshot();

            if (!snapshot || !snapshot.readyForOptimization) {
                throw new CatalogError(
                    "INVALID_INPUT",
                    "Không có đủ yêu cầu và slot hợp lệ để tối ưu"
                );
            }

            const requests = snapshot.demand.pendingRequests;

            // Phiên bản solver hiện tại hỗ trợ
            // mỗi slot còn đúng một chỗ trống.
            if (
                snapshot.availableSlots.some(
                    slot => slot.remainingCapacity !== 1
                )
            ) {
                throw new CatalogError(
                    "INVALID_INPUT",
                    "Solver V1 chưa hỗ trợ slot có sức chứa lớn hơn 1"
                );
            }

            // 2. Tra cứu patientId nội bộ của các request.
            const requestIds = requests.map(
                request => new mongoose.Types.ObjectId(request.requestId)
            );

            const rawRequests = await s2
                .collection("ai_schedule_requests")
                .find({
                    _id: { $in: requestIds },
                    facilityId: F,
                    serviceDate,
                    status: "PENDING",
                })
                .toArray();

            if (rawRequests.length !== requests.length) {
                throw new Error("AI_REQUESTS_CHANGED");
            }

            const rawById = new Map(
                rawRequests.map(request => [
                    String(request._id),
                    request,
                ])
            );

            const solverRequests = requests.map(request => {
                const raw = rawById.get(request.requestId);

                if (
                    !raw ||
                    raw.version !== request.requestVersion ||
                    String(raw.serviceId) !== request.serviceId ||
                    !mongoose.isValidObjectId(raw.patientId)
                ) {
                    throw new Error("AI_REQUEST_DATA_CONFLICT");
                }

                return {
                    requestId: request.requestId,
                    patientKey: createHash("sha256")
                        .update(`${facilityId}:${String(raw.patientId)}`)
                        .digest("hex"),
                    earliestStartMinute: request.earliestStartMinute,
                    candidateSlotIds: request.candidateSlotIds,
                };
            });

            const payload = {
                requests: solverRequests,
                slots: snapshot.availableSlots.map(slot => ({
                    slotId: slot.slotId,
                    doctorId: slot.doctorId,
                    roomId: slot.roomId,
                    startMinute: slot.startMinute,
                    endMinute: slot.endMinute,
                    remainingCapacity: slot.remainingCapacity,
                })),
                maxSeconds: 5,
            };

            // 3. Chạy CP-SAT không chặn Node.js event loop.
            const solution = await solveWithPython(payload);

            if (
                solution.status !== "OPTIMAL" &&
                solution.status !== "FEASIBLE"
            ) {
                throw new CatalogError(
                    "INVALID_INPUT",
                    `CP-SAT không tìm được phương án: ${solution.status}`
                );
            }

            // 4. Không tin kết quả Python nếu chưa kiểm tra.
            if (solution.assignments.length !== requests.length) {
                throw new Error("AI_ASSIGNMENT_COUNT_MISMATCH");
            }

            const requestMap = new Map(
                requests.map(r => [r.requestId, r])
            );

            const slotMap = new Map(
                snapshot.availableSlots.map(s => [s.slotId, s])
            );

            const usedRequests = new Set<string>();
            const usedSlots = new Set<string>();

            const assignments = solution.assignments.map(item => {
                const request = requestMap.get(item.requestId);
                const slot = slotMap.get(item.slotId);

                if (
                    !request ||
                    !slot ||
                    usedRequests.has(item.requestId) ||
                    usedSlots.has(item.slotId) ||
                    !request.candidateSlotIds.includes(item.slotId) ||
                    slot.remainingCapacity !== 1 ||
                    new Date(slot.startAt).getTime() <= Date.now()
                ) {
                    throw new Error("AI_INVALID_ASSIGNMENT");
                }

                usedRequests.add(item.requestId);
                usedSlots.add(item.slotId);

                return {
                    requestId: item.requestId,
                    requestVersion: request.requestVersion,
                    slotId: slot.slotId,
                    slotVersion: slot.slotVersion,
                    scheduleId: slot.scheduleId,
                    scheduleVersion: slot.scheduleVersion,
                    doctorId: slot.doctorId,
                    roomId: slot.roomId,
                    startAt: slot.startAt,
                    endAt: slot.endAt,
                };
            });

            // 5. Kiểm tra trùng bác sĩ, phòng và bệnh nhân.
            for (let i = 0; i < assignments.length; i++) {
                for (let j = i + 1; j < assignments.length; j++) {
                    const a = assignments[i]!;
                    const b = assignments[j]!;

                    const overlap =
                        a.startAt < b.endAt &&
                        b.startAt < a.endAt;

                    const patientA = rawById.get(a.requestId)?.patientId;
                    const patientB = rawById.get(b.requestId)?.patientId;

                    if (
                        overlap &&
                        (
                            a.doctorId === b.doctorId ||
                            a.roomId === b.roomId ||
                            String(patientA) === String(patientB)
                        )
                    ) {
                        throw new Error("AI_ASSIGNMENT_RESOURCE_CONFLICT");
                    }
                }
            }

            // 6. Kiểm tra Snapshot và lưu DRAFT.
            const collection = s2.collection("ai_schedule_proposals");

            const latestSession = await connection.startSession();

            try {
                const result = await latestSession.withTransaction(
                    async () => {
                        const latest = await buildOperationalSnapshot({
                            s1,
                            s2,
                            session: latestSession,
                            facilityId,
                            serviceDate,
                        });

                        if (
                            latest.sourceHash !== snapshot.sourceHash ||
                            !latest.readyForOptimization
                        ) {
                            throw new Error("AI_SOURCE_CHANGED");
                        }

                        const key = {
                            facilityId: F,
                            serviceDate,
                            sourceHash: snapshot.sourceHash,
                            algorithm: ALGORITHM,
                        };

                        const proposal = {
                            ...key,
                            solverStatus: solution.status,
                            objectiveValue: solution.objectiveValue ?? null,
                            status: "DRAFT",
                            assignments,
                            appliesToAppointments: false,
                            productionReady: false,
                            createdAt: new Date(),
                        };

                        const write = await collection.updateOne(
                            key,
                            { $setOnInsert: proposal },
                            { upsert: true, session: latestSession }
                        );

                        const saved = await collection.findOne(
                            key,
                            { session: latestSession }
                        );

                        if (!saved) {
                            throw new Error("AI_PROPOSAL_NOT_SAVED");
                        }

                        return {
                            proposalId: String(saved._id),
                            status: saved.status as string,
                            existing: write.upsertedCount === 0,
                            solverStatus: saved.solverStatus as string,
                            assignments: saved.assignments?.length ?? 0,
                            sourceHash: saved.sourceHash as string,
                        };
                    },
                    {
                        readPreference: "primary",
                        readConcern: { level: "snapshot" },
                        writeConcern: { w: "majority" },
                        maxCommitTimeMS: 5000,
                    }
                );

                if (!result) {
                    throw new Error("AI_PROPOSAL_TRANSACTION_FAILED");
                }

                return result;
            } finally {
                await latestSession.endSession();
            }
        } finally {
            generating = false;
        }
    };
}
