// Domain-specific display only. API/filter values remain unchanged.
const labels:Record<string,string>={REQUESTED:'Đã chỉ định',ACCEPTED:'Đã tiếp nhận',IN_PROGRESS:'Đang thực hiện',RESULT_READY:'Có kết quả',RELEASED:'Đã công bố',CANCELLED:'Đã hủy',SUBMITTED:'Đã gửi chỉ định',PARTIALLY_COMPLETED:'Hoàn thành một phần',COMPLETED:'Hoàn thành',ACTIVE:'Đang hoạt động',INACTIVE:'Ngừng hoạt động'};
const payments:Record<string,string>={PENDING:'Chờ thanh toán',VERIFIED:'Đã xác minh thanh toán',NOT_REQUIRED:'Không yêu cầu thanh toán'};
export const diagnosticLabel=(s:string)=>Object.hasOwn(labels,s)?labels[s]:s;
export const diagnosticPaymentLabel=(s:string)=>Object.hasOwn(payments,s)?payments[s]:s;
