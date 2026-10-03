import type { UserAccountRepository, CreatePatientAccountInput, CreatePatientAccount } from '../ports/user-account.repository.js'
import type { PasswordHasher } from '../ports/password-hasher.js'
import { InvalidRegistrationInputError } from '../errors/invalid-registration-input.error.js'
export interface RegisterPatientAccountInput {
  phone: string;
  password: string;
}
export const REGISTRATION_MIN_PASSWORD_LENGTH = 8;

export const REGISTRATION_MAX_PASSWORD_BYTES = 72;
export class RegisterPatientAccountUseCase {
    constructor(
        private readonly account: UserAccountRepository,
        private readonly passwordHasher: PasswordHasher,
    ) { }
    async execute(input: RegisterPatientAccountInput): Promise<CreatePatientAccount> {
        if (typeof input.phone !== 'string') {
            throw new InvalidRegistrationInputError('phone', 'Số điện thoại không hợp lệ');
        }
        const phone = input.phone.trim();
        if (!/^0\d{9}$/.test(phone)) {
            throw new InvalidRegistrationInputError('phone', 'Số điện thoại không hợp lệ');
        }
        // 3. Kiểm tra kiểu dữ liệu mật khẩu.
        if (typeof input.password !== 'string') {
            throw new InvalidRegistrationInputError(
                'password',
                'Mật khẩu phải là chuỗi',
            );
        }
        const password = input.password;

        // 4. Kiểm tra giới hạn byte trước khi băm.
        if (Buffer.byteLength(password, 'utf8') > REGISTRATION_MAX_PASSWORD_BYTES) {
            throw new InvalidRegistrationInputError(
                'password',
                'Mật khẩu  có tối đa ${REGISTRATION_MAX_PASSWORD_BYTES} byte UTF-8',
            );
        }
        // 5. Kiểm tra độ dài tối thiểu.
        if (
            Array.from(password).length <
            REGISTRATION_MIN_PASSWORD_LENGTH
        ) {
            throw new InvalidRegistrationInputError(
                'password',
                `Mật khẩu phải có ít nhất ${REGISTRATION_MIN_PASSWORD_LENGTH} ký tự`,
            );
        }
        //6. Băm mật khẩu.
        const passwordHash = await this.passwordHasher.hash(password);

        //7. Yêu cầu repository tạo tài khoản bệnh nhân mới.
        const account = await this.account.createPendingPatientAccount({
             phone,
             passwordHash,
        })
        return account;
    }
}