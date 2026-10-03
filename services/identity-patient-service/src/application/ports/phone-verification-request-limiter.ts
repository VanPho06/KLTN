export interface PhoneVerificationRequestLimiter {
  consumeIp(ip: string): Promise<void>;

  consumePhone(phone: string): Promise<void>;
}