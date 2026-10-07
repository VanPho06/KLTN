import { RefreshSessionRevocationRepository } from "../ports/refresh-session-revocation.repository.js";
import { RefreshTokenGenerator } from "../ports/refresh-token-generator.js";


export class LogoutUseCase {
    constructor(
        private readonly sessions: RefreshSessionRevocationRepository,
        private readonly refreshTokens: RefreshTokenGenerator,
    ){}
    async execute(rawToken: unknown): Promise<void> {
        if(typeof rawToken !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(rawToken)) {
            return;
        }

        const tokenHash = this.refreshTokens.hash(rawToken);
        await this.sessions.revokeByTokenHash(tokenHash);
        // Lỗi DB phải được truyền ra ngoài; không báo đăng xuất thành công giả.
    }
}