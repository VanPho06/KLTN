import type { PasswordHasher } from '../application/ports/password-hasher.js';
import type { StaffActivationCodeHasher, StaffActivationSender } from '../application/ports/request-staff-activation.port.js';
import { RequestStaffActivationUseCase } from '../application/usecases/request-staff-activation.use-case.js';
import { ActivateStaffAccountUseCase } from '../application/usecases/activate-staff-account.use-case.js';
import { UserAccount as UserAccountModel } from '../infrastructure/database/mongoose/models/user-account.model.js';
import { MongoStaffActivationRepository } from '../infrastructure/database/mongoose/repositories/mongo-staff-activation.repository.js';
import { MongoStaffActivationRequestRepository } from '../infrastructure/database/mongoose/repositories/mongo-staff-activation-request.repository.js';
import { createStaffActivationCrypto } from '../infrastructure/security/create-staff-activation-crypto.js';
import { createMongoStaffActivationLimits } from '../infrastructure/security/mongo-staff-activation-limits.js';

export interface StaffActivationDependencies {
  passwordHasher: PasswordHasher;
  codeHasher: StaffActivationCodeHasher;
  sender: StaffActivationSender;
}

/** Gọi sau mongoose.connect(). Không gửi SMS trong lúc khởi động. */
export async function createStaffActivationModule(dependencies: StaffActivationDependencies) {
  // Repository xác nhận đồng thời kiểm tra cấu hình OTP schema ở constructor.
  const verificationRepository = new MongoStaffActivationRepository();
  const requestRepository = new MongoStaffActivationRequestRepository();
  const crypto = createStaffActivationCrypto(dependencies.codeHasher);
  const limits = await createMongoStaffActivationLimits(UserAccountModel.db);
  return {
    requestUseCase: new RequestStaffActivationUseCase(requestRepository, crypto, dependencies.sender, limits),
    activateUseCase: new ActivateStaffAccountUseCase(
      verificationRepository, crypto, dependencies.passwordHasher, limits,
    ),
    consumeIngress: (ip: string) => limits.consumeIngress(ip),
  };
}
