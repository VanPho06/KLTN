"""Bài 15: compare fixed-start vs event-driven CP-SAT replanning (synthetic only)."""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src'))

from shms_ai_integration.bridge import (build_assisted_scenario, fixed_start_realization_audit,
                                         load_explicit_map, load_regression_artifacts)
from shms_ai_optimization.benchmark import make_stress_scenario, fairness
from shms_ai_optimization.dynamic import simulate_rolling_replan, scaled_truth
from shms_ai_optimization.fcfs import schedule_fcfs
from shms_ai_optimization.journey import optimize_journey


def main() -> None:
    parser = argparse.ArgumentParser(description='Synthetic event-triggered rescheduling; never writes SHMS DB')
    parser.add_argument('--snapshot', default='demo_002')
    parser.add_argument('--patients', type=int, default=6)
    parser.add_argument('--repetition', type=int, default=1)
    parser.add_argument('--mapping', default='docs/B13_SERVICE_MAP.example.json')
    parser.add_argument('--priority-proxy')
    parser.add_argument('--research-use-first-priority', action='store_true')
    parser.add_argument('--duration-buffer', type=int, default=5)
    parser.add_argument('--result-buffer', type=int, default=0)
    parser.add_argument('--fair-slack', type=int, default=None)
    parser.add_argument('--max-seconds', type=float, default=3.0,
                        help='Per CP-SAT solve or replan, seconds [0.1,120]')
    parser.add_argument('--max-replans', type=int, default=30)
    parser.add_argument('--diagnose-on-failure', action='store_true',
                        help='After an INFEASIBLE capped replan, probe SAME snapshot without cap (diagnosis only)')
    parser.add_argument('--realization-multipliers', default='1.0,1.15,1.3')
    parser.add_argument('--output-tag', default='b15_rolling')
    args = parser.parse_args()
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,60}', args.output_tag):
        parser.error('Invalid output tag')
    if args.priority_proxy and args.research_use_first_priority:
        parser.error('Specify only one priority proxy')
    if not 0.1 <= args.max_seconds <= 120:
        parser.error('max-seconds must be [0.1,120]')
    if args.fair_slack is not None and not 0 <= args.fair_slack <= 240:
        parser.error('fair-slack must be [0,240]')
    if not 0 <= args.max_replans <= 100:
        parser.error('max-replans must be [0,100]')
    try:
        factors = [float(v.strip()) for v in args.realization_multipliers.split(',')]
        if not factors or len(set(factors)) != len(factors) or not all(1.0 <= v <= 2.0 for v in factors):
            raise ValueError('Invalid durations')
    except ValueError:
        parser.error('realization-multipliers must be distinct floats in [1,2]')
    models = load_regression_artifacts(ROOT, args.snapshot)
    map_path = (ROOT / args.mapping).resolve()
    if not map_path.is_relative_to(ROOT.resolve()):
        parser.error('Mapping must be inside project')
    mapping = load_explicit_map(map_path)
    priority = args.priority_proxy
    if args.research_use_first_priority:
        choices = models['examination_duration']['categories'].get('priority_class', [])
        if not choices:
            raise ValueError('Model has no fitted priority class')
        priority = choices[0]

    original = make_stress_scenario(patients=args.patients, repetition=args.repetition)
    fcfs = schedule_fcfs(original)
    if fcfs['status'] != 'FEASIBLE':
        raise RuntimeError('FCFS must be FEASIBLE to define fairness reference')
    cap = None if args.fair_slack is None else fairness(fcfs)['maxInitialWaitMinutes'] + args.fair_slack
    ml_input, provenance = build_assisted_scenario(
        original, models, mapping, priority_proxy=priority, fcfs_reference=fcfs,
        enable_future_cls_proxy=False,
        duration_buffer=args.duration_buffer, result_buffer=args.result_buffer,
    )
    kwargs = {'max_seconds': args.max_seconds}
    if cap is not None:
        kwargs['max_initial_wait_minutes'] = cap
    initial = {'original': optimize_journey(original, **kwargs),
               'ml_assisted': optimize_journey(ml_input, **kwargs)}
    if not all(p['status'] in ('OPTIMAL', 'FEASIBLE') for p in initial.values()):
        raise RuntimeError('At least one initial plan has no feasible solution; choose looser fair cap')

    results = []
    for factor in factors:
        truth = scaled_truth(original, factor)
        outcomes = {}
        for key, input_scenario in [('original', original), ('ml_assisted', ml_input)]:
            fixed = fixed_start_realization_audit(truth, initial[key])
            dynamic = simulate_rolling_replan(
                original, input_scenario, initial[key], factor=factor,
                max_seconds=args.max_seconds, max_replans=args.max_replans,
                max_initial_wait_minutes=cap,
                diagnose_on_failure=args.diagnose_on_failure,
            )
            outcomes[key] = {'fixedStart': fixed, 'rolling': dynamic}
        a, b = outcomes['original']['rolling'], outcomes['ml_assisted']['rolling']
        compare = {'comparable': a['status'] == 'COMPLETE' and b['status'] == 'COMPLETE'}
        if compare['comparable']:
            compare.update({
                'originalTotalJourneyMinutes': a['metrics']['totalJourneyMinutes'],
                'mlTotalJourneyMinutes': b['metrics']['totalJourneyMinutes'],
                'mlMinusOriginalMinutes': b['metrics']['totalJourneyMinutes']-a['metrics']['totalJourneyMinutes'],
            })
        else:
            compare['reason'] = 'At least one rolling policy was not safely completed'
        results.append({'durationMultiplier': factor, 'methods': outcomes,
                        'mlVsOriginalSameRealization': compare})
        print(f'factor={factor:.2f} fixedOriginalViolation={fixed.get("anyViolation")} '
              f'rollingOriginal={a["status"]} rollingMl={b["status"]} '
              f'replans={a["replanCount"]}/{b["replanCount"]}', flush=True)

    result = {'scenarioId': original['scenarioId'], 'snapshot': args.snapshot,
              'initialPlanStatus': {k:v['status'] for k,v in initial.items()},
              'initialPlanSummaries': {k:v.get('summary') for k,v in initial.items()},
              'assumptions': {'fairnessCapMinutes': cap, 'priorityProxy': priority,
                              'durationBufferMinutes': args.duration_buffer,
                              'modelServiceMap': mapping,
                              'durationMultipliers': factors,
                              'etaDisclosure': 'At planned end of each overrun, simulator reveals actual end; future steps use planning durations.',
                              'resultReleaseLagsScaled': False,
                              'pastCommittedAppointmentsProtected': False,
                              'noClinicalOrProductionDeployment': True,
                              'diagnosticProbeOnFailure': args.diagnose_on_failure},
              'selectedModels': {k:v['metrics']['selectedModel'] for k,v in models.items()},
              'modelCoverage': provenance['counts'], 'realizations': results,
              'syntheticDemoOnly': True, 'productionReady': False}
    out = ROOT / 'data' / 'reports' / 'dynamic_rescheduling' / f'{args.snapshot}_{original["scenarioId"]}_{args.output_tag}.json'
    out.parent.mkdir(parents=True, exist_ok=True)
    if out.exists():
        raise FileExistsError(f'Existing report; use different --output-tag: {out}')
    out.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding='utf-8')
    print(json.dumps({
        'scenarioId': result['scenarioId'],
        'fairnessCapMinutes': cap,
        'modelCoverage': provenance['counts'],
        'realizations': [{
            'multiplier': row['durationMultiplier'],
            'originalRollingStatus': row['methods']['original']['rolling']['status'],
            'mlRollingStatus': row['methods']['ml_assisted']['rolling']['status'],
            'originalReplanCount': row['methods']['original']['rolling']['replanCount'],
            'mlReplanCount': row['methods']['ml_assisted']['rolling']['replanCount'],
            'comparison': row['mlVsOriginalSameRealization'],
        } for row in results],
        'syntheticDemoOnly': True, 'productionReady': False,
    }, ensure_ascii=False, indent=2))
    print(f'Report saved: {out}')


if __name__ == '__main__':
    main()
