"""DEMO-ONLY next-day hourly arrivals demand forecasting for SHMS.

Prediction origin: previous local calendar day at 18:00 Asia/Ho_Chi_Minh.
Target: visits/check-ins for appointments scheduled in each local hour & specialty;
        NOT physical check-in timestamps by hour, NOT walk-in demand,
        NOT lab equipment occupancy.
Input: immutable canonical Extended JSONL from the demo_002 raw snapshot.
No MongoDB access, patient identity exported to features, or clinical claims.
"""
from __future__ import annotations

from collections import defaultdict, deque
from datetime import datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo
import hashlib
import json
import re

import joblib
import numpy as np
import pandas as pd
from sklearn.base import BaseEstimator, RegressorMixin
from sklearn.compose import ColumnTransformer
from sklearn.dummy import DummyRegressor
from sklearn.ensemble import RandomForestRegressor
from sklearn.impute import SimpleImputer
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, mean_squared_error
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

LOCAL_TZ = ZoneInfo('Asia/Ho_Chi_Minh')
SNAPSHOT_PATTERN = re.compile(r'^[A-Za-z0-9_-]{1,64}$')
APP_TERMINAL = {'COMPLETED', 'NO_SHOW', 'CANCELLED'}
FEATURES_NUMERIC = ['scheduled_hour_local', 'weekday_local', 'known_bookings_asof',
                    'historical_avg_last5', 'last_observed_same_hour']
FEATURES_CATEGORICAL = ['specialty_code']
FEATURES = FEATURES_NUMERIC + FEATURES_CATEGORICAL
LABEL = 'label_arrivals_count'


def oid(v):
    if isinstance(v, dict):
        return v.get('$oid')
    return v


def as_utc(value) -> pd.Timestamp:
    if isinstance(value, dict):
        value = value.get('$date')
        if isinstance(value, dict):
            if '$numberLong' in value:
                value = int(value['$numberLong'])
                return pd.to_datetime(value, unit='ms', utc=True)
    return pd.to_datetime(value, utc=True, errors='raise')


def load_source(root: Path, snapshot: str) -> tuple[dict, dict[str,list[dict]], str]:
    if not SNAPSHOT_PATTERN.fullmatch(snapshot):
        raise ValueError('Tên snapshot chỉ được dùng chữ, số, gạch ngang, gạch dưới')
    base = root / 'data' / 'raw' / snapshot
    manifest_path = base / 'manifest.json'
    if not manifest_path.is_file():
        raise FileNotFoundError('Không tìm thấy Raw manifest')
    raw_manifest = manifest_path.read_bytes()
    manifest = json.loads(raw_manifest)
    if manifest.get('snapshot') != snapshot or 'synthetic' not in manifest.get('source','').lower():
        raise ValueError('Bài này chỉ hỗ trợ snapshot synthetic demo có manifest hợp lệ')
    files = {}
    for item in manifest.get('files', []):
        rel = item['path']
        path = (base / rel).resolve()
        if not path.is_relative_to(base.resolve()) or path.suffix != '.jsonl':
            raise ValueError(f'Đường dẫn nguồn không hợp lệ: {rel}')
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != item['sha256']:
            raise ValueError(f'Checksum không đúng: {rel}')
        rows = [json.loads(line) for line in data.decode('utf-8').splitlines() if line.strip()]
        if len(rows) != int(item['count']):
            raise ValueError(f'Row count mismatch: {rel}')
        files[rel] = rows
    expected = {'S2/appointment_slots.jsonl', 'S2/appointments.jsonl',
                'S2/visits.jsonl', 'S2/specialties.jsonl'}
    if not expected.issubset(files):
        raise ValueError(f'Thiếu collection: {sorted(expected-set(files))}')
    return manifest, files, hashlib.sha256(raw_manifest).hexdigest()


