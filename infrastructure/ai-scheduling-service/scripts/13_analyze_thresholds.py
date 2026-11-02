"""Bài 6: read-only evaluation of a trusted local synthetic No-Show model.

IMPORTANT: analyze VALIDATION only. Never use the already-inspected TEST split
for threshold selection, fitting calibration, or reporting new unbiased results.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src'))

import joblib
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from sklearn.metrics import (average_precision_score, brier_score_loss,
                             precision_recall_curve, roc_auc_score)
from shms_ai_training.noshow import MODEL_FEATURES, SplitConfig, read_processed, temporal_split


def confusion_at_threshold(y_true, probabilities, threshold: float) -> dict:
    """Confusion matrix and precision/recall/F1/F2 for a chosen threshold."""
    if not 0 < threshold <= 1:
        raise ValueError('threshold must be in (0,1]')
    y = np.asarray(y_true, dtype=int)
    p = np.asarray(probabilities, dtype=float)
    if y.ndim != 1 or p.ndim != 1 or len(y) != len(p) or not len(y):
        raise ValueError('y_true and probabilities must be non-empty matching vectors')
    if not np.isin(y, [0,1]).all() or not np.isfinite(p).all() or ((p<0)|(p>1)).any():
        raise ValueError('Invalid binary labels or probability values')
    pred = p >= threshold
    tp = int(((y == 1) & pred).sum())
    fp = int(((y == 0) & pred).sum())
    tn = int(((y == 0) & ~pred).sum())
    fn = int(((y == 1) & ~pred).sum())
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    f2 = 5 * precision * recall / (4 * precision + recall) if 4 * precision + recall else 0.0
    return {'threshold': round(float(threshold), 5),
            'tp':tp,'fp':fp,'tn':tn,'fn':fn,
            'predictedPositive':tp+fp,
            'precision':round(precision,5),
            'recall':round(recall,5),
            'f1':round(f1,5), 'f2':round(f2,5)}


def select_validation_threshold(y_true, probabilities):
    """Illustrative F2 selection over pre-declared candidate grid on validation."""
    candidates = [round(i / 100, 2) for i in range(1, 100)]
    rows = [confusion_at_threshold(y_true, probabilities, t) for t in candidates]
    # Tie-break deterministically: higher precision then higher threshold.
    best = max(rows, key=lambda r: (r['f2'], r['precision'], r['threshold']))
    return best, rows


def top_fraction_metrics(y_true, probabilities, fraction=0.10):
    """Validation risk ranking only, not permission to change a booked appointment."""
    y = np.asarray(y_true, dtype=int)
    p = np.asarray(probabilities, dtype=float)
    k = max(1, int(np.ceil(len(y) * fraction)))
    idx = np.argsort(-p, kind='stable')[:k]
    found = int(y[idx].sum())
    positive = int(y.sum())
    prevalence = float(y.mean())
    precision = float(found / k)
    return {'shareReviewed':fraction,'appointmentsReviewed':k,
            'trueNoShowInReviewed':found,
            'precisionAtTopFraction':round(precision,5),
            'recallAtTopFraction':round(found/positive,5) if positive else 0.0,
            'liftOverBaseRate':round(precision/prevalence,5) if prevalence else None}


def calibration_bins(y_true, probabilities, number_of_bins=10):
    """Descriptive validation reliability bins; does NOT fit a calibrator."""
    y=np.asarray(y_true,dtype=int)
    p=np.asarray(probabilities,dtype=float)
    groups=np.minimum((p*number_of_bins).astype(int),number_of_bins-1)
    bins=[]
    for i in range(number_of_bins):
        mask=groups==i
        if mask.sum():
            bins.append({'interval':f'[{i/number_of_bins:.1f}, {(i+1)/number_of_bins:.1f}{"]" if i==number_of_bins-1 else ")"}',
                         'count':int(mask.sum()),'meanPredictedProbability':round(float(p[mask].mean()),5),
                         'observedNoShowRate':round(float(y[mask].mean()),5)})
    return bins


def save_plots(directory:Path, y_true, probabilities, table, bins):
    vals = pd.DataFrame(table)
    fig, ax=plt.subplots(figsize=(9,5))
    for col, text in [('precision','Precision'),('recall','Recall'),('f2','F2')]:
        ax.plot(vals['threshold'],vals[col],label=text)
    ax.set(xlabel='Prediction threshold',ylabel='Validation score',title='Validation: threshold trade-offs')
    ax.legend()
    ax.grid(alpha=.2)
    fig.tight_layout()
    fig.savefig(directory/'01_threshold_metrics.png',dpi=160)
    plt.close(fig)

    precision,recall,_=precision_recall_curve(y_true,probabilities)
    fig, ax=plt.subplots(figsize=(8,5))
    ax.plot(recall,precision)
    ax.axhline(np.mean(y_true),linestyle='--',label='No-Show base rate')
    ax.set(xlabel='Recall',ylabel='Precision',title='Validation: Precision-Recall curve',xlim=(0,1),ylim=(0,1))
    ax.legend()
    ax.grid(alpha=.2)
    fig.tight_layout()
    fig.savefig(directory/'02_validation_pr_curve.png',dpi=160)
    plt.close(fig)

    fig, ax=plt.subplots(figsize=(7,5))
    ax.plot([0,1],[0,1],linestyle='--',label='Perfect calibration')
    ax.scatter([b['meanPredictedProbability'] for b in bins],
               [b['observedNoShowRate'] for b in bins],
               s=[25+6*b['count']**0.5 for b in bins],label='Observed bins')
    ax.set(xlabel='Mean predicted probability',ylabel='Observed No-Show rate',
           title='Validation: calibration diagnostic',xlim=(0,1),ylim=(0,1))
    ax.legend()
    ax.grid(alpha=.2)
    fig.tight_layout()
    fig.savefig(directory/'03_validation_calibration.png',dpi=160)
    plt.close(fig)


def main():
    parser=argparse.ArgumentParser(description='Bài 6: validation-only threshold analysis')
    parser.add_argument('--snapshot',default='demo_002')
    args=parser.parse_args()
    frame,lineage,raw_sha=read_processed(ROOT,args.snapshot)
    artifact_dir=ROOT/'artifacts'/'noshow'/f'{args.snapshot}_experiment_v1'
    model_path=artifact_dir/'model.joblib'
    metrics_path=artifact_dir/'metrics.json'
    if not model_path.is_file() or not metrics_path.is_file():
        raise SystemExit(f'Chưa có artifact Bài 5 trong: {artifact_dir}')
    previous=json.loads(metrics_path.read_text(encoding='utf-8'))
    sha=hashlib.sha256((ROOT/'data'/'processed'/args.snapshot/'lineage.json').read_bytes()).hexdigest()
    if (previous.get('snapshot')!=args.snapshot or
        previous.get('sourceRawManifestSha256')!=raw_sha or
        previous.get('sourceLineageSha256')!=sha):
        raise SystemExit('Artifact Bài 5 không khớp snapshot/lineage hiện tại; dừng an toàn.')
    if previous.get('syntheticDemoOnly') is not True:
        raise SystemExit('Script chỉ dành cho nghiên cứu dữ liệu mô phỏng.')
    parts=temporal_split(frame,SplitConfig())
    validation=parts['validation']
    if not len(validation) or validation['label_no_show'].nunique()!=2:
        raise SystemExit('Validation rỗng hoặc thiếu một trong hai nhãn.')
    if len(validation)!=previous['validationModels'][previous['selectedModel']]['rows']:
        raise SystemExit('Số dòng Validation không khớp với Bài 5.')

    # joblib deserialization is unsafe for untrusted files: load ONLY artifacts you created.
    model=joblib.load(model_path)
    prob=model.predict_proba(validation[MODEL_FEATURES])[:,1]
    y=validation['label_no_show'].to_numpy(dtype=int)
    average_precision=float(average_precision_score(y,prob))
    prev_val_ap=previous['validationModels'][previous['selectedModel']]['prAucAveragePrecision']
    if abs(average_precision-prev_val_ap)>0.00002:
        raise SystemExit('Model hiện tại tạo PR-AUC khác Bài 5; dừng để kiểm tra artifact.')

    selected,rows=select_validation_threshold(y,prob)
    baseline=confusion_at_threshold(y,prob,0.5)
    ranking=top_fraction_metrics(y,prob)
    bins=calibration_bins(y,prob)
    output=ROOT/'data'/'reports'/f'{args.snapshot}_threshold_analysis'
    if output.exists():
        raise SystemExit(f'Đã có báo cáo; không ghi đè: {output}')
    output.mkdir(parents=True,exist_ok=False)
    pd.DataFrame(rows).to_csv(output/'threshold_table.csv',index=False,encoding='utf-8-sig')
    pd.DataFrame(bins).to_csv(output/'calibration_bins.csv',index=False,encoding='utf-8-sig')
    save_plots(output,y,prob,rows,bins)
    summary={
        'snapshot':args.snapshot,'selectedModel':previous['selectedModel'],
        'dataset':'synthetic demo only', 'split':'validation only',
        'validationRows':len(validation),'validationNoShowRate':round(float(y.mean()),5),
        'validationAveragePrecision':round(average_precision,5),
        'validationRocAuc':round(float(roc_auc_score(y,prob)),5),
        'validationBrierScoreLowerBetter':round(float(brier_score_loss(y,prob)),5),
        'threshold_0_5':baseline,'illustrativeBestValidationF2Threshold':selected,
        'top10PercentRanking':ranking,
        'calibrationBins':bins,
        'notes':[
            'Chỉ sử dụng Validation; không đọc nhãn Test để lựa chọn ngưỡng.',
            'Ngưỡng tối ưu F2 trên cùng Validation chỉ mang tính thăm dò và dễ bị overfit.',
            'Test đã được xem ở Bài 5; để báo cáo đánh giá cuối độc lập cần thêm kỳ dữ liệu mới.',
            'Calibration là biểu đồ chẩn đoán, chưa hề fit model hiệu chỉnh xác suất.',
            'Synthetic data không chứng minh hiệu quả dự đoán trên người bệnh thật.',
            'Không dùng điểm No-Show để hủy hoặc giải phóng lịch đã xác nhận.',
        ]}
    (output/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({
        'outputDir':str(output),'split':'validation only','selectedModel':previous['selectedModel'],
        'validationRows':summary['validationRows'],'validationAveragePrecision':summary['validationAveragePrecision'],
        'threshold0_5':baseline,'illustrativeBestF2Threshold':selected,
        'top10PercentRanking':ranking,'productionReady':False},ensure_ascii=False,indent=2))


if __name__=='__main__':
    main()
