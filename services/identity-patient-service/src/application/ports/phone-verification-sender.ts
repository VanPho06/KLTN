export interface SendPhoneVerificationCodeInput{
    phone:string;
    code:string;
    challengeId:string;
    expiresAt:Date;
}

export interface PhoneVerificationSender {
  send(
    input: SendPhoneVerificationCodeInput,
  ): Promise<void>;
}