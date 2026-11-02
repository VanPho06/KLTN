import type { PrescriptionPrintData } from '../../../application/ports/prescription-print.port.js';

const DOCUMENT_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
export const PRINT_HTML_CSP = `${DOCUMENT_CSP}; frame-ancestors 'none'; sandbox allow-modals`;

// Every value from storage is text, never trusted HTML, CSS, a URL or a script.
function escapeHtml(value: string | number): string {
  return String(value).replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function localTime(iso: string, timeZone: string): string {
  const format = (zone: string) =>
    new Intl.DateTimeFormat('vi-VN', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'short',
    }).format(new Date(iso));
  try {
    return format(timeZone);
  } catch {
    return format('UTC');
  }
}

export function renderPrescriptionPrintHtml(data: PrescriptionPrintData): string {
  const h = escapeHtml;
  const revoked = data.status === 'REVOKED';
  const status = revoked ? 'ĐÃ HỦY · CHỈ XEM LỊCH SỬ' : 'NỘI DUNG ĐÃ KÝ';
  const revocation = data.revocation
    ? `<section class="revocation" aria-label="Thông tin hủy">
    <strong>Toa đã hủy — không sử dụng để cấp thuốc.</strong>
    <p>Thời điểm hủy: ${h(localTime(data.revocation.revokedAt, data.timeZone))}</p>
    <p>Lý do: ${h(data.revocation.reason)}</p>
  </section>`
    : '';
  const replacement = data.replacement
    ? `<section class="note">
    <strong>Toa thay thế</strong><p>Thay cho toa ID: <span class="mono">${h(data.replacement.sourcePrescriptionId)}</span></p>
    <p>Lý do lập toa mới: ${h(data.replacement.reason)}</p>
  </section>`
    : '';
  const diagnoses = data.diagnoses
    .map(
      (d) => `<li><span class="label">${d.type === 'PRIMARY' ? 'Chính' : 'Kèm theo'}</span>
    ${d.code === null ? '' : `<span class="mono">${h(d.code)}</span> · `}${h(d.text)}</li>`,
    )
    .join('');
  const rows = data.items
    .map(
      (item) => `<tr>
    <td class="number">${h(item.lineNumber)}</td>
    <td><strong class="drug">${h(item.displayName)}</strong>
      <p class="muted">${h(item.strength)} · ${h(item.dosageForm)} · ${h(item.route)}</p>
      <p class="muted small">Mã thuốc: ${h(item.drugCode)}</p>
      <p><b>Liều:</b> ${h(item.dose)} ${h(item.doseUnit)} · <b>Tần suất:</b> ${h(item.frequency)}</p>
      <p><b>Thời gian dùng:</b> ${h(item.durationDays)} ngày${item.timesOfDay.length ? ` · <b>Giờ dùng:</b> ${h(item.timesOfDay.join(', '))}` : ''}</p>
      <p class="instruction"><b>Hướng dẫn:</b> ${h(item.instruction)}</p>
    </td>
    <td class="quantity"><strong>${h(item.prescribedQuantity)}</strong><span>${h(item.unit)}</span></td>
  </tr>`,
    )
    .join('');
  return `<!doctype html>
<html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${h(DOCUMENT_CSP)}">
<meta name="referrer" content="no-referrer">
<title>${h(data.prescriptionNo)} — Bản xem toa thuốc SHMS</title>
<style>
*{box-sizing:border-box}html{color:#182b3b;background:#edf2f5;font:15px/1.5 Arial,"DejaVu Sans",sans-serif}
body{margin:0;padding:32px 16px}main{max-width:840px;margin:auto;background:white;border:1px solid #dbe4e9;border-radius:14px;padding:38px;box-shadow:0 8px 28px #1232}
p{margin:4px 0;overflow-wrap:anywhere}h1{font-size:29px;line-height:1.15;letter-spacing:-.7px;margin:5px 0 9px}h2{font-size:14px;text-transform:uppercase;letter-spacing:.7px;margin:0 0 10px}
.top{display:flex;justify-content:space-between;gap:20px;align-items:flex-start}.brand{font-weight:800;letter-spacing:3px;color:#087a78;font-size:15px}.reference{text-align:right;max-width:46%}.mono{font-family:Consolas,"DejaVu Sans Mono",monospace;font-size:12px;overflow-wrap:anywhere}.muted{color:#526676}.small{font-size:12px}
.badge{display:inline-block;border:1px solid #0d7674;background:#effaf7;color:#075450;border-radius:5px;font-weight:700;font-size:12px;padding:5px 9px}.revoked .badge{border-color:#ab2727;background:#fff1f1;color:#8d1d1d}
.notice{border-left:4px solid #ce8b21;background:#fff9ed;padding:11px 14px;margin:22px 0;font-size:13px;color:#674610}.notice strong{display:block}.patient{display:grid;grid-template-columns:2fr 1fr;gap:16px;background:#f4f7f9;border-radius:8px;padding:16px;margin-bottom:22px}.patient strong{display:block;font-size:18px;overflow-wrap:anywhere}.label{font-size:12px;color:#526676}
section{margin:18px 0}.diagnoses{padding-left:22px;margin:0}.diagnoses li{padding:2px 0;overflow-wrap:anywhere}.diagnoses .label{display:inline-block;min-width:65px}
table{width:100%;border-collapse:collapse;table-layout:fixed}caption{text-align:left;font-size:14px;font-weight:700;margin:0 0 10px}th{background:#edf5f6;color:#28515b;font-size:12px;text-align:left;padding:10px;border-bottom:1px solid #cddde1}td{vertical-align:top;padding:15px 10px;border-bottom:1px solid #dbe4e9;overflow-wrap:anywhere}col.n{width:7%}col.q{width:17%}.number{color:#52717c;font-weight:700}.drug{font-size:16px}.quantity{text-align:right}.quantity strong{display:block;font-size:20px}.quantity span{font-size:13px}.instruction{margin-top:8px}.repeat-status{background:white;font-size:11px;color:#526676;padding:5px 0}.revoked .repeat-status{color:#8d1d1d;font-weight:700}
.revocation{border:2px solid #b52b2b;background:#fff7f7;color:#8d1d1d;padding:12px 14px;border-radius:5px}.note{border:1px solid #dbe4e9;padding:12px 14px;border-radius:5px;font-size:13px}.signature{border-top:2px solid #087a78;padding-top:14px;margin-top:24px}.signature .mono{font-size:11px}.references{display:grid;grid-template-columns:1fr 1fr;gap:10px 18px;margin-top:18px;font-size:12px}.references .mono{display:block}.footer{border-top:1px solid #dbe4e9;margin-top:22px;padding-top:12px;font-size:11px;color:#526676}.screen-help{max-width:840px;margin:14px auto 0;font-size:13px;color:#526676;text-align:center}
@media(max-width:600px){body{padding:10px}main{padding:20px}.top{display:block}.reference{text-align:left;max-width:none;margin-top:12px}.patient,.references{grid-template-columns:1fr}h1{font-size:25px}td{padding:12px 6px}.drug{font-size:14px}col.n{width:9%}col.q{width:19%}}
@page{size:A4;margin:14mm}
@media print{html{background:white;font-size:10pt}body{padding:0}main{max-width:none;padding:0;border:0;border-radius:0;box-shadow:none}.screen-help{display:none}h1{font-size:22pt}.notice,.patient,.revocation,.note,.signature,.references{break-inside:avoid}thead{display:table-header-group}tr{break-inside:avoid}td{padding:10px 7px}th{padding:7px}.drug{font-size:11pt}.quantity strong{font-size:13pt}.top{display:flex}.reference{text-align:right;max-width:46%;margin-top:0}.patient{grid-template-columns:2fr 1fr}.references{grid-template-columns:1fr 1fr}.repeat-status{color:#000}.revoked .repeat-status{color:#000}.notice,.revocation{border-color:#333}.notice{margin:12px 0;padding:8px 11px;font-size:9pt}.patient{padding:10px;margin-bottom:12px}.patient strong{font-size:14pt}section{margin:10px 0}h2{margin-bottom:6px;font-size:10pt}.revocation,.note{padding:9px 11px;font-size:9pt}.signature{margin-top:14px;padding-top:10px}.references{margin-top:12px;gap:8px 15px;font-size:8pt}.footer{margin-top:10px;padding-top:8px;font-size:8pt}p{orphans:2;widows:2}}
</style></head><body class="${revoked ? 'revoked' : 'signed'}"><main>
<header class="top"><div><div class="brand">SHMS / CLINICAL</div><h1>Bản xem toa thuốc</h1><span class="badge">${status}</span></div>
<div class="reference"><span class="label">Mã toa</span><p class="mono">${h(data.prescriptionNo)}</p><p class="small muted">Phiên bản ${h(data.version)}</p></div></header>
<div class="notice"><strong>BẢN NỘI BỘ · CHƯA PHÁT HÀNH · KHÔNG DÙNG CẤP THUỐC</strong>
${data.demoOnly ? 'DỮ LIỆU DEMO — chỉ dùng kiểm thử chức năng. ' : ''}Mẫu hiện chưa có đầy đủ thông tin đơn vị và người kê đơn để phát hành.</div>
${revocation}
<div class="patient"><div><span class="label">Người bệnh — thông tin tại lúc ký</span><strong>${h(data.patient.fullName)}</strong></div><div><span class="label">Mã người bệnh</span><strong>${h(data.patient.patientCode)}</strong></div></div>
<section><h2>Chẩn đoán tại lúc ký</h2><ul class="diagnoses">${diagnoses}</ul></section>
${replacement}
<table><caption>Danh sách thuốc và hướng dẫn đã lưu</caption><colgroup><col class="n"><col><col class="q"></colgroup>
<thead><tr><th class="repeat-status" colspan="3">${status} · BẢN NỘI BỘ, KHÔNG DÙNG CẤP THUỐC · ${h(data.prescriptionNo)}</th></tr><tr><th scope="col">STT</th><th scope="col">Thuốc / cách dùng</th><th scope="col">Số lượng kê</th></tr></thead><tbody>${rows}</tbody></table>
<section class="signature"><h2>Dấu mốc ký trong hệ thống</h2><p>Thời điểm ký: <b>${h(localTime(data.signature.signedAt, data.timeZone))}</b></p>
<p>Mã nhân viên ký: <span class="mono">${h(data.signature.signedBy)}</span></p>
<p class="small muted">Thông tin này ghi nhận thao tác ký ứng dụng; không phải chứng thư chữ ký số.</p>
<p class="small">Mã kiểm tra nội dung: <span class="mono">${h(data.signature.contentHash)}</span></p></section>
<div class="references"><div>Cơ sở (ID)<span class="mono">${h(data.facilityId)}</span></div><div>Lượt khám (ID)<span class="mono">${h(data.visitId)}</span></div></div>
<footer class="footer"><p>Xuất bản xem: ${h(localTime(data.generatedAt, data.timeZone))} · Trạng thái được đọc tại lần xuất này.</p><p>Bản đã tải hoặc in không tự cập nhật khi toa thay đổi. Kiểm tra trạng thái mới nhất trong hệ thống.</p></footer>
</main><p class="screen-help">Nhấn Ctrl + P để xem bản in A4 hoặc chọn “Save as PDF”.</p></body></html>`;
}
