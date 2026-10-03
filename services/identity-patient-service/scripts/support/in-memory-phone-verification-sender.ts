import type {
  PhoneVerificationSender,
  SendPhoneVerificationCodeInput,
} from '../../src/application/ports/phone-verification-sender.js';

export class InMemoryPhoneVerificationSender
  implements PhoneVerificationSender {

  private readonly messages =
    new Map<string, SendPhoneVerificationCodeInput>();

  async send(
    input: SendPhoneVerificationCodeInput,
  ): Promise<void> {
    this.messages.set(input.challengeId, {
      ...input,
      expiresAt: new Date(input.expiresAt.getTime()),
    });
  }

  getByChallengeId(
    challengeId: string,
  ): SendPhoneVerificationCodeInput | null {
    const message = this.messages.get(challengeId);

    if (!message) {
      return null;
    }

    return {
      ...message,
      expiresAt: new Date(message.expiresAt.getTime()),
    };
  }
}