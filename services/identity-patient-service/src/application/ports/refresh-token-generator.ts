export interface GeneratedRefreshToken {
  rawToken: string;
  tokenHash: string;
}

export interface RefreshTokenGenerator {
  generate(): GeneratedRefreshToken;

  hash(rawToken: string): string;
}   