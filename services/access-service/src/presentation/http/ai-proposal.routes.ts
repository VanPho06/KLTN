
import {
    json,
    Router,
    type Request,
    type RequestHandler,
} from "express";

import {
    CatalogError,
} from "../../application/errors/catalog.error.js";

import {
    catalogErrorHandler,
} from "./catalog-error.middleware.js";

type AiProposalUseCases = {
    approve(
        token: string,
        proposalId: string
    ): Promise<unknown>;

    apply(
        token: string,
        proposalId: string
    ): Promise<unknown>;
    overview(
        token: string,
        serviceDate: string
    ): Promise<unknown>;
    generate(
        token: string,
        serviceDate: string
    ): Promise<{
        proposalId: string;
        status: string;
        existing: boolean;
        solverStatus: string;
        assignments: number;
        sourceHash: string;
    }>;
};

function bearer(req: Request): string {
    const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i
        .exec(req.get("authorization") ?? "");

    const token = match?.[1];

    if (!token || token.length > 8192) {
        throw new CatalogError(
            "AUTHENTICATION_REQUIRED",
            "Vui lòng gửi access token"
        );
    }

    return token;
}

function requireNoBody(req: Request) {
    const contentLength = req.get("content-length");

    if (
        (contentLength && contentLength !== "0") ||
        req.get("transfer-encoding")
    ) {
        throw new CatalogError(
            "INVALID_INPUT",
            "Endpoint này không nhận request body"
        );
    }

    if (Object.keys(req.query).length > 0) {
        throw new CatalogError(
            "INVALID_QUERY",
            "Endpoint không nhận query parameters"
        );
    }
}

export function createAiProposalRouter(
    useCases: AiProposalUseCases
) {
    const router = Router();


    router.get("/ai/overview", async (req, res, next) => {
        try {
            if (
                Object.keys(req.query).length !== 1 ||
                typeof req.query.date !== "string"
            ) {
                throw new CatalogError(
                    "INVALID_QUERY",
                    "Chỉ chấp nhận query date=YYYY-MM-DD"
                );
            }

            const data = await useCases.overview(
                bearer(req),
                req.query.date
            );

            res.status(200).json({ data });
        } catch (error) {
            next(error);
        }
    });

    const approve: RequestHandler = async (
        req,
        res,
        next
    ) => {
        try {
            requireNoBody(req);

            const id = req.params.id;

            if (typeof id !== "string") {
                throw new CatalogError(
                    "INVALID_INPUT",
                    "Thiếu proposalId"
                );
            }

            const result = await useCases.approve(
                bearer(req),
                id
            );

            res.status(200).json({
                data: result,
            });
        } catch (error) {
            next(error);
        }
    };

    const apply: RequestHandler = async (
        req,
        res,
        next
    ) => {
        try {
            requireNoBody(req);

            const id = req.params.id;

            if (typeof id !== "string") {
                throw new CatalogError(
                    "INVALID_INPUT",
                    "Thiếu proposalId"
                );
            }

            const result = await useCases.apply(
                bearer(req),
                id
            );

            res.status(200).json({
                data: result,
            });
        } catch (error) {
            next(error);
        }
    };

    router.post(
        "/ai/proposals/generate",
        json({ limit: "1kb" }),
        async (req, res, next) => {
            try {
                const body: unknown = req.body;

                if (
                    !body ||
                    typeof body !== "object" ||
                    Array.isArray(body)
                ) {
                    throw new CatalogError(
                        "INVALID_INPUT",
                        "Request body không hợp lệ"
                    );
                }

                const input = body as Record<string, unknown>;

                if (
                    Object.keys(input).length !== 1 ||
                    typeof input.serviceDate !== "string"
                ) {
                    throw new CatalogError(
                        "INVALID_INPUT",
                        "Chỉ chấp nhận trường serviceDate"
                    );
                }

                const result = await useCases.generate(
                    bearer(req),
                    input.serviceDate
                );

                res.status(200).json({
                    data: result,
                });
            } catch (error) {
                next(error);
            }
        }
    );

    router.post(
        "/ai/proposals/:id/approve",
        approve
    );

    router.post(
        "/ai/proposals/:id/apply",
        apply
    );

    router.use(catalogErrorHandler);

    return router;
}
