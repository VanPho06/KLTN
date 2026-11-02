"""Run Bài 13 what-if: trained regressors -> research scenario -> fairness-aware CP-SAT."""
from __future__ import annotations
import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src'))
from shms_ai_integration.bridge import (
    load_regression_artifacts, load_explicit_map, build_assisted_scenario,
    fixed_start_realization_audit,
)
from shms_ai_optimization.benchmark import make_stress_scenario, fairness
from shms_ai_optimization.fcfs import schedule_fcfs
from shms_ai_optimization.journey import optimize_journey, verify_solution


def compact(report: dict) -> dict:
    if report.get('status') not in ('OPTIMAL', 'FEASIBLE'):
        return {'status': report.get('status'), 'reason': report.get('reason')}
    return {'status': report['status'], 'totalJourneyMinutes': report['summary']['totalJourneyMinutes'],
            'objectiveValue': report['objectiveValue'],
            'maxInitialWaitMinutes': fairness(report)['maxInitialWaitMinutes'],
            'meanInitialWaitMinutes': fairness(report)['meanInitialWaitMinutes']}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--snapshot', default='demo_002')
    parser.add_argument('--patients', type=int, default=6)
    parser.add_argument('--repetition', type=int, default=1)
    parser.add_argument('--max-seconds', type=float, default=5.0)
    parser.add_argument('--mapping', default='docs/B13_SERVICE_MAP.example.json')
    parser.add_argument('--priority-proxy', default=None,
                        help='Explicit model-known class; actual scenario has no priority field')
    parser.add_argument('--research-use-first-priority', action='store_true',
                        help='Use first fitted class as explicit synthetic proxy, NEVER for real SHMS')
    parser.add_argument('--enable-cls-proxy', action='store_true',
                        help='Use FCFS step end as FUTURE proxy for performedAt (research only)')
    parser.add_argument('--duration-buffer', type=int, default=0)
    parser.add_argument('--result-buffer', type=int, default=0)
    parser.add_argument('--fair-slack', type=int, default=None,
                        help='If specified, cap initial wait at FCFS max initial wait + slack')
    parser.add_argument('--output-tag', default='demo_first')
    args = parser.parse_args()
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,60}', args.output_tag):
        parser.error('Invalid output-tag')
    if args.priority_proxy and args.research_use_first_priority:
        parser.error('Choose priority proxy OR first fitted priority, not both')
    if args.fair_slack is not None and (args.fair_slack < 0 or args.fair_slack > 240):
        parser.error('fair-slack must be in [0,240]')
    if not 0.1 <= args.max_seconds <= 120:
        parser.error('max-seconds must be in [0.1,120]')

    models = load_regression_artifacts(ROOT, args.snapshot)
    mapping_path = (ROOT / args.mapping).resolve()
    # Do not read arbitrary paths outside project; mapping is project-controlled demo only.
    if not mapping_path.is_relative_to(ROOT.resolve()):
        parser.error('Mapping must be inside the project root')
    explicit_map = load_explicit_map(mapping_path)
    priority = args.priority_proxy
    if args.research_use_first_priority:
        labels = models['examination_duration']['categories'].get('priority_class', [])
        if not labels:
            raise ValueError('No fitted priority category')
        priority = labels[0]

    scenario = make_stress_scenario(patients=args.patients, repetition=args.repetition)
    fcfs = schedule_fcfs(scenario)
    if fcfs['status'] != 'FEASIBLE':
        raise RuntimeError('FCFS reference is UNSCHEDULED: cannot establish reference')
    cap = None
    if args.fair_slack is not None:
        cap = fairness(fcfs)['maxInitialWaitMinutes'] + args.fair_slack
    kwargs = {'max_seconds': args.max_seconds}
    if cap is not None:
        kwargs['max_initial_wait_minutes'] = int(cap)

    original = optimize_journey(scenario, **kwargs)
    assisted_scenario, provenance = build_assisted_scenario(
        scenario, models, explicit_map, priority_proxy=priority,
        fcfs_reference=fcfs, enable_future_cls_proxy=args.enable_cls_proxy,
        duration_buffer=args.duration_buffer, result_buffer=args.result_buffer)
    assisted = optimize_journey(assisted_scenario, **kwargs)
    for data, report in [(scenario, original), (assisted_scenario, assisted)]:
        if report['status'] in ('OPTIMAL', 'FEASIBLE'):
            verify_solution(data, report)
    result = {
        'snapshot': args.snapshot, 'scenarioId': scenario['scenarioId'],
        'selectedRegressors': {k:v['metrics']['selectedModel'] for k,v in models.items()},
        'priorityProxy': priority,
        'assumptions': {'serviceMapping': explicit_map, 'futureClsPerformedAtProxy': args.enable_cls_proxy,
                        'durationBufferMinutes': args.duration_buffer,
                        'resultBufferMinutes': args.result_buffer,
                        'fixedFairnessCapMinutes': cap},
        'fcfsOriginalInput': compact(fcfs),
        'cpSatOriginalInput': compact(original),
        'cpSatMlAssistedInput': compact(assisted),
        'sourceCoverage': provenance['counts'],
        'fixedStartAgainstOriginalSyntheticDurations': fixed_start_realization_audit(scenario, assisted),
        'importantInterpretation': [
            'The original and assisted solver objectives CANNOT be compared as real improvement: input durations differ.',
            'Evaluation against original synthetic durations is fixed-start stress test, not production execution.',
            'Exam model is trained for arrival-time inference, using planned arrival as a proxy here.',
            'CLS model is trained for performedAt inference; future FCFS end is opt-in research proxy only.',
            'Never use model predictions to override confirmed S2 reservations or clinical constraints.',
            'Out-of-vocabulary mappings and missing input always fall back to synthetic original durations.',
            'Only trusted locally generated joblib artifacts may be loaded; joblib can execute code.',
        ],
        'provenance': provenance,
        'syntheticDemoOnly': True, 'productionReady': False,
    }
    out = ROOT / 'data' / 'reports' / 'ml_cpsat' / f'{args.snapshot}_{scenario["scenarioId"]}_{args.output_tag}.json'
    out.parent.mkdir(parents=True, exist_ok=True)
    if out.exists():
        raise FileExistsError(f'Report exists, change --output-tag: {out}')
    out.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    summary = {key: result[key] for key in (
        'snapshot', 'scenarioId', 'selectedRegressors', 'priorityProxy', 'assumptions',
        'fcfsOriginalInput', 'cpSatOriginalInput', 'cpSatMlAssistedInput',
        'sourceCoverage', 'fixedStartAgainstOriginalSyntheticDurations',
        'syntheticDemoOnly', 'productionReady')}
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    print(f'Report saved: {out}')

if __name__ == '__main__':
    main()
