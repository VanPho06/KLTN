"""Demo-only temporal regression experiments for SHMS scheduling forecasts.

Forecasts are research estimates from SYNTHETIC data, not validated for patient care.
At prediction time: exam arrival or diagnostic performed timestamp, respectively.
No direct access to MongoDB or patient identity data.
"""
from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.dummy import DummyRegressor
from sklearn.ensemble import RandomForestRegressor
from sklearn.impute import SimpleImputer
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, mean_squared_error, median_absolute_error, r2_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

@dataclass(frozen=True)
class Task:
    name: str
    filename: str
    id_column: str
    time_column: str
    label: str
    numerical: tuple[str, ...]
    categorical: tuple[str, ...]
    maturity_hours: int

    @property
    def features(self) -> list[str]:
        return list(self.numerical + self.categorical)

TASKS = (
    Task('examination_duration', 'examination_duration_features.parquet',
         'queue_entry_id', 'arrival_at_utc', 'label_examination_duration_min',
         ('arrival_hour_local', 'arrival_weekday_local'),
         ('priority_class', 'service_code'), 4),
    Task('result_release', 'result_release_features.parquet',
         'diagnostic_task_id', 'performed_at_utc', 'label_result_release_lag_min',
         ('performed_hour_local', 'performed_weekday_local'),
         ('service_code',), 12),
)


def load_task(root: Path, snapshot: str, task: Task) -> pd.DataFrame:
    if not re.fullmatch(r'[a-zA-Z0-9_-]+', snapshot):
        raise ValueError('Tên snapshot không hợp lệ')
    base = root / 'data' / 'processed' / snapshot
    lineage_path = base / 'lineage.json'
    raw_manifest = root / 'data' / 'raw' / snapshot / 'manifest.json'
    if not lineage_path.is_file() or not raw_manifest.is_file():
        raise FileNotFoundError('Thiếu lineage hoặc manifest của Raw Data')
    lineage = json.loads(lineage_path.read_text(encoding='utf-8'))
    digest = hashlib.sha256(raw_manifest.read_bytes()).hexdigest()
    if lineage.get('snapshot') != snapshot or lineage.get('sourceManifestSha256') != digest:
        raise ValueError('Snapshot hoặc checksum nguồn không khớp')
    path = base / task.filename
    if not path.is_file():
        raise FileNotFoundError(f'Không tìm thấy {path}')
    return pd.read_parquet(path)


def audit_task(df: pd.DataFrame, task: Task) -> list[str]:
    problems: list[str] = []
    required = set(task.features + [task.id_column, task.time_column, task.label])
    missing = sorted(required - set(df.columns))
    if missing:
        return ['Thiếu cột: ' + ', '.join(missing)]
    if df.empty:
        return ['Dataset rỗng']
    if df[task.id_column].isna().any() or df[task.id_column].duplicated().any():
        problems.append('ID thiếu hoặc trùng')
    timestamps = pd.to_datetime(df[task.time_column], utc=True, errors='coerce')
    if timestamps.isna().any():
        problems.append('Timestamp không hợp lệ')
    targets = pd.to_numeric(df[task.label], errors='coerce').to_numpy(dtype=float)
    if not np.isfinite(targets).all() or (targets <= 0).any():
        problems.append('Nhãn thời lượng phải là số dương, hữu hạn')
    if np.isfinite(targets).all() and (targets > task.maturity_hours * 60).any():
        problems.append('Nhãn lớn hơn label-maturity giả định; cần tăng gap trước khi chia dữ liệu')
    for col in task.numerical:
        vals = pd.to_numeric(df[col], errors='coerce').to_numpy(dtype=float)
        if not np.isfinite(vals).all():
            problems.append(f'Feature {col} có giá trị thiếu/không hữu hạn')
    for col in task.categorical:
        if df[col].isna().any():
            problems.append(f'Feature {col} bị thiếu')
    return problems


def chronological_split(df: pd.DataFrame, task: Task) -> tuple[dict[str,pd.DataFrame], dict]:
    """Sort prediction timestamps; 60/20/20 boundaries; purge immature labels.

    Demo assumption: target becomes known <= maturity_hours after prediction time.
    Real clinical data must use recorded event timestamps instead.
    """
    timestamps = pd.to_datetime(df[task.time_column], utc=True, errors='raise')
    unique = pd.DatetimeIndex(timestamps.unique()).sort_values()
    if len(unique) < 10:
        raise ValueError('Không đủ mốc thời gian để chia Train/Validation/Test')
    val_start = unique[int(len(unique)*0.60)]
    test_start = unique[int(len(unique)*0.80)]
    if not val_start < test_start:
        raise ValueError('Ranh giới thời gian không tăng')
    maturity = pd.Timedelta(hours=task.maturity_hours)
    mask_train = (timestamps < val_start) & (timestamps + maturity <= val_start)
    mask_val = (timestamps >= val_start) & (timestamps < test_start) & (timestamps + maturity <= test_start)
    mask_test = timestamps >= test_start
    groups = {k:df.loc[m].copy() for k,m in (
        ('train',mask_train),('validation',mask_val),('test',mask_test),
        ('excluded', ~(mask_train|mask_val|mask_test)))}
    for k in ('train','validation','test'):
        if len(groups[k]) < 30:
            raise ValueError(f'Tập {k} quá nhỏ: {len(groups[k])}')
    split_info = {
        'method':'chronological_by_prediction_timestamp_with_maturity_gap',
        'validationStartUtc': val_start.isoformat(),
        'testStartUtc': test_start.isoformat(),
        'assumedLabelMaturityHours': task.maturity_hours,
        'rows': {k:int(len(v)) for k,v in groups.items()},
    }
    return groups, split_info


