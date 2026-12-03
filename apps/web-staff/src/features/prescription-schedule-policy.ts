// Only explicit fixed schedules are calculated. Legacy free text and special schedules remain manual.
export const fixedFrequency=(n:number)=>`${n} lần/ngày (lịch cố định)`;
export function fixedCount(frequency:string):number|null{const m=/^([1-9]|1[0-9]|2[0-4]) lần\/ngày \(lịch cố định\)$/.exec(frequency.trim());return m?Number(m[1]):null;}
const decimal=/^(0|[1-9]\d{0,8})(\.\d{1,6})?$/;
const scaled=(v:string):bigint|null=>{if(!decimal.test(v))return null;const [a,b='']=v.split('.');const n=BigInt(a!)*1000000n+BigInt(b.padEnd(6,'0'));return n>0n?n:null;};
export function fixedQuantity(dose:string,count:number,days:number,times:readonly string[]):string|null{
 const d=scaled(dose.trim());if(d===null||!Number.isInteger(count)||count<1||count>24||!Number.isInteger(days)||days<1||days>365||times.length!==count||new Set(times).size!==times.length||times.some(t=>!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)))return null;
 const q=d*BigInt(count)*BigInt(days);const whole=q/1000000n;if(whole>999999999n)return null;const rest=(q%1000000n).toString().padStart(6,'0').replace(/0+$/,'');return `${whole}${rest?'.'+rest:''}`;
}
export function rxScheduleError(item:{dose:string;frequency:string;durationDays:number;timesOfDay:readonly string[];prescribedQuantity:string}):string{
 const count=fixedCount(item.frequency);
 if(item.frequency.trim()==='Đặc biệt:')return 'Cần mô tả lịch sử dụng đặc biệt.';
 if(count===null){if(item.frequency.includes('(lịch cố định)'))return 'Tần suất cố định cần 1–24 lần/ngày.';return '';}
 const qty=fixedQuantity(item.dose,count,item.durationDays,item.timesOfDay);if(qty===null)return 'Kiểm tra liều, số ngày và số giờ dùng khớp tần suất (không trùng giờ).';
 if(scaled(qty)!==scaled(item.prescribedQuantity.trim()))return 'Tổng số lượng phải khớp liều × số lần/ngày × số ngày.';return '';
}

export function rxFormError(item:{dose:string;frequency:string;durationDays:number;timesOfDay:readonly string[];prescribedQuantity:string}):string{
 if(scaled(item.dose)===null)return 'Liều phải là số thập phân dương (tối đa 9 chữ số nguyên, 6 chữ số lẻ).';
 if(!item.frequency.trim()||item.frequency.trim()==='Đặc biệt:'||item.frequency.trim().length>200||/[\u0000-\u001f\u007f]/.test(item.frequency))return 'Nhập tần suất hoặc mô tả lịch đặc biệt.';
 if(!Number.isInteger(item.durationDays)||item.durationDays<1||item.durationDays>365)return 'Số ngày phải từ 1 đến 365.';
 if(item.timesOfDay.length>24||new Set(item.timesOfDay).size!==item.timesOfDay.length||item.timesOfDay.some(t=>!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)))return 'Giờ dùng cần định dạng HH:mm và không trùng.';
 const err=rxScheduleError(item);if(err)return err;
 if(scaled(item.prescribedQuantity)===null)return 'Tổng số lượng phải là số thập phân dương (tối đa 9 chữ số nguyên, 6 chữ số lẻ).';
 return '';
}
