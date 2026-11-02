"""Bài 14: paired evaluation of original vs ML-assisted scheduling on synthetic truth."""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src'))

from shms_ai_integration.bridge import load_regression_artifacts, load_explicit_map, build_assisted_scenario
from shms_ai_integration.evaluation import evaluate_pairs
from shms_ai_optimization.benchmark import make_stress_scenario, fairness
from shms_ai_optimization.fcfs import schedule_fcfs
from shms_ai_optimization.journey import optimize_journey


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--snapshot', default='demo_002')
    parser.add_argument('--patients', type=int, default=6)
    parser.add_argument('--repetition', type=int, default=1)
    parser.add_argument('--max-seconds', type=float, default=10.0)
    parser.add_argument('--mapping', default='docs/B13_SERVICE_MAP.example.json')
    parser.add_argument('--priority-proxy')
    parser.add_argument('--research-use-first-priority', action='store_true')
    parser.add_argument('--enable-cls-proxy', action='store_true')
    parser.add_argument('--duration-buffer', type=int, default=5)
    parser.add_argument('--result-buffer', type=int, default=0)
    fair = parser.add_mutually_exclusive_group()
    fair.add_argument('--fair-slack', type=int, default=None)
    fair.add_argument('--no-fair-cap', action='store_true')
    parser.add_argument('--realization-multipliers', default='1.0,1.15,1.3')
    parser.add_argument('--output-tag', default='b14_eval')
    args = parser.parse_args()
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,60}', args.output_tag):
        parser.error('Invalid output tag')
    if args.priority_proxy and args.research_use_first_priority:
        parser.error('Only one priority proxy method may be specified')
    if not 0.1 <= args.max_seconds <= 120:
        parser.error('max-seconds must be [0.1,120]')
    if args.fair_slack is not None and not 0 <= args.fair_slack <= 240:
        parser.error('fair-slack must be [0,240]')
    try:
        multipliers = [float(v.strip()) for v in args.realization_multipliers.split(',')]
        if not multipliers or len(set(multipliers)) != len(multipliers) or any(not 1.0 <= v <= 2.0 for v in multipliers):
            raise ValueError('Invalid list')
    except ValueError:
        parser.error('Multipliers must be unique floating point values in [1.0,2.0]')

    models = load_regression_artifacts(ROOT, args.snapshot)
    path = (ROOT / args.mapping).resolve()
    if not path.is_relative_to(ROOT.resolve()):
        parser.error('Mapping must be inside project')
    mapping = load_explicit_map(path)
    priority = args.priority_proxy
    if args.research_use_first_priority:
        classes = models['examination_duration']['categories'].get('priority_class', [])
        if not classes:
            raise ValueError('No fitted priority classes')
        priority = classes[0]
    original = make_stress_scenario(patients=args.patients, repetition=args.repetition)
    fcfs_original = schedule_fcfs(original)
    if fcfs_original['status'] != 'FEASIBLE':
        raise RuntimeError('Original FCFS unavailable; cannot establish fairness reference')
    cap = None if args.no_fair_cap or args.fair_slack is None else int(fairness(fcfs_original)['maxInitialWaitMinutes']+args.fair_slack)
    kwargs = {'max_seconds': args.max_seconds}
    if cap is not None:
        kwargs['max_initial_wait_minutes'] = cap
    ml_input, provenance = build_assisted_scenario(
        original, models, mapping, priority_proxy=priority, fcfs_reference=fcfs_original,
        enable_future_cls_proxy=args.enable_cls_proxy,
        duration_buffer=args.duration_buffer, result_buffer=args.result_buffer,
    )
    plans = {'fcfs_original': fcfs_original,
             'cp_sat_original': optimize_journey(original, **kwargs),
             'fcfs_ml_input': schedule_fcfs(ml_input),
             'cp_sat_ml_input': optimize_journey(ml_input, **kwargs)}
    result = evaluate_pairs(original, ml_input, plans, multipliers, fairness_cap_minutes=cap)
    result.update({
        'snapshot': args.snapshot,
        'methodStatuses': {k: v.get('status') for k,v in plans.items()},
        'assumptions': {'priorityProxy': priority, 'durationBufferMinutes': args.duration_buffer,
                        'resultBufferMinutes': args.result_buffer, 'fixedFairnessCapMinutes': cap,
                        'serviceMapping': mapping, 'futureClsPerformedAtProxy': args.enable_cls_proxy},
        'modelCoverage': provenance['counts'],
        'selectedModels': {k:v['metrics']['selectedModel'] for k,v in models.items()},
        'provenance': provenance,
    })
    output = ROOT/'data'/'reports'/'ml_cpsat_evaluation'/f'{args.snapshot}_{original["scenarioId"]}_{args.output_tag}.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.exists():
        raise FileExistsError(f'Report exists; change --output-tag: {output}')
    output.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding='utf-8')
    compact = {
        'scenarioId': result['scenarioId'], 'selectedModels': result['selectedModels'],
        'modelCoverage': result['modelCoverage'], 'methodStatuses': result['methodStatuses'],
        'fairnessCapMinutes': cap,
        'planningComparisonOnSameInputs': result['planningComparisonOnSameInputs'],
        'fixedStartSensitivityOnSameRealizedDurations': [
            {'durationMultiplier':row['durationMultiplier'],
             'valid':{k:v['validUnderFixedStarts'] for k,v in row['outcomes'].items()},
             'cpSatMlVsOriginalSameRealization':row['cpSatMlVsOriginalSameRealization']}
            for row in result['fixedStartSensitivityOnSameRealizedDurations']],
        'syntheticDemoOnly': True, 'productionReady': False,
    }
    print(json.dumps(compact, indent=2, ensure_ascii=False))
    print(f'Report saved: {output}')

if __name__=='__main__':
    main()
