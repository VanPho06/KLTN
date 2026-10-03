export interface OtpProtector {
    hash(code:string,challengeId:string): string;
    verify(
        code:string,
        challengeId:string,
        expectedHash:string
    ):boolean;
}