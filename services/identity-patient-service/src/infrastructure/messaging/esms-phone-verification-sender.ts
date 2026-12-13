import { PhoneVerificationSender, SendPhoneVerificationCodeInput } from "../../application/ports/phone-verification-sender.js";
export interface EsmsConfig {
    apiKey: string;
    secretKey: string;
    brandname: string;
    messageTemplate: string;
    isUnicode: string;
    sandbox?: '0'|'1';
}
const ESMS_ENDPOINT =
    'https://rest.esms.vn/MainService.svc/json/SendMultipleMessage_V4_post_json/';

export class EsmsPhoneVerificationSender implements PhoneVerificationSender {

    constructor(
        private readonly config: EsmsConfig
    ) {
        for (const [name, value] of Object.entries(config)) {
            if (!value.trim()) {
                throw new Error(`Thiếu cấu hình eSMS: ${name}`);
            }
        }
        if(config.sandbox!==undefined&&config.sandbox!=='0'&&config.sandbox!=='1')throw Error('INVALID_ESMS_SANDBOX');
        const placeholders = config.messageTemplate.match(/\{\{code\}\}/g) ?? [];
        if (placeholders.length !== 1) {
            throw new Error(
                'ESMS_MESSAGE_TEMPLATE phải chứa đúng một {{code}}',
            );
        }
        if (
            config.isUnicode !== '0' &&
            config.isUnicode !== '1'
        ) {
            throw new Error('ESMS_IS_UNICODE phải là 0 hoặc 1');
        }
    }

    async send(input: SendPhoneVerificationCodeInput): Promise<void> {
        const content = this.config.messageTemplate.replace('{{code}}', input.code);
        const res = await fetch(ESMS_ENDPOINT, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',

            },
            body: JSON.stringify({
                ApiKey: this.config.apiKey,
                SecretKey: this.config.secretKey,
                Brandname: this.config.brandname,

                Phone: input.phone,
                Content: content,
                SmsType: '2',
                IsUnicode: this.config.isUnicode,
                Sandbox: this.config.sandbox ?? '1',

                RequestId: input.challengeId,
            }),
            signal: AbortSignal.timeout(10_000),
        });
       
        if (!res.ok) {
            throw new Error('ESMS_HTTP_ERROR');
            
        }
        const result: unknown = await res.json();
        if (
            typeof result !== 'object' ||
            result === null ||
            !('CodeResult' in result) ||
            result.CodeResult !== '100'
        ) {
            throw new Error('ESMS_REQUEST_NOT_ACCEPTED');
        }
    }
}
