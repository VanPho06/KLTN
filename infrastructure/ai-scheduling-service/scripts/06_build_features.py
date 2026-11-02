"""Bai 3: create ML-ready TABLES (not trained models) from immutable SHMS raw snapshot.

Input:  data/raw/<snapshot>/*/*.jsonl + manifest.json
Output: data/processed/<snapshot>/*.parquet + lineage.json
Read-only: never accesses MongoDB, never edits raw and SHMS operational databases.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import pandas as pd

TZ = ZoneInfo('Asia/Ho_Chi_Minh')


def raw_id(value):
    if isinstance(value,dict) and '$oid' in value:
        return value['$oid']
    return str(value) if value is not None else None


def date_utc(value):
    if value is None:
        return pd.NaT
    if isinstance(value,dict) and '$date' in value:
        value=value['$date']
    if isinstance(value,dict) and '$numberLong' in value:
        return pd.to_datetime(int(value['$numberLong']),unit='ms',utc=True,errors='coerce')
    return pd.to_datetime(value,utc=True,errors='coerce')


def duration_min(end,start):
    b=date_utc(end);a=date_utc(start)
    return (b-a).total_seconds()/60 if pd.notna(a) and pd.notna(b) else None


def require_name(name):
    if not name or len(name)>64 or not all(c.isalnum() or c in '-_' for c in name):
        raise ValueError('snapshot chỉ gồm a-z/A-Z/0-9/-/_ (tối đa 64 ký tự)')


def load_snapshot(root:Path,name:str):
    require_name(name)
    base=root/'data'/'raw'/name
    meta=json.loads((base/'manifest.json').read_text(encoding='utf-8'))
    if meta.get('snapshot')!=name:
        raise ValueError('Tên snapshot trong manifest không khớp')
    docs={}
    for item in meta['files']:
        rel=item['path'];path=(base/rel).resolve()
        if not path.is_relative_to(base.resolve()) or path.suffix!='.jsonl':
            raise ValueError(f'Đường dẫn không hợp lệ: {rel}')
        raw=path.read_bytes()
        if hashlib.sha256(raw).hexdigest()!=item['sha256']:
            raise ValueError(f'Raw checksum thay đổi: {rel}')
        lines=[json.loads(line) for line in raw.decode('utf-8').splitlines() if line.strip()]
        if len(lines)!=item['count']:
            raise ValueError(f'Sai số document: {rel}')
        docs[rel]=lines
    for required in ('S2/appointments.jsonl','S2/visits.jsonl','S2/queue_entries.jsonl',
                    'S2/service_catalogs.jsonl','S2/specialties.jsonl',
                    'S4/diagnostic_orders.jsonl','S4/diagnostic_tasks.jsonl','S4/diagnostic_results.jsonl'):
        if required not in docs:
            raise ValueError(f'Không có file nguồn: {required}')
    return meta,docs


def build_features(docs):
    appointments=docs['S2/appointments.jsonl']
    visits=docs['S2/visits.jsonl']
    queues=docs['S2/queue_entries.jsonl']
    services={raw_id(a['_id']):a.get('serviceCode','UNKNOWN') for a in docs['S2/service_catalogs.jsonl']}
    specialties={raw_id(a['_id']):a.get('specialtyCode','UNKNOWN') for a in docs['S2/specialties.jsonl']}
    appointments_by_id={raw_id(a['_id']):a for a in appointments}
    visits_by_id={raw_id(v['_id']):v for v in visits}
    task_result={raw_id(r['taskId']):r for r in docs['S4/diagnostic_results.jsonl']}
    order_item={}
    for order in docs['S4/diagnostic_orders.jsonl']:
        for item in order.get('items',[]):
            order_item[(raw_id(order['_id']),item.get('itemId'))]=item.get('serviceId')

    # No-show at booking time. Historic states may contribute only if updatedAt < bookedAt.
    # Note: source demo assigns labels randomly; so this table tests ETL, NOT ML prediction quality.
    histories={}
    for app in appointments:
        if app.get('status') not in ('COMPLETED','NO_SHOW'):
            continue
        p=raw_id(app.get('patientId'))
        histories.setdefault(p,[]).append((raw_id(app['_id']),date_utc(app.get('updatedAt')),app.get('status')))
    for values in histories.values():
        values.sort(key=lambda x:x[1])

    noshow=[]
    for app in appointments:
        if app.get('status') not in ('COMPLETED','NO_SHOW'):
            continue
        booked=date_utc(app.get('createdAt'))
        scheduled=date_utc(app.get('startAt'))
        if pd.isna(booked) or pd.isna(scheduled) or scheduled<booked:
            continue
        h=histories.get(raw_id(app.get('patientId')),[])
        prior=[s for aid,t,s in h if aid!=raw_id(app['_id']) and pd.notna(t) and t<booked]
        scheduled_local=scheduled.tz_convert(TZ)
        noshow.append({
            # Metadata: NOT model features.
            'appointment_code':app.get('appointmentCode'),
            'booked_at_utc':booked.isoformat(),
            'scheduled_at_utc':scheduled.isoformat(),
            # Predictors available at booking time.
            'lead_time_days':round((scheduled-booked).total_seconds()/86400,4),
            'scheduled_hour_local':scheduled_local.hour,
            'scheduled_weekday_local':scheduled_local.weekday(),
            'source':app.get('source','UNKNOWN'),
            'service_code':services.get(raw_id(app.get('serviceId')),'UNKNOWN'),
            'specialty_code':specialties.get(raw_id(app.get('specialtyId')),'UNKNOWN'),
            'prior_resolved_appointments':len(prior),
            'prior_no_show_count':sum(s=='NO_SHOW' for s in prior),
            'prior_no_show_rate':sum(s=='NO_SHOW' for s in prior)/len(prior) if prior else 0.0,
            'label_no_show':int(app['status']=='NO_SHOW'),
        })
    noshow_df=pd.DataFrame(noshow).sort_values(['scheduled_at_utc','appointment_code']).reset_index(drop=True)

    # These queue samples correspond to ONE consultation queue/Visit in the v1 demo,
    # not an optimized multi-step patient journey.
    examinations=[]
    for entry in queues:
        visit=visits_by_id.get(raw_id(entry.get('visitId')))
        if not visit:
            continue
        appointment=appointments_by_id.get(raw_id(visit.get('appointmentId')))
        if not appointment:
            continue
        start=date_utc(entry.get('inServiceAt'))
        arrival=date_utc(entry.get('checkedInAt'))
        duration=duration_min(entry.get('completedAt'),entry.get('inServiceAt'))
        if pd.isna(start) or pd.isna(arrival) or duration is None or duration<=0:
            continue
        examinations.append({
            'queue_entry_id':raw_id(entry['_id']), # Tracking only; never a model feature.
            'arrival_at_utc':arrival.isoformat(),
            'queue_id':entry.get('queueId','UNKNOWN'),
            'priority_class':entry.get('priorityClass','NORMAL'),
            'service_code':services.get(raw_id(appointment.get('serviceId')),'UNKNOWN'),
            'arrival_hour_local':arrival.tz_convert(TZ).hour,
            'arrival_weekday_local':arrival.tz_convert(TZ).weekday(),
            'label_examination_duration_min':round(duration,3),
        })
    examinations_df=pd.DataFrame(examinations).sort_values(['arrival_at_utc','queue_entry_id']).reset_index(drop=True)

    # Result turnaround AFTER performing a task: infer only performedAt -> releasedAt.
    results=[]
    for task in docs['S4/diagnostic_tasks.jsonl']:
        result=task_result.get(raw_id(task['_id']))
        if not result:
            continue
        performed=date_utc(task.get('performedAt'))
        lag=duration_min(result.get('releasedAt'),task.get('performedAt'))
        if pd.isna(performed) or lag is None or lag<0:
            continue
        svc_id=order_item.get((raw_id(task.get('orderId')),task.get('orderItemId')))
        results.append({
            'diagnostic_task_id':raw_id(task['_id']), # Tracking only.
            'performed_at_utc':performed.isoformat(),
            'service_code':services.get(raw_id(svc_id),'UNKNOWN'),
            'performed_hour_local':performed.tz_convert(TZ).hour,
            'performed_weekday_local':performed.tz_convert(TZ).weekday(),
            'label_result_release_lag_min':round(lag,3),
        })
    results_df=pd.DataFrame(results).sort_values(['performed_at_utc','diagnostic_task_id']).reset_index(drop=True)
    return {'no_show_features':noshow_df,
            'examination_duration_features':examinations_df,
            'result_release_features':results_df}


def main():
    p=argparse.ArgumentParser()
    p.add_argument('--snapshot',default='demo_001')
    args=p.parse_args()
    root=Path(__file__).resolve().parents[1]
    manifest,docs=load_snapshot(root,args.snapshot)
    frames=build_features(docs)
    output=root/'data'/'processed'/args.snapshot
    if output.exists():
        raise SystemExit('Processed snapshot đã tồn tại; không ghi đè. Dùng snapshot mới hoặc đổi phiên bản pipeline.')
    # Fail before creating any output if parquet dependencies unavailable.
    try:
        import pyarrow  # noqa: F401
    except ImportError:
        raise SystemExit('Thiếu pyarrow: .\\.venv\\Scripts\\python.exe -m pip install -r requirements-features.txt')
    output.mkdir(parents=True,exist_ok=False)
    for name,frame in frames.items():
        frame.to_parquet(output/(name+'.parquet'),index=False,engine='pyarrow')
    report={
        'snapshot':args.snapshot,
        'source':manifest.get('source'),
        'schemaSource':manifest.get('schemaSource'),
        'generatedAt':datetime.now(timezone.utc).isoformat(),
        'outputs':{k:{'file':k+'.parquet','rows':int(len(v)),'columns':list(v.columns)} for k,v in frames.items()},
        'sourceManifestSha256':hashlib.sha256((root/'data'/'raw'/args.snapshot/'manifest.json').read_bytes()).hexdigest(),
        'TRAINING_READY':False,
        'reasons':[
            'Chỉ là dữ liệu mô phỏng theo generator v1; No-Show hiện được gán ngẫu nhiên, không có tín hiệu thực tế đáng tin cậy.',
            'Dữ liệu quá nhỏ để khẳng định chất lượng model, cần mở rộng data và xác nhận nguồn nhãn.',
            'Chưa có scenario gói khám đa bước / đặt phòng-máy CLS / mốc bắt đầu thực hiện thủ thuật.',
            'Chưa tách train/validation/test theo thời gian hoặc mã hóa đặc trưng; chưa training.',
        ],
        'featureContracts':{
            'no_show_features':{
                'predictionAt':'booked_at_utc',
                'modelFeatureColumns':['lead_time_days','scheduled_hour_local','scheduled_weekday_local',
                                      'source','service_code','specialty_code','prior_resolved_appointments',
                                      'prior_no_show_count','prior_no_show_rate'],
                'label':'label_no_show',
                'metadataDoNotTrain':['appointment_code','booked_at_utc','scheduled_at_utc'],
            },
            'examination_duration_features':{
                'predictionAt':'arrival_at_utc',
                'modelFeatureColumns':['queue_id','priority_class','service_code','arrival_hour_local','arrival_weekday_local'],
                'label':'label_examination_duration_min',
                'metadataDoNotTrain':['queue_entry_id','arrival_at_utc'],
            },
            'result_release_features':{
                'predictionAt':'performed_at_utc',
                'modelFeatureColumns':['service_code','performed_hour_local','performed_weekday_local'],
                'label':'label_result_release_lag_min',
                'metadataDoNotTrain':['diagnostic_task_id','performed_at_utc'],
            },
        },
    }
    (output/'lineage.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'snapshot':args.snapshot,'processedDir':str(output),
        'rows':{k:len(v) for k,v in frames.items()}, 'TRAINING_READY':False},
        indent=2,ensure_ascii=False))


if __name__=='__main__':
    main()
