"""SHMS AI Scheduling — EDA based on immutable raw snapshot (read-only).

- Input:  data/raw/<snapshot>/{S1,S2,S4}/*.jsonl, manifest.json
- Output: data/reports/<snapshot>_deep_eda/{summary.json, CSV, PNG}
- NO MongoDB connection; never modifies raw JSONL or operational databases.

Designed for the SHMS Phase6 Data Dictionary Microservices v2.0 demo_001 snapshot.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

try:
    import pandas as pd
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
except ImportError as ex:
    raise SystemExit(f'Thiếu thư viện EDA: {ex}. Chạy: .\\.venv\\Scripts\\python.exe -m pip install -r requirements-eda.txt')

LOCAL_TZ = ZoneInfo('Asia/Ho_Chi_Minh')


def bson_value(v):
    if isinstance(v, dict) and '$oid' in v:
        return v['$oid']
    if isinstance(v, dict) and '$numberInt' in v:
        return int(v['$numberInt'])
    if isinstance(v, dict) and '$numberLong' in v:
        return int(v['$numberLong'])
    return v


def utc_datetime(v):
    """Support PyMongo canonical EJSON dates as well as relaxed EJSON."""
    if v is None:
        return pd.NaT
    if isinstance(v, dict) and '$date' in v:
        v = v['$date']
    if isinstance(v, dict) and '$numberLong' in v:
        return pd.to_datetime(int(v['$numberLong']), unit='ms', utc=True, errors='coerce')
    if isinstance(v, (int, float)):
        return pd.to_datetime(v, unit='ms', utc=True, errors='coerce')
    if isinstance(v, str):
        return pd.to_datetime(v, utc=True, errors='coerce')
    return pd.NaT


def to_id(v):
    v = bson_value(v)
    return str(v) if v is not None else None


def minutes(later, earlier):
    a = utc_datetime(later)
    b = utc_datetime(earlier)
    if pd.isna(a) or pd.isna(b):
        return None
    return round((a - b).total_seconds() / 60, 3)


def numeric_summary(values):
    nums = pd.to_numeric(pd.Series(values, dtype='float64'), errors='coerce').dropna()
    if nums.empty:
        return {'count': 0, 'mean': None, 'median': None, 'p90': None, 'min': None, 'max': None, 'negativeCount': 0}
    return {
        'count': int(len(nums)), 'mean': round(float(nums.mean()), 2),
        'median': round(float(nums.median()), 2),
        'p90': round(float(nums.quantile(.90)), 2),
        'min': round(float(nums.min()), 2), 'max': round(float(nums.max()), 2),
        'negativeCount': int((nums < 0).sum()),
    }


def write_csv(path, rows, columns):
    pd.DataFrame(rows, columns=columns).to_csv(path, index=False, encoding='utf-8-sig')


def require_snapshot_name(name):
    if not name or len(name) > 64 or not all(c.isalnum() or c in '-_' for c in name):
        raise SystemExit('Tên snapshot chỉ cho phép chữ, số, dấu _ và - (tối đa 64 ký tự).')


def load_raw(base):
    manifest_path = base / 'manifest.json'
    if not manifest_path.exists():
        raise SystemExit(f'Không tìm thấy: {manifest_path}')
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    data = {}
    summary = {}
    issues = []
    for meta in manifest.get('files', []):
        rel = meta['path']
        # Defensive protection against malformed manifests and path traversal.
        file_path = (base / rel).resolve()
        if not file_path.is_relative_to(base.resolve()):
            raise SystemExit(f'Đường dẫn không an toàn trong manifest: {rel}')
        if not file_path.exists():
            issues.append(f'Missing file: {rel}')
            continue
        raw = file_path.read_bytes()
        if hashlib.sha256(raw).hexdigest() != meta['sha256']:
            issues.append(f'SHA-256 mismatch: {rel}')
            continue
        docs = [json.loads(line) for line in raw.decode('utf-8').splitlines() if line.strip()]
        if len(docs) != meta['count']:
            issues.append(f'Row count mismatch: {rel}')
            continue
        data[rel] = docs
        ids = [to_id(d.get('_id')) for d in docs]
        all_keys = set().union(*(set(d) for d in docs)) if docs else set()
        field_quality = []
        for key in sorted(all_keys):
            missing = sum(key not in d for d in docs)
            nulls = sum(key in d and d[key] is None for d in docs)
            if missing or nulls:
                field_quality.append({'field': key, 'missingCount': missing, 'nullCount': nulls})
        summary[rel] = {
            'rows': len(docs), 'uniqueIds': len(set(ids)),
            'duplicateOrMissingIdCount': len(ids) - len(set(ids)) + sum(x is None for x in ids),
            'fieldsWithMissingOrNull': field_quality,
        }
    if issues:
        raise SystemExit('Snapshot không hợp lệ, dừng EDA trước khi dùng dữ liệu:\n' + '\n'.join(issues))
    return manifest, data, summary


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--snapshot', required=True)
    args = parser.parse_args()
    require_snapshot_name(args.snapshot)
    root = Path(__file__).resolve().parents[1]
    base = root / 'data' / 'raw' / args.snapshot
    if not base.exists():
        raise SystemExit(f'Snapshot không tồn tại: {base}')
    manifest, data, quality = load_raw(base)
    out = root / 'data' / 'reports' / f'{args.snapshot}_deep_eda'
    out.mkdir(parents=True, exist_ok=True)

    appointments = data.get('S2/appointments.jsonl', [])
    slots = data.get('S2/appointment_slots.jsonl', [])
    queue = data.get('S2/queue_entries.jsonl', [])
    visits = data.get('S2/visits.jsonl', [])
    orders = data.get('S4/diagnostic_orders.jsonl', [])
    tasks = data.get('S4/diagnostic_tasks.jsonl', [])
    results = data.get('S4/diagnostic_results.jsonl', [])
    service_catalogs = data.get('S2/service_catalogs.jsonl', [])

    # 1) No-show analysis: historical terminal states only, no patient identifiers exported.
    appt_counts = dict(Counter(a.get('status', 'UNKNOWN') for a in appointments))
    appt_rows = []
    for a in appointments:
        scheduled = utc_datetime(a.get('startAt'))
        created = utc_datetime(a.get('createdAt'))
        local = scheduled.tz_convert(LOCAL_TZ) if not pd.isna(scheduled) else None
        appt_rows.append({
            'status': a.get('status'), 'source': a.get('source'),
            'hour': local.hour if local is not None else None,
            'weekday': local.weekday() if local is not None else None,
            'leadTimeDays': ((scheduled-created).total_seconds()/86400)
            if not pd.isna(scheduled) and not pd.isna(created) else None,
        })
    a_df = pd.DataFrame(appt_rows)
    labeled = a_df[a_df.status.isin(['COMPLETED','NO_SHOW'])].copy()
    labeled['label'] = (labeled.status == 'NO_SHOW').astype(int)
    no_show_stats = {
        'labeledRows': int(len(labeled)),
        'noShows': int(labeled.label.sum()),
        'rate': round(float(labeled.label.mean()), 4) if len(labeled) else None,
        'excludedStatusCounts': {k:v for k,v in appt_counts.items() if k not in {'COMPLETED','NO_SHOW'}},
        'leadTimeDays': numeric_summary(a_df.leadTimeDays),
    }
    hourly_rates = []
    source_rates = []
    if not labeled.empty:
        for hour, g in labeled.groupby('hour', dropna=False):
            hourly_rates.append({'hourLocal': int(hour), 'eligible': int(len(g)),
                                 'noShow': int(g.label.sum()), 'rate': round(float(g.label.mean()),4)})
        for source, g in labeled.groupby('source', dropna=False):
            source_rates.append({'source': str(source), 'eligible': int(len(g)),
                                 'noShow': int(g.label.sum()), 'rate': round(float(g.label.mean()),4)})
    write_csv(out/'no_show_by_hour.csv', hourly_rates, ['hourLocal','eligible','noShow','rate'])
    write_csv(out/'no_show_by_source.csv', source_rates, ['source','eligible','noShow','rate'])

    # 2) Queue: queue-level visit timing. Do not infer service type directly from queueId.
    q_rows = []
    for q in queue:
        q_rows.append({
            'queueId': q.get('queueId', 'UNKNOWN'),
            'arrivalToCallMin': minutes(q.get('calledAt'),q.get('checkedInAt')),
            'arrivalToStartMin': minutes(q.get('inServiceAt'),q.get('checkedInAt')),
            'startToFinishMin': minutes(q.get('completedAt'),q.get('inServiceAt')),
        })
    q_df = pd.DataFrame(q_rows)
    q_summary = {}
    for key in ['arrivalToCallMin','arrivalToStartMin','startToFinishMin']:
        q_summary[key] = numeric_summary(q_df[key] if not q_df.empty else [])
    q_group = []
    if not q_df.empty:
        for queue_id,g in q_df.groupby('queueId'):
            row = {'queueId': queue_id,'count':len(g)}
            for key in ['arrivalToStartMin','startToFinishMin']:
                row[key+'Mean'] = numeric_summary(g[key])['mean']
                row[key+'P90'] = numeric_summary(g[key])['p90']
            q_group.append(row)
    write_csv(out/'queue_by_queueid.csv', q_group,
              ['queueId','count','arrivalToStartMinMean','arrivalToStartMinP90','startToFinishMinMean','startToFinishMinP90'])

    # 3) Diagnostics: task acceptance is NOT actual machine-service start.
    result_by_task = {to_id(r.get('taskId')):r for r in results}
    service_by_id = {to_id(s.get('_id')): s.get('serviceCode', 'UNKNOWN') for s in service_catalogs}
    order_item_to_service = {}
    for o in orders:
        order_id = to_id(o.get('_id'))
        for item in o.get('items', []):
            order_item_to_service[(order_id,item.get('itemId'))] = service_by_id.get(to_id(item.get('serviceId')),'UNKNOWN')
    diag_rows = []
    for t in tasks:
        related = result_by_task.get(to_id(t.get('_id')),{})
        diag_rows.append({
            'serviceCode': order_item_to_service.get((to_id(t.get('orderId')),t.get('orderItemId')),'UNKNOWN'),
            'requestToAcceptMin': minutes(t.get('acceptedAt'),t.get('createdAt')),
            'acceptToPerformedMin': minutes(t.get('performedAt'),t.get('acceptedAt')),
            'performedToReleasedMin': minutes(related.get('releasedAt'),t.get('performedAt')),
            'requestToReleasedMin': minutes(related.get('releasedAt'),t.get('createdAt')),
            'hasReleasedResult': bool(related.get('releasedAt')),
        })
    d_df = pd.DataFrame(diag_rows)
    diag_summary = {key:numeric_summary(d_df[key] if not d_df.empty else [])
                    for key in ['requestToAcceptMin','acceptToPerformedMin','performedToReleasedMin','requestToReleasedMin']}
    diag_summary['tasksWithoutReleasedResult'] = sum(not row['hasReleasedResult'] for row in diag_rows)
    diag_group = []
    if not d_df.empty:
        for svc,g in d_df.groupby('serviceCode'):
            diag_group.append({'serviceCode':svc,'count':int(len(g)),
                'requestToReleasedMean':numeric_summary(g['requestToReleasedMin'])['mean'],
                'performedToReleasedMean':numeric_summary(g['performedToReleasedMin'])['mean']})
    write_csv(out/'diagnostics_by_service.csv',diag_group,
              ['serviceCode','count','requestToReleasedMean','performedToReleasedMean'])

    # 4) Simple completeness/scheduling-readiness checks.
    visit_rows=[]
    for v in visits:
        rec=v.get('reception') or {}
        visit_rows.append(minutes(v.get('clinicallyCompletedAt'),rec.get('checkedInAt')))
    existing_slot_ids = {to_id(s.get('_id')) for s in slots}
    existing_visits = {to_id(v.get('_id')) for v in visits}
    existing_orders = {to_id(o.get('_id')) for o in orders}
    existing_task_ids = {to_id(t.get('_id')) for t in tasks}
    cross_refs = {
        'appointmentsMissingSlot':sum(to_id(a.get('slotId')) not in existing_slot_ids for a in appointments),
        'queueEntriesMissingVisit':sum(to_id(q.get('visitId')) not in existing_visits for q in queue),
        'diagnosticTasksMissingOrder':sum(to_id(t.get('orderId')) not in existing_orders for t in tasks),
        'diagnosticResultsMissingTask':sum(to_id(r.get('taskId')) not in existing_task_ids for r in results),
    }
    report = {
        'snapshot':args.snapshot,
        'source':manifest.get('source'),
        'schemaSource':manifest.get('schemaSource'),
        'checks':{'sha256AndManifest':'PASSED','rawModified':False},
        'dataQualityByCollection':quality,
        'appointments':{'statusCounts':appt_counts,'noShow':no_show_stats},
        'queue':q_summary,
        'diagnostics':diag_summary,
        'visits':{'checkedInToClinicallyCompletedMin':numeric_summary(visit_rows)},
        'offlineReferenceChecks':cross_refs,
        'readiness': {
            'canExploreNoShow':len(labeled)>0,
            'canExploreQueueWaiting':bool(queue),
            'canExploreResultReleaseLag':bool(tasks) and bool(results),
            'hasPackageWorkflowInV2':False,
            'hasTrueMultiServiceRoomResourceReservation':False,
            'hasDiagnosticProcedureStartAndMachineBooking':False,
        },
        'limitations':[
            'Dữ liệu hoàn toàn mô phỏng. Số liệu không đại diện cho hiệu quả tại bệnh viện.',
            'Tập nhãn No-Show ban đầu chỉ gồm COMPLETED và NO_SHOW; CONFIRMED và CANCELLED loại khỏi mẫu nhãn.',
            'Không dùng status hoặc checkedInAt của lịch cần dự đoán làm feature.',
            'acceptedAt -> performedAt không được diễn giải thành thời gian chiếm máy/phòng nếu thiếu mốc bắt đầu thực tế.',
            'Một Visit trong demo chỉ có một queue entry; chưa mô phỏng xếp hàng qua nhiều phòng liên tiếp.',
            'Thời gian xét nghiệm và trả kết quả là giả lập; chưa có ràng buộc chuẩn bị/giãn cách y tế được phê duyệt.',
            'reservedCount và trạng thái CLOSED của slot không phải thước đo lịch sử công suất vận hành.',
            'Tài liệu v2.0 chưa có collection gói khám nhiều bước và hành trình khám tối ưu được xác nhận.',
            'Các tham chiếu giữa service được kiểm tra offline trên snapshot; không join MongoDB xuyên service.',
        ],
    }

    # Plots: default Matplotlib palette; avoid generating identifiable per-patient plots.
    if appt_counts:
        fig,ax=plt.subplots(figsize=(8,4.5))
        ax.bar(list(appt_counts),list(appt_counts.values()))
        ax.set_title('Appointment status — synthetic demo')
        ax.set_ylabel('Count')
        fig.tight_layout();fig.savefig(out/'01_appointment_status.png',dpi=140);plt.close(fig)
    if hourly_rates:
        fig,ax=plt.subplots(figsize=(8,4.5))
        ax.bar([str(r['hourLocal']) for r in hourly_rates], [r['rate']*100 for r in hourly_rates])
        ax.set_title('No-show by scheduled local hour — synthetic')
        ax.set_ylabel('No-show rate (%)');ax.set_xlabel('Asia/Ho_Chi_Minh hour')
        fig.tight_layout();fig.savefig(out/'02_noshow_by_hour.png',dpi=140);plt.close(fig)
    if not q_df.empty:
        nums=pd.to_numeric(q_df['arrivalToStartMin'],errors='coerce').dropna()
        if not nums.empty:
            fig,ax=plt.subplots(figsize=(8,4.5))
            ax.hist(nums,bins=min(15,max(3,nums.nunique())))
            ax.set_title('Check-in to service start — synthetic')
            ax.set_xlabel('Minutes');ax.set_ylabel('Entries')
            fig.tight_layout();fig.savefig(out/'03_queue_wait_hist.png',dpi=140);plt.close(fig)
    if not d_df.empty:
        groups=[]; labels=[]
        for svc,g in d_df.groupby('serviceCode'):
            nums=pd.to_numeric(g['performedToReleasedMin'],errors='coerce').dropna()
            if not nums.empty:
                groups.append(nums.tolist());labels.append(svc.replace('DEMO_',''))
        if groups:
            fig,ax=plt.subplots(figsize=(8,4.5))
            ax.boxplot(groups)
            ax.set_xticks(range(1, len(labels)+1), labels)
            ax.set_title('Performed to released result — synthetic')
            ax.set_ylabel('Minutes')
            fig.tight_layout();fig.savefig(out/'04_result_release_box.png',dpi=140);plt.close(fig)

    (out/'summary.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({
        'snapshot':args.snapshot, 'output':str(out),
        'collections':len(data),'appointments':len(appointments),
        'noShowLabeledRows':no_show_stats['labeledRows'],
        'noShowRate':no_show_stats['rate'],
        'queueWaitMin':q_summary['arrivalToStartMin'],
        'resultReleaseLagMin':diag_summary['performedToReleasedMin'],
        'offlineReferenceChecks':cross_refs,
        'readiness':report['readiness'],
    },ensure_ascii=False,indent=2))


if __name__=='__main__':
    main()
