export type UserAccountType = 'PATIENT' | 'STAFF' | 'SYSTEM';
export type UserAccountStatus = 'PENDING' | 'ACTIVE' | 'LOCKED' | 'DISABLED'



export interface UserAccountProps {
    id: string;
    passwordHash: string;
    type: UserAccountType;
    status: UserAccountStatus;
    tokenVersion: number;
    failedLoginCount: number;
    lockedUntil: Date | null;
    mustChangePassword?: boolean;
    temporaryPasswordExpiresAt?: Date | null;
}


export class UserAccount {
  constructor(private readonly props: UserAccountProps) {}

  get id(): string {
    return this.props.id;
  }

  get passwordHash(): string | null {
    return this.props.passwordHash;
  }

  get accountType(): UserAccountType {
    return this.props.type;
  }

  get mustChangePassword(): boolean { return this.props.mustChangePassword === true; }

  get tokenVersion(): number {
    return this.props.tokenVersion;
  }
  get failedLoginCount(): number {
    return this.props.failedLoginCount;
  }
  get lockedUntil(): Date | null {
    return this.props.lockedUntil;
  }
  get status():string{
    return this.props.status
  }


  canLoginWithPassword(now: Date = new Date()): boolean {
     if ( this.props.status !== 'ACTIVE' || this.props.type === 'SYSTEM' || this.props.passwordHash === null) {
      return false;
    }

    if (this.mustChangePassword && (this.props.type !== 'STAFF' || !(this.props.temporaryPasswordExpiresAt instanceof Date) || !(this.props.temporaryPasswordExpiresAt.getTime() > now.getTime()))) return false;
    return this.props.lockedUntil === null || this.props.lockedUntil.getTime() <= now.getTime();
  }
  canRequestPhoneVerification(): boolean {
  return (
    this.accountType === 'PATIENT' &&
    this.props.status === 'PENDING'
  );
}
}