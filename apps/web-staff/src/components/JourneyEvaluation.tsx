import type {JourneyComparison,JourneyComparisonMetrics} from '../features/journey-ai-api';
const labels: Array<[keyof JourneyComparisonMetrics,string]> = [
 ['totalJourneyMinutes','Tổng thời gian hành trình còn lại (phút)'],['totalNonServiceMinutes','Thời gian ngoài thực hiện dịch vụ (phút)'],
 ['meanInitialWaitMinutes','Chờ trước bước đầu (phút)'],['maxJourneyMinutes','Hành trình dài nhất (phút)'],
 ['spanMinutes','Khoảng thời gian hoàn tất (phút)'],['objectiveValue','Giá trị hàm mục tiêu'],['constraintViolations','Vi phạm ràng buộc']
];
const fmt=(n:number|null|undefined)=>typeof n==='number'&&Number.isFinite(n)?n.toLocaleString('vi-VN',{maximumFractionDigits:4}):'—';
export function JourneyEvaluation({comparison:c}:{comparison:JourneyComparison}){
 const percent=c.totalJourneyReductionPercent;
 return <section className="rounded-xl border border-slate-200 p-4 space-y-3" aria-label="Đánh giá phương án AI">
  <h3 className="font-semibold">So sánh FCFS và CP-SAT</h3>
  <p className="text-sm text-slate-600">Cùng snapshot, tài nguyên và ràng buộc. Chỉ đo phần khám bổ sung còn lại, không phải thời gian thực tế hoặc toàn bộ lượt khám.</p>
  <div className="grid sm:grid-cols-2 gap-3"><div className="rounded-lg bg-slate-50 p-3">FCFS: <b>{c.fcfsStatus}</b><p className="text-sm">{fmt(c.fcfsRuntimeSeconds)} giây</p></div><div className="rounded-lg bg-slate-50 p-3">CP-SAT: <b>{c.cpSatStatus}</b><p className="text-sm">{fmt(c.cpSatRuntimeSeconds)} giây · Gap {fmt(c.relativeGapPercent)}%</p></div></div>
  {c.comparable&&typeof percent==='number'?<p className="font-semibold">{percent>0?'Giảm':percent<0?'Tăng':'Không thay đổi'} thời gian hành trình so với FCFS: {fmt(Math.abs(percent))}%.</p>:<p role="status" className="text-sm text-amber-800">Không đủ hai phương án hoàn chỉnh để tính tỷ lệ cải thiện. FCFS không xếp được không chứng minh bài toán vô nghiệm.</p>}
  <div className="overflow-x-auto"><table className="data-table"><thead><tr><th>Chỉ số</th><th>FCFS</th><th>CP-SAT</th></tr></thead><tbody>{labels.map(([k,l])=><tr key={k}><td>{l}</td><td>{fmt(c.fcfs?.[k])}</td><td>{fmt(c.cpSat?.[k])}</td></tr>)}</tbody></table></div>
  <details><summary className="cursor-pointer text-sm">Thông tin thực nghiệm</summary><p className="text-xs break-all mt-2">SHA-256: {c.scenarioSha256}</p><p className="text-xs">{c.objectiveDefinition}</p><p className="text-xs">OPTIMAL tối ưu theo mô hình; FEASIBLE chưa chứng minh tối ưu. Không tự đặt lịch.</p></details>
 </section>;
}
