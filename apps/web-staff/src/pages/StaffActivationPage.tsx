import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft, ArrowRight, CheckCircle2, Eye, EyeOff, KeyRound,
  LoaderCircle, LockKeyhole, Phone, ShieldCheck, AlertCircle, RefreshCw,
} from 'lucide-react';
import { Brand } from '../components/Brand';
import {
  requestStaffActivation, verifyStaffActivation, staffActivationErrorMessage,
  staffActivationErrorCode, staffActivationRetryAfterSeconds,
  type StaffActivationReceipt,
} from '../features/staff-activation-api';

type Phase = 'REQUEST' | 'VERIFY' | 'SUCCESS';
const INPUT = 'h-[52px] w-full rounded-xl border border-[#dce9e9] bg-white px-4 text-[14px] text-[#163d49] outline-none focus:border-[#0c9791] focus:ring-[3px] focus:ring-[#dff5f2] disabled:bg-[#f7fafa] disabled:opacity-60';
const BUTTON = 'flex h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#087f80] px-4 text-sm font-bold text-white transition hover:bg-[#086d6f] disabled:cursor-not-allowed disabled:opacity-60';
const maskPhone = (phone: string) => `${phone.slice(0, 3)} •••• ${phone.slice(-3)}`;
const formatDuration = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
const RESEND_COOLDOWN_MS = 60_000; // S1: request_phone_minute = 1 request / 60s.


