// Presentation helpers: never used as authorization or clinical decision rules.
export const foldWorkspaceText=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[đĐ]/g,'d').toLowerCase().trim();
export const todayInVietnam=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const visits:Record<string,string>={CHECKED_IN:'Đã tiếp nhận',WAITING:'Chờ khám',IN_EXAMINATION:'Đang khám',WAITING_RESULTS:'Chờ kết quả',CLINICALLY_COMPLETED:'Hoàn tất lâm sàng',CLOSED:'Đã đóng',CANCELLED:'Đã hủy'};
export const visitStatusLabel=(s:string)=>Object.hasOwn(visits,s)?visits[s]:s;
const settle:Record<string,string>={WAITING_REFUND:'Chờ hoàn tiền',COMPLETED:'Đã xử lý tài chính',RECONCILIATION_REQUIRED:'Cần đối soát',PENDING:'Chờ xử lý',PENDING_BILLING:'Chờ đồng bộ thanh toán',NOT_REQUIRED:'Không cần hoàn tiền'};
export const settlementLabel=(s:string)=>Object.hasOwn(settle,s)?settle[s]:s;
export const validCancellationReason=(s:string)=>s.trim().length>=3&&s.trim().length<=500;
export const methodLabel=(s:string)=>({CASH:'Tiền mặt',BANK_TRANSFER:'Chuyển khoản',CARD:'Thẻ ngân hàng'} as Record<string,string>)[s]??s;
export const diagnosticNext=(status:string)=>({REQUESTED:'Chọn phòng đủ điều kiện và tiếp nhận tác vụ.',ACCEPTED:'Xác minh thanh toán (nếu có yêu cầu), sau đó bắt đầu thực hiện.',IN_PROGRESS:'Nhập kết quả, lưu nháp rồi hoàn thiện.',RESULT_READY:'Kiểm tra phiên bản kết quả đã hoàn thiện trước khi công bố.',RELEASED:'Kết quả đã công bố. Chỉ đính chính theo đúng quyền.',CANCELLED:'Tác vụ đã hủy. Không tiếp tục thực hiện.'} as Record<string,string>)[status]??'Kiểm tra trạng thái và quyền thao tác.';
export const sameWorkspaceVisit=(loadedId:string|null|undefined,requestedId:string)=>!!loadedId&&loadedId===requestedId.trim().toLowerCase();
export const nursingDraftConflict=(dirty:boolean,baseline:{visitId:string;version:number}|null,visitId:string,currentVersion:number|undefined)=>dirty&&!!baseline&&baseline.visitId===visitId&&currentVersion!==undefined&&baseline.version!==currentVersion;