def build_hourly_demand(manifest:dict, docs:dict[str,list[dict]]) -> pd.DataFrame:
    """Create all scheduled specialty/hour cells including cells with zero arrivals.

    Exclude service dates with ANY unresolved appointments or dates at/after
    raw export local date; do not impute an unresolved future date as zero.
    Before-day 18:00 features count only bookings created before that cutoff,
    and historical targets for dates strictly BEFORE target date.
    """
    exported = as_utc(manifest['exportedAt']).tz_convert(LOCAL_TZ)
    export_date = exported.date()
    specialties = {oid(s['_id']):s['specialtyCode'] for s in docs['S2/specialties.jsonl']}
    slots = docs['S2/appointment_slots.jsonl']
    appointments = docs['S2/appointments.jsonl']
    arrived_appts = {oid(v['appointmentId']) for v in docs['S2/visits.jsonl'] if v.get('appointmentId') and v.get('reception',{}).get('checkedInAt')}
    # Build service-date grid strictly from schedule slots (not their dynamic status).
    calendar:dict = defaultdict(set)
    for slot in slots:
        specialty = specialties.get(oid(slot.get('specialtyId')))
        if specialty is None:
            raise ValueError('Slot tham chiếu specialty không tồn tại')
        date_local=as_utc(slot['startAt']).tz_convert(LOCAL_TZ)
        calendar[date_local.date()].add((specialty, date_local.hour))
    if not calendar:
        raise ValueError('Không có appointment slots')
    apps:dict = defaultdict(list)
    for app in appointments:
        if app.get('mode') != 'IN_PERSON':
            continue # No online attendance forecast in this contract
        specialty = specialties.get(oid(app.get('specialtyId')))
        if specialty is None:
            raise ValueError('Appointment tham chiếu specialty không tồn tại')
        when=as_utc(app['startAt']).tz_convert(LOCAL_TZ)
        date_local=when.date()
        if (specialty, when.hour) not in calendar.get(date_local,set()):
            raise ValueError('Appointment không có ô lịch tương ứng')
        apps[date_local].append((specialty, when.hour, as_utc(app['createdAt']),
                                 app.get('status'), oid(app['_id'])))
    # History is updated only AFTER each full day's features were computed.
    recent:dict[tuple[str,int],deque] = defaultdict(lambda:deque(maxlen=5))
    rows = []
    for day in sorted(calendar):
        if day >= export_date:
            continue
        day_apps=apps.get(day, [])
        if any(status not in APP_TERMINAL for _,_,_,status,_ in day_apps):
            continue
        asof = pd.Timestamp(datetime.combine(day-timedelta(days=1), time(18,0), tzinfo=LOCAL_TZ)).tz_convert('UTC')
        labels = defaultdict(int)
        bookings = defaultdict(int)
        for sp, hour, booked_at, status, app_id in day_apps:
            if booked_at <= asof:
                bookings[(sp,hour)]+=1
            if app_id in arrived_appts:
                if status != 'COMPLETED':
                    raise ValueError('Visit gắn với lịch chưa hoàn thành')
                labels[(sp,hour)]+=1
        current = {}
        for sp,hour in sorted(calendar[day]):
            key=(sp,hour)
            known=bookings[key]
            obs=labels[key]
            past=list(recent[key])
            rows.append({
                'service_date_local': day.isoformat(),
                'prediction_asof_utc':asof.isoformat(),
                'specialty_code': sp,
                'scheduled_hour_local':hour,
                'weekday_local':day.weekday(),
                'known_bookings_asof':known,
                'historical_avg_last5':float(np.mean(past)) if past else 0.0,
                'last_observed_same_hour':float(past[-1]) if past else 0.0,
                LABEL:obs,
            })
            current[key]=obs
        for key,value in current.items():
            recent[key].append(value)
    if not rows:
        raise ValueError('Không có ngày lịch sử hoàn tất để huấn luyện')
    frame=pd.DataFrame(rows).sort_values(['service_date_local','specialty_code','scheduled_hour_local']).reset_index(drop=True)
    validate_features(frame)
    return frame


