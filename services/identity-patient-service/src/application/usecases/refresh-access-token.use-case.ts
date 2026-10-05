import { AccessTokenIssuer } from "../ports/access-token-issuer.js";
import { RefreshSessionRotationRepository } from "../ports/refresh-session-rotation.repository.js";
import { RefreshTokenGenerator } from "../ports/refresh-token-generator.js";
import { InvalidRefreshSessionError } from '../errors/invalid-refresh-session.error.js';




export interface RefreshAccessTokenOutput {
  account: {
    accountId: string;
    accountType: 'PATIENT' | 'STAFF';
  };
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  // Hai trường này chỉ dùng nội bộ giữa use case và HTTP controller.
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}

export class RefreshAccessTokenUseCase {
  constructor(
    private readonly sessions: RefreshSessionRotationRepository,
    private readonly refreshTokens: RefreshTokenGenerator,
    private readonly accessTokens: AccessTokenIssuer,
  ){}

  async execute(rawToken:unknown): Promise<RefreshAccessTokenOutput> {
    if(typeof rawToken !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(rawToken)) {
      throw new InvalidRefreshSessionError("Phiên đăng nhập không hợp lệ!");
    }

    const expectedTokenHash = this.refreshTokens.hash(rawToken);
    const current = await this.sessions.findActiveByTokenHash(expectedTokenHash);
    if(!current || current.expiresAt.getTime() <= Date.now()) {
      throw new InvalidRefreshSessionError("Phiên đăng nhập không tồn tại hoặc đã hết hạn!");
    }

    const nextRawToken = this.refreshTokens.generate();

    //Thực hiện ký trước: nếu issuer lỗi, refresh token hiện tại chưa bị thay thế.
    const access = await this.accessTokens.issue({
      accountId: current.accountId,
      accountType: current.accountType,
      tokenVersion: current.tokenVersion,
    });

    const rotated = await this.sessions.rotateIfActive({
      sessionId: current.sessionId,
      accountId: current.accountId,
      accountType: current.accountType,
      expectedTokenVersion: current.tokenVersion,
      expectedTokenHash: expectedTokenHash,

      nextTokenHash: nextRawToken.tokenHash
    })
    if(!rotated) {
      throw new InvalidRefreshSessionError("Phiên đăng nhập đã bị thay thế bởi một phiên khác!");
    }
    return {
      account: {
        accountId: current.accountId,
        accountType: current.accountType,
      },
      accessToken: access.accessToken,
      tokenType: 'Bearer',
      expiresIn: access.expiresIn,
      refreshToken: nextRawToken.rawToken,
      // Giữ hạn phiên gốc, không tự gia hạn thêm 7 ngày mỗi lần refresh.
      refreshTokenExpiresAt: current.expiresAt,
    };


  }


}