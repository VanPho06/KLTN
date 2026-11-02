"""Audited temporal split and demo-only No-Show training.

IMPORTANT:
- No direct MongoDB/SHMS database access.
- Data are SYNTHETIC, not clinically validated.
- Future label availability is approximated by scheduled_at + 1 day.
  Replace this assumption with historical status-transition timestamps before
  any evaluation with real hospital data.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (average_precision_score, brier_score_loss,
                             f1_score, precision_score, recall_score,
                             roc_auc_score)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

NUMERIC_FEATURES = [
    'lead_time_days', 'scheduled_hour_local', 'scheduled_weekday_local',
    'prior_resolved_appointments', 'prior_no_show_count', 'prior_no_show_rate',
]
CATEGORICAL_FEATURES = ['source','service_code','specialty_code']
MODEL_FEATURES = NUMERIC_FEATURES + CATEGORICAL_FEATURES
LABEL = 'label_no_show'
PREDICTED_AT = 'booked_at_utc'
SCHEDULED_AT = 'scheduled_at_utc'


@dataclass(frozen=True)
class SplitConfig:
    # Designed for demo_002 (2026-05 .. 2026-10). Cutoffs are UTC.
    validation_start: str = '2026-08-01T00:00:00Z'
    test_start: str = '2026-09-15T00:00:00Z'
    # Demo-only conservative surrogate for label availability.
    label_maturity_hours: int = 24


def read_processed(root: Path, snapshot: str):
    if not snapshot or not all(c.isalnum() or c in '-_' for c in snapshot):
        raise ValueError('Invalid snapshot name')
    base = root / 'data' / 'processed' / snapshot
    path = base / 'no_show_features.parquet'
    lineage_path = base / 'lineage.json'
    if not path.is_file() or not lineage_path.is_file():
        raise FileNotFoundError(f'Chưa có processed data: {base}')
    lineage = json.loads(lineage_path.read_text(encoding='utf-8'))
    if lineage.get('snapshot') != snapshot:
        raise ValueError('Snapshot mismatch in lineage')
    raw_manifest = root/'data'/'raw'/snapshot/'manifest.json'
    if not raw_manifest.is_file():
        raise FileNotFoundError('Không có manifest của Raw Data')
    actual = hashlib.sha256(raw_manifest.read_bytes()).hexdigest()
    if actual != lineage.get('sourceManifestSha256'):
        raise ValueError('Raw manifest checksum không khớp lineage')
    # This does not replace validating every raw JSONL against its own checksum.
    df = pd.read_parquet(path)
    return df, lineage, actual


def audit_frame(frame: pd.DataFrame) -> list[str]:
    errors = []
    necessary = set(MODEL_FEATURES+[LABEL, PREDICTED_AT, SCHEDULED_AT, 'appointment_code'])
    absent = sorted(necessary-set(frame.columns))
    if absent:
        return ['Thiếu cột: '+', '.join(absent)]
    if frame.empty:
        return ['Dataset rỗng']
    if frame['appointment_code'].isna().any() or frame['appointment_code'].duplicated().any():
        errors.append('appointment_code bị thiếu hoặc trùng')
    labels = set(frame[LABEL].dropna().unique().tolist())
    if labels != {0, 1} or frame[LABEL].isna().any():
        errors.append(f'Nhãn chưa đúng 0/1 hoặc thiếu: {labels}')
    for col in NUMERIC_FEATURES:
        values = pd.to_numeric(frame[col],errors='coerce')
        if not np.isfinite(values).all():
            errors.append(f'{col} thiếu hoặc không hữu hạn')
    booked = pd.to_datetime(frame[PREDICTED_AT],utc=True,errors='coerce')
    scheduled = pd.to_datetime(frame[SCHEDULED_AT],utc=True,errors='coerce')
    if booked.isna().any() or scheduled.isna().any() or (scheduled<booked).any():
        errors.append('Mốc booked_at/scheduled_at thiếu hoặc sai thứ tự')
    history = pd.to_numeric(frame['prior_resolved_appointments'],errors='coerce')
    misses = pd.to_numeric(frame['prior_no_show_count'],errors='coerce')
    rates = pd.to_numeric(frame['prior_no_show_rate'],errors='coerce')
    if (history<0).any() or (misses<0).any() or (misses>history).any():
        errors.append('Lịch sử vắng hẹn không hợp lệ')
    if ((rates<0)|(rates>1)).any():
        errors.append('prior_no_show_rate ngoài khoảng [0,1]')
    # IMPORTANT: Cannot prove true point-in-time correctness from final-state records.
    return errors


def temporal_split(frame: pd.DataFrame, cfg: SplitConfig):
    val_cut = pd.Timestamp(cfg.validation_start)
    test_cut = pd.Timestamp(cfg.test_start)
    if val_cut.tzinfo is None or test_cut.tzinfo is None or val_cut>=test_cut:
        raise ValueError('Cutoffs must be increasing timezone-aware timestamps')
    booked = pd.to_datetime(frame[PREDICTED_AT],utc=True,errors='coerce')
    scheduled = pd.to_datetime(frame[SCHEDULED_AT],utc=True,errors='coerce')
    mature = scheduled+pd.Timedelta(hours=cfg.label_maturity_hours)
    train_mask=(booked < val_cut)&(mature<=val_cut)
    val_mask=(booked>=val_cut)&(booked<test_cut)&(mature<=test_cut)
    test_mask=booked>=test_cut
    used=train_mask|val_mask|test_mask
    return {
        'train':frame.loc[train_mask].copy(),
        'validation':frame.loc[val_mask].copy(),
        'test':frame.loc[test_mask].copy(),
        'excluded':frame.loc[~used].copy(),
    }


def build_audit(frame: pd.DataFrame, cfg: SplitConfig, snapshot: str) -> dict:
    errors = audit_frame(frame)
    if errors:
        return {'snapshot':snapshot,'experimentAllowed':False,
                'productionReady':False,'errors':errors}
    groups = temporal_split(frame,cfg)
    counts = {}
    for name, sub in groups.items():
        counts[name]={'rows':int(len(sub)),
                      'noShow':int(sub[LABEL].sum()),
                      'nonNoShow':int((sub[LABEL]==0).sum())}
    for name in ('train','validation','test'):
        if counts[name]['rows']<100 or counts[name]['noShow']<10 or counts[name]['nonNoShow']<10:
            errors.append(f'Tập {name} quá nhỏ hoặc thiếu nhãn')
    return {'snapshot':snapshot, 'experimentAllowed':not errors,
            'productionReady':False, 'errors':errors,
            'splitConfig':asdict(cfg), 'splitCounts':counts,
            'modelFeatures':MODEL_FEATURES,
            'warnings':[
                'Dữ liệu giả lập theo các giả định của generator v2; không suy rộng sang bệnh viện thật.',
                'lineage.json hiện có TRAINING_READY=false là cờ cố định từ pipeline Bài 3.',
                'updatedAt chỉ là proxy của thời điểm label lịch sử được biết; không phải event timestamp thực tế.',
                'Đang giả định nhãn được biết muộn nhất sau giờ khám 24 giờ; phải thay bằng mốc lịch sử thật.',
                'Không sử dụng appointment_code, booked_at_utc, scheduled_at_utc làm model features.',
                'Dự đoán chỉ hỗ trợ sắp lịch, không tự động hủy hay chiếm slot đã xác nhận.',
            ]}


def make_preprocessor():
    numeric = Pipeline([('imputer',SimpleImputer(strategy='median')),
                        ('scaler',StandardScaler())])
    categorical=Pipeline([('imputer',SimpleImputer(strategy='most_frequent')),
                          ('onehot',OneHotEncoder(handle_unknown='ignore'))])
    return ColumnTransformer([('numeric',numeric,NUMERIC_FEATURES),
                              ('categorical',categorical,CATEGORICAL_FEATURES)])


def candidates():
    return {
        'dummy_prior': Pipeline([('prep',make_preprocessor()),
                                 ('model',DummyClassifier(strategy='prior'))]),
        'logistic_regression': Pipeline([('prep',make_preprocessor()),
            ('model',LogisticRegression(max_iter=2000,random_state=42))]),
        'random_forest': Pipeline([('prep',make_preprocessor()),
            ('model',RandomForestClassifier(n_estimators=180,max_depth=7,
                    min_samples_leaf=8,random_state=42,n_jobs=-1))]),
    }


def model_metrics(y_true, probabilities) -> dict:
    y_true=np.asarray(y_true).astype(int)
    probabilities=np.asarray(probabilities).astype(float)
    pred=(probabilities>=0.5).astype(int)
    if len(np.unique(y_true))!=2:
        raise ValueError('Cần đủ cả hai nhãn để tính AUC')
    return {
        'rows':int(len(y_true)),
        'noShowRate':round(float(y_true.mean()),5),
        'prAucAveragePrecision':round(float(average_precision_score(y_true,probabilities)),5),
        'rocAuc':round(float(roc_auc_score(y_true,probabilities)),5),
        'brierScoreLowerBetter':round(float(brier_score_loss(y_true,probabilities)),5),
        'precisionAtThreshold0_5':round(float(precision_score(y_true,pred,zero_division=0)),5),
        'recallAtThreshold0_5':round(float(recall_score(y_true,pred,zero_division=0)),5),
        'f1AtThreshold0_5':round(float(f1_score(y_true,pred,zero_division=0)),5),
    }


def train_models(frame: pd.DataFrame, cfg: SplitConfig, snapshot: str):
    audit=build_audit(frame,cfg,snapshot)
    if not audit['experimentAllowed']:
        raise ValueError('Training audit chưa đạt: '+', '.join(audit['errors']))
    parts=temporal_split(frame,cfg)
    tr,val,test=(parts[x] for x in ('train','validation','test'))
    fitted={}
    comparisons={}
    for name, model in candidates().items():
        model.fit(tr[MODEL_FEATURES],tr[LABEL].astype(int))
        probs=model.predict_proba(val[MODEL_FEATURES])[:,1]
        comparisons[name]=model_metrics(val[LABEL],probs)
        fitted[name]=model
    # Choose model by validation PR-AUC, tie-break using (lower) Brier.
    selected=max(comparisons, key=lambda n:(comparisons[n]['prAucAveragePrecision'],
                                           -comparisons[n]['brierScoreLowerBetter']))
    # Never refit or tune based on test results.
    prob=fitted[selected].predict_proba(test[MODEL_FEATURES])[:,1]
    test_metrics=model_metrics(test[LABEL],prob)
    metrics={'snapshot':snapshot,'syntheticDemoOnly':True,
             'modelSelection':'validation PR-AUC; tie break validation Brier score',
             'selectedModel':selected,'validationModels':comparisons,
             'heldOutTest':test_metrics,'audit':audit,
             'notes':[
                 'Test is evaluated only once on the model selected via validation.',
                 'Accuracy alone is misleading with an imbalanced No-Show label.',
                 'Use only for research; synthetic labels cannot prove real-world performance.',
                 'The model must not release confirmed appointments based on No-Show probability.',
             ]}
    return fitted[selected],metrics