def validate_features(df:pd.DataFrame) -> None:
    required=set(FEATURES+[LABEL,'service_date_local','prediction_asof_utc'])
    if not required.issubset(df.columns) or df.empty:
        raise ValueError('Dataset nhu cầu thiếu cột hoặc rỗng')
    if df.duplicated(['service_date_local','specialty_code','scheduled_hour_local']).any():
        raise ValueError('Trùng service date/specialty/hour')
    nums=df[FEATURES_NUMERIC+[LABEL]].apply(pd.to_numeric,errors='coerce').to_numpy(dtype=float)
    if not np.isfinite(nums).all():
        raise ValueError('Feature hoặc nhãn thiếu/không hữu hạn')
    if (nums<0).any():
        raise ValueError('Feature/nhãn đếm không được âm')
    y=pd.to_numeric(df[LABEL])
    if not np.all(np.equal(y,np.floor(y))):
        raise ValueError('Target phải là số bệnh nhân nguyên')
    if df['specialty_code'].isna().any():
        raise ValueError('Thiếu chuyên khoa')
    days=pd.to_datetime(df['service_date_local'],errors='coerce')
    asof=pd.to_datetime(df['prediction_asof_utc'],utc=True,errors='coerce')
    if days.isna().any() or asof.isna().any():
        raise ValueError('Ngày dự báo không hợp lệ')
    prediction_day_local=asof.dt.tz_convert(LOCAL_TZ).dt.date
    if not (prediction_day_local == (days-pd.Timedelta(days=1)).dt.date).all():
        raise ValueError('Prediction as-of không phải ngày trước ngày dự báo')


def split_chronological(df:pd.DataFrame) -> tuple[dict[str,pd.DataFrame],dict]:
    validate_features(df)
    unique=sorted(df['service_date_local'].unique())
    if len(unique)<15:
        raise ValueError('Cần ít nhất 15 ngày đã kết thúc')
    val_date=unique[int(len(unique)*0.60)]
    test_date=unique[int(len(unique)*0.80)]
    if val_date>=test_date:
        raise ValueError('Lỗi ranh giới thời gian')
    split={
        'train':df.loc[df['service_date_local']<val_date].copy(),
        'validation':df.loc[(df['service_date_local']>=val_date)&(df['service_date_local']<test_date)].copy(),
        'test':df.loc[df['service_date_local']>=test_date].copy(),
    }
    if any(len(v)<30 for v in split.values()):
        raise ValueError('Số mẫu chia tập không đủ')
    metadata={
        'method':'chronological_by_full_local_service_day',
        'validationStartDateLocal':val_date,
        'testStartDateLocal':test_date,
        'rows':{k:len(v) for k,v in split.items()},
        'uniqueDays':{k:int(v.service_date_local.nunique()) for k,v in split.items()},
        'forecastOrigin':'previous_local_day_at_18_00',
    }
    return split, metadata


def processor():
    num=Pipeline([('impute',SimpleImputer(strategy='median')),('scale',StandardScaler())])
    cat=Pipeline([('impute',SimpleImputer(strategy='most_frequent')),
                  ('encode',OneHotEncoder(handle_unknown='ignore'))])
    return ColumnTransformer([('num',num,FEATURES_NUMERIC),('cat',cat,FEATURES_CATEGORICAL)])


class BookedAsOfRegressor(BaseEstimator,RegressorMixin):
    """Naive operational comparator: each already-known booking will attend.

    This baseline does not account for no-shows or late bookings.
    """
    def fit(self,X,y):
        return self
    def predict(self,X):
        return np.asarray(X['known_bookings_asof'],dtype=float)


def make_candidates():
    return {
        'dummy_mean':DummyRegressor(strategy='mean'),
        'known_bookings_asof':BookedAsOfRegressor(),
        'ridge':Pipeline([('prep',processor()),('regressor',Ridge(alpha=10.0))]),
        'random_forest':Pipeline([('prep',processor()),('regressor',RandomForestRegressor(
            n_estimators=120,max_depth=8,min_samples_leaf=5,random_state=42,n_jobs=-1))]),
    }


def scores(actual,predicted):
    y=np.asarray(actual,dtype=float)
    p=np.clip(np.asarray(predicted,dtype=float),0,None)
    if len(y)==0 or y.shape!=p.shape or not np.isfinite(p).all() or not np.isfinite(y).all():
        raise ValueError('Đánh giá nhận số liệu rỗng/không hợp lệ')
    mae=float(mean_absolute_error(y,p))
    return {'rows':len(y),'maePatientsLowerBetter':round(mae,5),
            'rmsePatientsLowerBetter':round(float(np.sqrt(mean_squared_error(y,p))),5),
            'wapeLowerBetter':round(float(np.abs(y-p).sum()/y.sum()),5) if y.sum()>0 else None,
            'actualMeanPatients':round(float(y.mean()),5),
            'predictedMeanPatients':round(float(p.mean()),5),
            'biasPredictedMinusActual':round(float((p-y).mean()),5)}


