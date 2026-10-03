
export interface PasswordVerifier {
    verify(plainText: string, hashedPassword: string): Promise<boolean>
}