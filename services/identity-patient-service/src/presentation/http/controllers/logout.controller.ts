import { RequestHandler } from "express";
import { LogoutUseCase } from "../../../application/usecases/logout.use-case.js";

export class LogoutController {
    constructor(
        private readonly logoutUseCase: LogoutUseCase,
        private readonly secureCookies: boolean,
    ){}
    readonly logout: RequestHandler = async (req, res, next) => {
        const cookieName = this.secureCookies ? '__Host-shms_rt' : 'shms_rt';
        const cookies: unknown = req.cookies;
        const rawToken: unknown = typeof cookies === 'object' && cookies !== null && Object.hasOwn(cookies, cookieName)
            ? (cookies as Record<string, unknown>)[cookieName]
            : undefined;

        res.set('Cache-Control', 'no-store');

        try {
            await this.logoutUseCase.execute(rawToken);

            // Phải khớp Path/Domain và chính sách cookie đã dùng khi login/refresh.
            // Không truyền expires/maxAge; clearCookie tự đặt thời điểm hết hạn.
            res.clearCookie(cookieName, {
                httpOnly: true,
                secure: this.secureCookies,
                sameSite: 'lax',
                path: '/',
            });
            res.status(204).end();
        
        } catch (error: unknown) {
            // Giữ cookie nếu DB lỗi để người dùng có thể thử thu hồi lại.
            next(error);
        }
    }
}