/** Public self-service flow. Never store OTP, passwords or challengeId in localStorage. */
export function StaffActivationPage() {
  const [phase, setPhase] = useState<Phase>('REQUEST');
  const [phone, setPhone] = useState('');
  const [receipt, setReceipt] = useState<StaffActivationReceipt | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [resendAfter, setResendAfter] = useState(0);
  const [invalidatedByServer, setInvalidatedByServer] = useState(false);

  // Update countdown while the verification form is visible; cleanup on unmount.
  useEffect(() => {
    if (phase !== 'VERIFY') return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [phase]);

  const secondsLeft = receipt
    ? Math.max(0, Math.ceil((Date.parse(receipt.expiresAt) - now) / 1000))
    : 0;
  const resendWait = Math.max(0, Math.ceil((resendAfter - now) / 1000));
  const expired = phase === 'VERIFY' && (secondsLeft === 0 || invalidatedByServer);

  async function sendOtp(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (pending) return;
    setError(null);
    const normalized = phone.trim();
    if (!/^0\d{9}$/.test(normalized)) {
      setError('Số điện thoại phải có 10 chữ số và bắt đầu bằng số 0.');
      return;
    }
    if (phase === 'VERIFY' && Date.now() < resendAfter) {
      const wait = Math.ceil((resendAfter - Date.now()) / 1000);
      setError(`Vui lòng đợi ${wait} giây trước khi yêu cầu mã tiếp theo.`);
      return;
    }
    setPending(true);
    const isResend = phase === 'VERIFY';
    try {
      // This S1 request endpoint invalidates earlier challenges for eligible accounts.
      // S1 deliberately returns a neutral 202 even for ineligible phone numbers.
      const next = await requestStaffActivation(normalized);
      const timestamp = Date.now();
      setNow(timestamp);
      setPhone(normalized);
      setReceipt(next);
      setCode('');
      setPassword('');
      setConfirmPassword('');
      setInvalidatedByServer(false);
      setResendAfter(timestamp + RESEND_COOLDOWN_MS);
      setPhase('VERIFY');
      setNotice(isResend
        ? 'Đã tiếp nhận yêu cầu mã mới. Nếu số điện thoại đủ điều kiện, mã mới thay thế mã trước đó.'
        : 'Đã tiếp nhận yêu cầu kích hoạt. Nếu số điện thoại đủ điều kiện, mã OTP sẽ được gửi.');
    } catch (e: unknown) {
      const errorCode = staffActivationErrorCode(e);
      if (errorCode === 'STAFF_ACTIVATION_RATE_LIMITED' || errorCode === 'TOO_MANY_REQUESTS') {
        const wait = staffActivationRetryAfterSeconds(e) ?? 60;
        setResendAfter(Date.now() + wait * 1000);
        setNow(Date.now());
      }
      setError(staffActivationErrorMessage(e));
    } finally {
      setPending(false);
    }
  }

  function changePhone() {
    if (pending) return;
    setPhase('REQUEST');
    setReceipt(null);
    setCode('');
    setPassword('');
    setConfirmPassword('');
    setError(null);
    setNotice(null);
    setInvalidatedByServer(false);
    // Do not clear resendAfter: the backend enforces its own per-phone rate limit.
  }

  const resendButton = (
    <button type="button" onClick={() => void sendOtp()}
      disabled={pending || resendWait > 0}
      className="inline-flex items-center gap-2 rounded-lg border border-[#a7d8d4] bg-white px-4 py-2.5 text-sm font-bold text-[#0b807e] hover:bg-[#ebf9f6] disabled:cursor-not-allowed disabled:opacity-55">
      {pending ? <LoaderCircle size={16} className="animate-spin" /> : <RefreshCw size={16} />}
      {pending ? 'Đang yêu cầu mã...' : resendWait > 0 ? `Gửi lại mã sau ${resendWait}s` : 'Gửi mã kích hoạt mới'}
    </button>
  );

  async function submitActivation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !receipt || invalidatedByServer) return;
    setError(null);
    if (!/^\d{6}$/.test(code)) {
      setError('OTP phải gồm chính xác 6 chữ số.');
      return;
    }
    if (Date.now() >= Date.parse(receipt.expiresAt)) {
      setNow(Date.now());
      setError('Mã kích hoạt đã hết hạn. Vui lòng gửi lại mã mới.');
      return;
    }
    if ([...password].length < 12 ||
        new TextEncoder().encode(password).length > 72 ||
        password.trim() === '' || password.includes('\0')) {
      setError('Mật khẩu cần ít nhất 12 ký tự, không quá 72 byte UTF-8 và không chứa NUL.');
      return;
    }
    if (confirmPassword !== password) {
      setError('Mật khẩu xác nhận không khớp.');
      return;
    }
    setPending(true);
    try {
      await verifyStaffActivation({
        challengeId: receipt.challengeId,
        code,
        newPassword: password,
      });
      setCode('');
      setPassword('');
      setConfirmPassword('');
      setReceipt(null);
      setNotice(null);
      setPhase('SUCCESS');
    } catch (e: unknown) {
      const errorCode = staffActivationErrorCode(e);
      if (errorCode === 'STAFF_ACTIVATION_INVALID_OR_EXPIRED' ||
          errorCode === 'STAFF_ACTIVATION_ATTEMPTS_EXHAUSTED') {
        setInvalidatedByServer(true);
        setCode('');
      }
      setError(staffActivationErrorMessage(e));
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#F4F8F8] px-3 py-5 text-[#17384c] sm:px-6 sm:py-9">
      <div className="mx-auto max-w-[880px] overflow-hidden rounded-[25px] border border-[#e1eeee] bg-white shadow-[0_18px_65px_rgba(25,79,84,.09)]">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#eaf2f2] px-6 py-5 sm:px-10">
          <Brand />
          <Link to="/login" className="inline-flex items-center gap-2 text-sm font-semibold text-[#087f80] hover:underline">
            <ArrowLeft size={16} /> Về đăng nhập
          </Link>
        </div>
        <div className="grid md:grid-cols-[0.74fr_1fr]">
          <aside className="bg-[#063B44] p-7 text-white sm:p-10">
            <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-semibold text-[#9de5d8]">
              <ShieldCheck size={15} /> XÁC MINH DANH TÍNH NHÂN VIÊN
            </span>
            <h1 className="mt-7 text-[30px] font-extrabold leading-tight tracking-[-.04em]">
              Kích hoạt tài khoản SHMS
            </h1>
            <p className="mt-4 text-sm leading-7 text-[#bad8dd]">
              Dành cho nhân viên đã được đơn vị cấp tài khoản nhưng chưa hoàn tất xác minh số điện thoại.
            </p>
            <ol className="mt-9 space-y-5 text-sm">
              <li className="flex items-start gap-3">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#137d7e] font-bold">1</span>
                <span><strong className="block">Yêu cầu OTP</strong><span className="mt-1 block text-[#bad8dd]">Sử dụng số điện thoại đã đăng ký tại S1.</span></span>
              </li>
              <li className="flex items-start gap-3">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#137d7e] font-bold">2</span>
                <span><strong className="block">Xác nhận và tạo mật khẩu</strong><span className="mt-1 block text-[#bad8dd]">Nhập OTP sáu chữ số và đặt mật khẩu mới.</span></span>
              </li>
              <li className="flex items-start gap-3">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#137d7e] font-bold">3</span>
                <span><strong className="block">Đăng nhập</strong><span className="mt-1 block text-[#bad8dd]">Dùng tài khoản đã kích hoạt trên Web Staff.</span></span>
              </li>
            </ol>
          </aside>
          <section className="flex flex-col justify-center p-6 sm:p-10">
            {phase === 'SUCCESS' ? (
              <div role="status" aria-live="polite" className="text-center">
                <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-[#e3f8f0] text-[#0d8e6c]"><CheckCircle2 size={35} /></span>
                <h2 className="mt-5 text-2xl font-extrabold">Kích hoạt thành công</h2>
                <p className="mt-3 text-sm leading-7 text-[#667e88]">Tài khoản nhân viên đã chuyển sang trạng thái hoạt động. Hãy đăng nhập bằng số điện thoại và mật khẩu vừa đặt.</p>
                <Link className={`${BUTTON} mt-7`} to="/login">Đi tới đăng nhập <ArrowRight size={17} /></Link>
              </div>
            ) : (
              <>
                <div className="mb-7">
                  <p className="text-[11px] font-bold uppercase tracking-[.12em] text-[#0c8885]">{phase === 'REQUEST' ? 'Bước 1 / 2' : 'Bước 2 / 2'}</p>
                  <h2 className="mt-2 text-2xl font-extrabold tracking-[-.04em]">
                    {phase === 'REQUEST' ? 'Nhận mã kích hoạt' : 'Xác minh OTP'}
                  </h2>
                  <p className="mt-2 text-sm leading-6 text-[#708690]">
                    {phase === 'REQUEST'
                      ? 'Nhập số điện thoại của tài khoản nhân viên đang chờ kích hoạt.'
                      : `Nếu tài khoản đủ điều kiện, OTP đã được yêu cầu gửi đến ${maskPhone(phone)}.`}
                  </p>
                </div>

                {error && (
                  <div role="alert" aria-live="polite" className="mb-5 flex gap-2 rounded-xl border border-[#f4d4d4] bg-[#fff5f5] p-3 text-sm text-[#a83e4b]">
                    <AlertCircle className="mt-0.5 shrink-0" size={18} />
                    <span>{error}</span>
                  </div>
                )}

                {notice && !error && phase === 'VERIFY' && !expired && (
                  <div role="status" aria-live="polite" className="mb-4 rounded-xl border border-[#bde4d9] bg-[#eefaf5] p-3 text-sm leading-6 text-[#166c5e]">
                    {notice}
                  </div>
                )}

                {phase === 'REQUEST' ? (
                  <form onSubmit={sendOtp} aria-busy={pending} className="space-y-5" noValidate>
                    <div>
                      <label htmlFor="activation-phone" className="mb-2 block text-sm font-bold">Số điện thoại <span className="text-red-500">*</span></label>
                      <div className="relative">
                        <Phone className="pointer-events-none absolute left-4 top-[17px] text-[#849ba4]" size={18} />
                        <input id="activation-phone" className={`${INPUT} pl-12`} type="tel" autoComplete="tel" inputMode="numeric" maxLength={10}
                          placeholder="0901234567" value={phone} onChange={e => { setPhone(e.target.value); setError(null); }} disabled={pending} required />
                      </div>
                    </div>
                    <p className="text-xs leading-6 text-[#718993]">Chức năng này không tạo nhân viên mới. Hồ sơ Staff phải được liên kết với một tài khoản đang chờ kích hoạt.</p>
                    <button type="submit" className={BUTTON} disabled={pending}>
                      {pending ? <><LoaderCircle className="animate-spin" size={18} /> Đang gửi...</> : <>Yêu cầu mã OTP <ArrowRight size={18} /></>}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={submitActivation} aria-busy={pending} className="space-y-4" noValidate>
                    {expired ? (
                      <div role="alert" className="rounded-xl border border-[#f0d5b0] bg-[#fff9ed] p-4">
                        <p className="text-sm font-bold text-[#895b1e]">Mã kích hoạt đã hết hạn hoặc không còn hợp lệ</p>
                        <p className="mt-1 mb-3 text-xs leading-6 text-[#856c46]">
                          Bạn có thể yêu cầu mã mới bằng đúng số điện thoại đã đăng ký. Mã trước đó không thể sử dụng nữa.
                        </p>
                        {resendButton}
                      </div>
                    ) : (
                      <div role="status" className="flex items-center justify-between rounded-xl border border-[#cce7e5] bg-[#f1faf9] px-4 py-3">
                        <span className="text-xs font-semibold text-[#476e71]">Thời gian hiệu lực còn lại</span>
                        <span className="font-mono text-sm font-bold tabular-nums text-[#0b807e]">{formatDuration(secondsLeft)}</span>
                      </div>
                    )}
                    <div>
                      <label htmlFor="activation-code" className="mb-2 block text-sm font-bold">Mã OTP 6 chữ số <span className="text-red-500">*</span></label>
                      <div className="relative">
                        <KeyRound className="pointer-events-none absolute left-4 top-[17px] text-[#849ba4]" size={18} />
                        <input id="activation-code" className={`${INPUT} pl-12 tracking-[.2em]`} type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
                          placeholder="••••••" value={code} onChange={e => { setCode(e.target.value.replace(/\D/g, '')); setError(null); }} disabled={pending || expired} required />
                      </div>
                      <p className="mt-1.5 text-xs text-[#718993]">Mã có hiệu lực tối đa 30 phút. Yêu cầu mã mới sẽ làm vô hiệu mã trước đó.</p>
                    </div>
                    <div>
                      <label htmlFor="activation-password" className="mb-2 block text-sm font-bold">Mật khẩu mới <span className="text-red-500">*</span></label>
                      <div className="relative">
                        <LockKeyhole className="pointer-events-none absolute left-4 top-[17px] text-[#849ba4]" size={18} />
                        <input id="activation-password" className={`${INPUT} pl-12 pr-12`} type={showPassword ? 'text' : 'password'} autoComplete="new-password"
                          value={password} onChange={e => { setPassword(e.target.value); setError(null); }} disabled={pending || expired} required />
                        <button type="button" aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} className="absolute right-3 top-3 p-2 text-[#63828d]" onClick={() => setShowPassword(v => !v)} disabled={pending}>
                          {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label htmlFor="activation-confirm" className="mb-2 block text-sm font-bold">Xác nhận mật khẩu <span className="text-red-500">*</span></label>
                      <input id="activation-confirm" className={INPUT} type={showPassword ? 'text' : 'password'} autoComplete="new-password"
                        value={confirmPassword} onChange={e => { setConfirmPassword(e.target.value); setError(null); }} disabled={pending || expired} required />
                      <p className="mt-1.5 text-xs text-[#718993]">Ít nhất 12 ký tự, không quá 72 byte UTF-8.</p>
                    </div>
                    <button type="submit" className={BUTTON} disabled={pending || expired}>
                      {pending ? <><LoaderCircle className="animate-spin" size={18} /> Đang xác minh...</> : <>Kích hoạt tài khoản <ShieldCheck size={18} /></>}
                    </button>
                    <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                      {!expired && resendButton}
                      <button type="button" className="font-semibold text-[#617d86] hover:underline" disabled={pending}
                        onClick={changePhone}>
                        Đổi số điện thoại
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}
          </section>
        </div>
        <footer className="border-t border-[#eaf1f1] px-6 py-4 text-center text-[11px] text-[#8aa0a8] sm:px-10">
          © {new Date().getFullYear()} SHMS · Kích hoạt tài khoản qua API Gateway và IAM S1
        </footer>
      </div>
    </main>
  );
}
