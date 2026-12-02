export function foldCashierText(s: string) {return s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').replace(/Đ/g,'D').toLowerCase().trim();}
export const chargeGroups = [{id:'EXAM',label:'Phí khám'},{id:'DIAGNOSTIC',label:'Cận lâm sàng'},{id:'DRUG',label:'Thuốc'},{id:'OTHER',label:'Khoản khác'}] as const;
export function chargeGroup(source:string){return source==='EXAM'||source==='DIAGNOSTIC'||source==='DRUG'?source:'OTHER';}
export function isUnbilled(r:{status:string;invoiceId:string|null}){return r.status==='ACTIVE'&&r.invoiceId===null;}
export function cashierEventMessage(status:string,error:string|null){
 if(status==='PENDING')return 'S6 đã nhận chỉ định, đang chờ worker tạo khoản thu.';
 if(status==='PROCESSED')return 'S6 đã xử lý chỉ định tạo khoản thu.';
 if(status==='FAILED')switch(error){case 'PRICE_NOT_FOUND':return 'Thiếu giá hiệu lực tại thời điểm phát hành chỉ định. Kiểm tra tất cả dịch vụ bên dưới.';case 'PRICE_AMBIGUOUS':return 'Có nhiều giá cùng hiệu lực. Quản lý cần đối soát bảng giá.';case 'PRICE_SCAN_LIMIT':return 'Vượt giới hạn tra cứu bảng giá. Liên hệ quản trị.';case 'SOURCE_CONFLICT':return 'Dữ liệu nguồn xung đột; cần đối soát, không tạo khoản thu thủ công.';default:return 'Xử lý chỉ định thất bại. Liên hệ quản trị để kiểm tra.';}
 return 'Chưa xác định trạng thái đồng bộ.';
}
export function safeTotal(rows:readonly {amount:number}[]){let total=0;for(const row of rows){if(!Number.isSafeInteger(row.amount)||row.amount<0||!Number.isSafeInteger(total+row.amount))throw Error('Số tiền không hợp lệ');total+=row.amount;}return total;}
export async function loadVisitPages<T>(fetchPage:(page:number)=>Promise<{items:T[];hasMore:boolean}>, maxPages=20):Promise<T[]>{const rows:T[]=[];for(let page=1;page<=maxPages;page++){const r=await fetchPage(page);rows.push(...r.items);if(!r.hasMore)return rows;}throw Error('Dữ liệu vượt giới hạn tải đầy đủ; không sử dụng tổng tiền không đầy đủ.');}
