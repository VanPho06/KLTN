import { AccessAuthenticationError } from '../errors/access-authentication.error.js';
import { AccessTokenVerifier, VerifiedAccessToken } from '../ports/access-token-verifier.js';
import { CurrentAccountRepository } from '../ports/current-account.repository.js';
//DTO trả về các thông tin account đã xác thực từ access token.
export interface AuthenticateAccount {
    accountId: string;
    accountType: 'PATIENT' | 'STAFF';
    status: 'ACTIVE';
    phone: string | null;
    email: string | null;
    patientId: string | null;
    staffId: string | null;

}
export class AuthenticateAccessTokenUseCase {
    constructor(
        private readonly accessTokenVerifier: AccessTokenVerifier,
        private readonly currentAccountRepository: CurrentAccountRepository,
    ) { }

    async execute(rawAccessToken: string): Promise<AuthenticateAccount> {
        if (!rawAccessToken || rawAccessToken.length > 8192) {
            throw new AccessAuthenticationError('INVALID_ACCESS_TOKEN');
        }
        const claims = await this.accessTokenVerifier.verify(rawAccessToken);
        const account = await this.currentAccountRepository.findById(claims.accountId);
        if (
            !account ||
            account.accountId !== claims.accountId ||
            account.status !== 'ACTIVE' ||
            account.mustChangePassword === true ||
            account.accountType !== claims.accountType ||
            !Number.isSafeInteger(account.tokenVersion) ||
            account.tokenVersion < 0 ||
            account.tokenVersion !== claims.tokenVersion
        ) {
            // Không tiết lộ tài khoản đã bị xóa, khóa hay đổi phiên bản token.
            throw new AccessAuthenticationError('INVALID_ACCESS_TOKEN');
        }
        return {
            accountId: account.accountId,
            accountType: account.accountType,
            status: account.status,
            phone: account.phone,
            email: account.email,
            patientId: account.patientId,
            staffId: account.staffId,
        };
    }
}