def make_preprocessor(task: Task) -> ColumnTransformer:
    numerical = Pipeline([
        ('imputer', SimpleImputer(strategy='median')),
        ('scale', StandardScaler()),
    ])
    categorical = Pipeline([
        ('imputer', SimpleImputer(strategy='most_frequent')),
        ('onehot', OneHotEncoder(handle_unknown='ignore')),
    ])
    return ColumnTransformer([
        ('num', numerical, list(task.numerical)),
        ('cat', categorical, list(task.categorical)),
    ])


def candidates(task: Task) -> dict[str, Pipeline]:
    return {
        'dummy_median': Pipeline([
            ('prep', make_preprocessor(task)),
            ('model', DummyRegressor(strategy='median')),
        ]),
        'ridge': Pipeline([
            ('prep', make_preprocessor(task)),
            ('model', Ridge(alpha=10.0)),
        ]),
        'random_forest': Pipeline([
            ('prep', make_preprocessor(task)),
            ('model', RandomForestRegressor(n_estimators=160, max_depth=7,
                                          min_samples_leaf=7, n_jobs=-1,
                                          random_state=42)),
        ]),
    }


def regression_metrics(actual, forecast) -> dict:
    y = np.asarray(actual, dtype=float)
    p = np.asarray(forecast, dtype=float)
    if y.ndim!=1 or p.shape!=y.shape or not np.isfinite(y).all() or not np.isfinite(p).all():
        raise ValueError('Giá trị nhãn/dự đoán không hợp lệ')
    if not len(y):
        raise ValueError('Tập rỗng')
    return {
        'rows':int(len(y)),
        'maeMinutesLowerBetter': round(float(mean_absolute_error(y,p)),5),
        'rmseMinutesLowerBetter': round(float(np.sqrt(mean_squared_error(y,p))),5),
        'medianAbsoluteErrorMinutesLowerBetter': round(float(median_absolute_error(y,p)),5),
        'r2HigherBetter': round(float(r2_score(y,p)),5),
        'actualMeanMinutes':round(float(np.mean(y)),5),
        'predictedMeanMinutes':round(float(np.mean(p)),5),
    }


def train_task(df:pd.DataFrame, task:Task) -> tuple[Pipeline,dict]:
    errors = audit_task(df,task)
    if errors:
        raise ValueError('; '.join(errors))
    groups,split_info=chronological_split(df,task)
    tr,val,test = (groups[k] for k in ('train','validation','test'))
    fitted={}
    scores={}
    for name,model in candidates(task).items():
        model.fit(tr[task.features],tr[task.label])
        pred=model.predict(val[task.features])
        scores[name]=regression_metrics(val[task.label],pred)
        fitted[name]=model
    selected=min(scores, key=lambda n:(scores[n]['maeMinutesLowerBetter'],
                                       scores[n]['rmseMinutesLowerBetter']))
    # Test is evaluated exactly once after selection based on validation only.
    holdout=regression_metrics(test[task.label],fitted[selected].predict(test[task.features]))
    report={
        'task':task.name,
        'predictionAtColumn':task.time_column,
        'targetColumn':task.label,
        'featureColumns':task.features,
        'trackingColumnsNotUsed':[task.id_column,task.time_column],
        'selectedModel':selected,
        'validationModels':scores,
        'heldOutTest':holdout,
        'split':split_info,
        'syntheticDemoOnly':True,
        'productionReady':False,
        'warnings':[
          'Demo synthetic data; statistics and prediction quality cannot be generalized to real patients.',
          'No actual label-availability event is stored in the processed features: maturity gap is an assumption.',
          'This experiment has no multi-service booking or true diagnostic machine occupancy times.',
          'Prediction at arrival/performedAt; it is not a prediction at initial appointment booking.',
          'Test metrics must not be used for tuning subsequent model versions.',
        ],
    }
    return fitted[selected],report


def save_models(root:Path, snapshot:str, results:dict[str,tuple[Pipeline,dict]]) -> Path:
    if not re.fullmatch(r'[a-zA-Z0-9_-]+', snapshot):
        raise ValueError('Snapshot không hợp lệ')
    out=root/'artifacts'/'regression'/f'{snapshot}_experiment_v1'
    # Do not overwrite or partially replace an existing experiment.
    if out.exists():
        raise FileExistsError(f'Artifact đã tồn tại, không ghi đè: {out}')
    out.mkdir(parents=True,exist_ok=False)
    for name,(model,report) in results.items():
        target=out/name
        target.mkdir(parents=True,exist_ok=False)
        joblib.dump(model,target/'model.joblib')
        (target/'metrics.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    return out
