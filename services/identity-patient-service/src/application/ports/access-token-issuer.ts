
// Muốn payload của token chứa những thông tin gì
export interface AccessTokenSubject {
  accountId: string;
  accountType: 'PATIENT' | 'STAFF';
  tokenVersion: number;
}


export interface IssuedAccessToken {
  accessToken: string;
  expiresIn: number;
}

export interface AccessTokenIssuer {
  issue(subject: AccessTokenSubject): Promise<IssuedAccessToken>;
}