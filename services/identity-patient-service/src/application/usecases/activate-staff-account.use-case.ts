import { StaffActivationError } from "../errors/staff-activation.error.js";
import { PasswordHasher } from "../ports/password-hasher.js";
import { StaffActivationAttemptResult, StaffActivationCodeVerifier, StaffActivationLimits, StaffActivationRepository } from "../ports/staff-activation.port.js";

export interface ActivateStaffAccountInput {
    challengeId: string;
    code: string;
    newPassword: string;
}

// Controller tạo context từ request; không lấy các giá trị này từ req.body.
export interface StaffActivationContext {
    ip: string;
    requestId: string;
}

export interface ActivatedStaffAccount {
    accountId: string;
    accountType: 'STAFF';
    status: 'ACTIVE';
}

const inputFields = new Set(['challengeId', 'code', 'newPassword']);
function validateInput(input: ActivateStaffAccountInput): void {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !inputFields.has(key))) {
        throw new StaffActivationError(
            'INVALID_STAFF_ACTIVATION_INPUT', 'Dữ liệu kích hoạt không hợp lệ', 'body',
        );
    }
    if (typeof input.challengeId !== 'string' || !/^[a-f0-9]{24}$/i.test(input.challengeId)) {
        throw new StaffActivationError(
            'INVALID_STAFF_ACTIVATION_INPUT', 'Mã yêu cầu kích hoạt không hợp lệ', 'challengeId',
        );
    }
    if (typeof input.code !== 'string' || !/^\d{6}$/.test(input.code)) {
        throw new StaffActivationError(
            'INVALID_STAFF_ACTIVATION_INPUT', 'OTP phải gồm đúng 6 chữ số', 'code',
        );
    }
    if (typeof input.newPassword !== 'string') {
        throw new StaffActivationError(
            'INVALID_STAFF_ACTIVATION_INPUT', 'Mật khẩu phải là chuỗi', 'newPassword',
        );
    }
    if (Buffer.byteLength(input.newPassword, 'utf8') > 72 ||
        [...input.newPassword].length < 12 ||
        input.newPassword.trim() === '' || input.newPassword.includes('\u0000')) {
        throw new StaffActivationError(
            'INVALID_STAFF_ACTIVATION_INPUT',
            'Mật khẩu cần ít nhất 12 ký tự, tối đa 72 byte UTF-8, không chỉ gồm khoảng trắng và không chứa ký tự NUL',
            'newPassword',
        );
    }
}
function rejectAttempt(result: Exclude<StaffActivationAttemptResult, { kind: 'ACTIVATED' }>): never {
    switch (result.kind) {
        case 'WRONG_CODE':
            throw new StaffActivationError('STAFF_ACTIVATION_WRONG_CODE', 'Mã OTP không đúng');
        case 'ATTEMPTS_EXHAUSTED':
            throw new StaffActivationError(
                'STAFF_ACTIVATION_ATTEMPTS_EXHAUSTED', 'Đã hết lượt nhập OTP. Vui lòng yêu cầu mã mới',
            );
        case 'INVALID':
            throw new StaffActivationError(
                'STAFF_ACTIVATION_INVALID_OR_EXPIRED', 'Yêu cầu kích hoạt không hợp lệ hoặc đã hết hạn',
            );
        default:
            throw new Error('Repository trả kết quả kích hoạt không hợp lệ');
    }
}

export class ActivateStaffAccountUseCase {
    constructor(
        private readonly repository: StaffActivationRepository,
        private readonly codeVerifier: StaffActivationCodeVerifier,
        private readonly passwordHasher: PasswordHasher,
        private readonly limits: StaffActivationLimits,
    ) { }



    async execute(
        input: ActivateStaffAccountInput,
        context: StaffActivationContext
    ): Promise<ActivatedStaffAccount> {
        validateInput(input);
        if (!context || typeof context.ip !== 'string' || !context.ip.trim() ||
            typeof context.requestId !== 'string' || !context.requestId.trim()) {
            throw new Error('Thiếu context do controller tạo cho thao tác kích hoạt');
        }
        const challengeId = input.challengeId.toLowerCase();
        await this.limits.consumeVerify({ ip: context.ip, challengeId });
        const challenge = await this.repository.findUsableChallenge(challengeId);
        if (!challenge) rejectAttempt({ kind: 'INVALID' });
        if (challenge.challengeId != challengeId) {
            throw new Error('Repository trả snapshot không khớp challengeId');
        }
        const correct = this.codeVerifier.verify(input.code, challenge.challengeId, challenge.codeHash)
        if (!correct) {
            const result = await this.repository.applyAttempt({
                challenge, requestId: context.requestId, kind: 'WRONG_CODE',
            });
            if (result.kind === 'ACTIVATED') {
                throw new Error('Repository vi phạm hợp đồng: OTP sai không được kích hoạt');
            }
            // Repository đã commit bộ đếm sai; lúc này mới ném lỗi nghiệp vụ.
            rejectAttempt(result);
        }
        const passwordHash = await this.passwordHasher.hash(input.newPassword);
        const result = await this.repository.applyAttempt({
            challenge, requestId: context.requestId, kind: 'VERIFIED', passwordHash,
        });
        if (result.kind !== 'ACTIVATED') rejectAttempt(result);
        return { accountId: challenge.accountId, accountType: 'STAFF', status: 'ACTIVE' };


    }
}