def train(df:pd.DataFrame):
    parts,split=split_chronological(df)
    tr,val,test=(parts[s] for s in ('train','validation','test'))
    models=make_candidates()
    validation={}
    for name,mdl in models.items():
        mdl.fit(tr[FEATURES],tr[LABEL])
        validation[name]=scores(val[LABEL],mdl.predict(val[FEATURES]))
    selected=min(validation,key=lambda name:(validation[name]['maePatientsLowerBetter'],
                                              validation[name]['rmsePatientsLowerBetter']))
    # Exactly one test evaluation, on the validation-selected model.
    heldout=scores(test[LABEL],models[selected].predict(test[FEATURES]))
    report={'selectedModel':selected,'target':LABEL,'features':FEATURES,
        'validationModels':validation,'heldOutTest':heldout,'split':split,
        'targetDefinition':'Number of checked-in visits for IN_PERSON appointments scheduled in each specialty/local-hour (not actual clock-hour check-in count).',
        'planningCutoff':'18:00 local time on the preceding day; bookings after cutoff are not features.',
        'syntheticDemoOnly':True,'productionReady':False,
        'warnings':[
            'Synthetic data only; models have no clinical/operational validation.',
            'This predicts scheduled-hour check-ins, not walk-ins or physical check-in time bins.',
            'Previous-day labels are assumed resolved by 18:00 as-of; source status-transition times are unavailable.',
            'Dynamic historical feature update uses only dates strictly before each prediction day.',
            'Appointment slots define static coverage only; their mutable status and reservedCount are NOT features.',
            'No negative forecasts; model output clipped at zero for evaluation and deployment.',
            'The final test metrics must not be reused for model tuning.',
            'Do not use this output to overbook confirmed reservations.',
        ]}
    return models[selected],report


def save_features(root:Path,snapshot:str,frame:pd.DataFrame,manifest_sha:str)->Path:
    if not SNAPSHOT_PATTERN.fullmatch(snapshot):
        raise ValueError('Snapshot name invalid')
    target=root/'data'/'processed'/snapshot/'hourly_demand_features.parquet'
    trace=target.with_name('demand_lineage.json')
    if target.exists() or trace.exists():
        raise FileExistsError('Processed demand tồn tại; không ghi đè')
    target.parent.mkdir(parents=True,exist_ok=True)
    frame.to_parquet(target,index=False)
    metadata={'snapshot':snapshot,'sourceManifestSha256':manifest_sha,
        'featuresFile':'hourly_demand_features.parquet','rows':len(frame),
        'forecastOrigin':'previous local day 18:00',
        'target':LABEL,'features':FEATURES,'syntheticDemoOnly':True}
    trace.write_text(json.dumps(metadata,ensure_ascii=False,indent=2),encoding='utf-8')
    return target


def load_features(root:Path,snapshot:str)->pd.DataFrame:
    if not SNAPSHOT_PATTERN.fullmatch(snapshot):
        raise ValueError('Snapshot name invalid')
    base=root/'data'/'processed'/snapshot
    trace=json.loads((base/'demand_lineage.json').read_text(encoding='utf-8'))
    raw_sha=hashlib.sha256((root/'data'/'raw'/snapshot/'manifest.json').read_bytes()).hexdigest()
    if trace.get('sourceManifestSha256')!=raw_sha or trace.get('snapshot')!=snapshot:
        raise ValueError('Demand lineage/manifest mismatch')
    frame=pd.read_parquet(base/'hourly_demand_features.parquet')
    if len(frame)!=trace.get('rows'):
        raise ValueError('Demand row count mismatch')
    validate_features(frame)
    return frame


def save_training(root:Path,snapshot:str,model,report:dict)->Path:
    if not SNAPSHOT_PATTERN.fullmatch(snapshot):
        raise ValueError('Snapshot name invalid')
    dest=root/'artifacts'/'demand'/f'{snapshot}_experiment_v1'
    if dest.exists():
        raise FileExistsError(f'Artifacts đã tồn tại, không ghi đè: {dest}')
    dest.mkdir(parents=True,exist_ok=False)
    try:
        joblib.dump(model,dest/'model.joblib')
        (dest/'metrics.json').write_text(json.dumps({'snapshot':snapshot,**report},
                                        ensure_ascii=False,indent=2),encoding='utf-8')
    except Exception:
        import shutil
        shutil.rmtree(dest)
        raise
    return dest
