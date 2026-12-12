// [WEB-STAFF-LOGIN: ADD] Browser -> API Gateway -> IAM (never call IAM directly).
import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';

export type IdentifierType = 'EMAIL' | 'PHONE';
export interface StaffAccount {
  accountId: string;
  accountType: 'STAFF';
}
interface AuthResponse {
  account: { accountId: string; accountType: 'PATIENT' | 'STAFF' };
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}
export interface Credentials {
  identifier: { type: IdentifierType; value: string };
  password: string;
}
export class StaffOnlyError extends Error {
  constructor() { super('Đây là cổng dành cho nhân viên. Vui lòng sử dụng tài khoản STAFF.'); this.name='StaffOnlyError'; }
}
class InvalidAuthResponseError extends Error {
  constructor() { super('Phản hồi xác thực từ API Gateway không đúng định dạng.'); }
}
const isObject=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v);
function parseAuthResponse(v:unknown):AuthResponse {
  if(!isObject(v)||!isObject(v.account)||
    typeof v.account.accountId!=='string'||!/^[0-9a-f]{24}$/i.test(v.account.accountId)||
    !['STAFF','PATIENT'].includes(String(v.account.accountType))||
    typeof v.accessToken!=='string'||v.accessToken.length>8192||
    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v.accessToken)||
    v.tokenType!=='Bearer'||typeof v.expiresIn!=='number'||
    !Number.isSafeInteger(v.expiresIn)||v.expiresIn<=0)throw new InvalidAuthResponseError();
  return {
    account: {accountId:v.account.accountId,accountType:v.account.accountType as 'STAFF'|'PATIENT'},
    accessToken:v.accessToken,tokenType:'Bearer',expiresIn:v.expiresIn,
  };
}

const gatewayUrl=import.meta.env.VITE_API_BASE_URL?.trim()||'http://localhost:3000';
// Example: /auth or /api/v1/auth, matching API Gateway mapping.
const authBase='/auth';
if(!authBase.startsWith('/')||authBase.includes('://'))throw new Error('REACT_APP_AUTH_BASE_PATH phải là path tương đối');
const paths={
  login:`${authBase}/login`,
  refresh:`${authBase}/refresh`,
  logout:`${authBase}/logout`,
  me:`${authBase}/me`,
};
const gateway=axios.create({baseURL:gatewayUrl,timeout:20000,withCredentials:true,
  headers:{'Content-Type':'application/json','Accept':'application/json'}});
export const authenticatedGateway=axios.create({baseURL:gatewayUrl,timeout:20000,withCredentials:true});
let accessToken:string|null=null;
function setAccessToken(token:string|null){accessToken=token;}
export function getAccessToken(){return accessToken;}
async function verifyStaff(raw:unknown):Promise<StaffAccount> {
  const d=parseAuthResponse(raw);
  if(d.account.accountType!=='STAFF'){
    // Login to IAM is shared with PATIENT; revoke the mistakenly established session.
    try{await gateway.post(paths.logout,{});}catch{/* Do not accept PATIENT session even if logout is unavailable. */}
    setAccessToken(null);
    throw new StaffOnlyError();
  }
  setAccessToken(d.accessToken);
  return {accountId:d.account.accountId,accountType:'STAFF'};
}
export function isPasswordChangeRequired(error:unknown):boolean {
  return axios.isAxiosError(error)&&error.response?.status===409&&error.response.data?.error?.code==='PASSWORD_CHANGE_REQUIRED';
}
export async function completeRequiredPasswordChange(identifier:Credentials['identifier'],currentPassword:string,newPassword:string){
  await gateway.post('/auth/password-change-required/complete',{identifier,currentPassword,newPassword});
  setAccessToken(null);
}
export async function changeOwnPassword(currentPassword:string,newPassword:string){
  await authenticatedGateway.post('/auth/me/change-password',{currentPassword,newPassword});
  setAccessToken(null);
  window.dispatchEvent(new Event('shms:auth-expired'));
}
export async function loginStaff(credentials:Credentials):Promise<StaffAccount> {
  const response=await gateway.post<unknown>(paths.login,{
    identifier:{type:credentials.identifier.type,value:credentials.identifier.value.trim()},
    password:credentials.password,
    deviceName:'SHMS Web Staff',
  });
  return verifyStaff(response.data);
}
let refreshInFlight:Promise<StaffAccount>|null=null;
export function refreshStaffSession():Promise<StaffAccount> {
  if(refreshInFlight)return refreshInFlight;
  refreshInFlight=(async()=>{
    try{
      const response=await gateway.post<unknown>(paths.refresh,{});
      return await verifyStaff(response.data);
    }catch(error){setAccessToken(null);throw error;}
  })().finally(()=>{refreshInFlight=null;});
  return refreshInFlight;
}
export async function logoutStaff():Promise<void> {
  // Only clear local state after backend revoked the HttpOnly refresh cookie.
  await gateway.post(paths.logout,{});
  setAccessToken(null);
}

// Private API client is ready for future staff screens.
authenticatedGateway.interceptors.request.use(config=>{
  if(accessToken)config.headers.set('Authorization',`Bearer ${accessToken}`);
  return config;
});
authenticatedGateway.interceptors.response.use(
  response=>response,
  async(error:unknown)=>{
    if(!axios.isAxiosError(error))return Promise.reject(error);
    const request=error.config as (InternalAxiosRequestConfig&{_shmsRetried?:boolean})|undefined;
    if(error.response?.status!==401||!request||request._shmsRetried)return Promise.reject(error);
    request._shmsRetried=true;
    try {
      await refreshStaffSession();
      if(!accessToken)throw new Error('Session not available');
      request.headers.set('Authorization',`Bearer ${accessToken}`);
      return authenticatedGateway(request);
    } catch(refreshError) {
      setAccessToken(null);
      window.dispatchEvent(new Event('shms:auth-expired'));
      return Promise.reject(refreshError);
    }
  },
);

export function readableAuthError(error:unknown):string {
  if(error instanceof StaffOnlyError || error instanceof InvalidAuthResponseError)return error.message;
  if(axios.isAxiosError(error)){
    if(!error.response)return 'Không thể kết nối API Gateway. Kiểm tra Gateway hoặc kết nối mạng.';
    const body:unknown=error.response.data;
    const code=isObject(body)&&isObject(body.error)?body.error.code:undefined;
    if(code==='INVALID_CREDENTIALS')return 'Email/số điện thoại hoặc mật khẩu không chính xác.';
    if(code==='TOO_MANY_REQUESTS')return 'Bạn thử đăng nhập quá nhiều lần. Vui lòng đợi rồi thử lại.';
    if(code==='ORIGIN_NOT_ALLOWED')return 'Địa chỉ Web Staff chưa được IAM cho phép (AUTH_ALLOWED_ORIGINS).';
    if(code==='VALIDATION_ERROR')return 'Thông tin đăng nhập chưa đúng định dạng yêu cầu.';
    if(code==='INVALID_REFRESH_SESSION')return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
    if(error.response.status>=500)return 'Máy chủ đang bận hoặc IAM chưa sẵn sàng. Vui lòng thử lại sau.';
    if(error.response.status===404)return 'Không tìm thấy endpoint đăng nhập trên API Gateway. Kiểm tra cấu hình route.';
    if(error.response.status===401)return 'Phiên đăng nhập không hợp lệ hoặc thông tin đăng nhập không chính xác.';
  }
  return 'Không thể hoàn tất yêu cầu. Vui lòng thử lại.';
}
