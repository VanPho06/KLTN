import { OtpChallengeRepository } from "../ports/otp-challenge.repository.js";
import { OtpGenerator } from "../ports/otp-generator.js";
import { OtpProtector } from "../ports/otp-protector.js";
import { PhoneVerificationSender } from "../ports/phone-verification-sender.js";
import { UserAccountRepository } from "../ports/user-account.repository.js";
import { InvalidPhoneVerificationInputError, PhoneVerificationDeliveryError, PhoneVerificationNotAllowedError } from "../errors/phone-verification.errors.js";
export interface RequestPhoneVerificationInput {
    phone: string;
}

export interface RequestPhoneVerificationOutput {
    challengeId: string;
    expiresAt: Date;
}
const OTP_TTL_MS = 5 * 60 * 1000; // 5 phút
const OTP_MAX_ATTEMPTS = 5; // 5 lần thử
export class RequestPhoneVerificationUseCase {
    constructor(
        private readonly accounts: UserAccountRepository,
        private readonly challenges: OtpChallengeRepository,
        private readonly generator: OtpGenerator,
        private readonly protector: OtpProtector,
        private readonly sender: PhoneVerificationSender,
    ) { }
    async execute(input: RequestPhoneVerificationInput): Promise<RequestPhoneVerificationOutput> {

        //1. Chuẩn hóa và kiểm tra số điện thoại.
        const phone = input.phone.trim();
        if (!/^0\d{9}$/.test(phone)) {
            throw new InvalidPhoneVerificationInputError();
        }

        //2.Kiểm tra số điện thoại có được phép yêu cầu xác thực hay không.
        const account = await this.accounts.findByPhone(phone);
        if (!account || !account.canRequestPhoneVerification()) {
            throw new PhoneVerificationNotAllowedError();
        }
        // await this.challenges.invalidateUnusedByAccountId(account.id);
        //3. Tạo  OTP mới.

        const challengeId = this.challenges.generateId();
        const code = this.generator.generate();
        console.log(`Generated OTP code for phone ${phone}: ${code}`); // Chỉ dùng cho mục đích debug, không log ra production.
        // 4. Tính HMAC và thời điểm hết hạn.

        const hash = this.protector.hash(code, challengeId);
        const expiresAt = new Date(
            Date.now() + OTP_TTL_MS,
        );

        //5. Lưu thông tin thử thách vào cơ sở dữ liệu.
        await this.challenges.create({
            challengeId: challengeId,
            accountId: account.id,
            accountTokenVersion: account.tokenVersion,
            targetType: 'PHONE',
            targetNormalized: phone,
            purpose: 'VERIFY_ACCOUNT',
            codeHash: hash,
            maxAttempts: OTP_MAX_ATTEMPTS,
            expiresAt: expiresAt,
        });
        try {
            await this.sender.send({
                phone,
                code,
                challengeId,
                expiresAt,
            });

        } catch (error) {

            await this.challenges.markDeliveryFailed(
                challengeId,
            );

            throw new PhoneVerificationDeliveryError(error);
        }

        // Chỉ thực hiện khi sender.send() thành công.
        const deliveryUpdated =
            await this.challenges.markDeliverySent(
                challengeId,
            );

        if (!deliveryUpdated) {
            throw new PhoneVerificationDeliveryError(
                new Error('OTP_DELIVERY_STATE_UPDATE_FAILED'),
            );
        }

        return {
            challengeId,
            expiresAt,
        };
    }


}