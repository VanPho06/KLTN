"""Bài 12: independent fairness study, no SHMS writes or model retraining."""
from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src'))

from shms_ai_optimization.benchmark import make_stress_scenario
from shms_ai_optimization.fairness import compare_fairness, aggregate_fairness


def int_csv(raw: str, *, low: int, high: int) -> tuple[int, ...]:
    try:
        values = tuple(int(chunk.strip()) for chunk in raw.split(','))
    except ValueError as exc:
        raise argparse.ArgumentTypeError('Expected comma-separated integers') from exc
    if not values or len(set(values)) != len(values) or any(not low <= n <= high for n in values):
        raise argparse.ArgumentTypeError(f'Expected distinct integers in [{low}, {high}]')
    return values


def _flatten(row: dict) -> list[dict]:
    result = []
    for method, data in row['variants'].items():
        result.append({
            'scenarioId': row['scenarioId'], 'scenarioSha256': row['scenarioSha256'],
            'patients': row['patients'], 'steps': row['steps'], 'method': method,
            'status': data['status'], 'comparable': data['comparable'],
            'runtimeSeconds': data.get('runtimeSeconds'),
            'maxInitialWaitCap': data.get('capMaxInitialWaitMinutes'),
            'totalJourneyMinutes': data.get('totalJourneyMinutes'),
            'journeyReductionPercentVsFcfs': data.get('journeyReductionPercentVsFcfs'),
            'maxInitialWaitMinutes': data.get('maxInitialWaitMinutes'),
            'p90InitialWaitMinutes': data.get('p90InitialWaitMinutes'),
            'meanInitialWaitMinutes': data.get('meanInitialWaitMinutes'),
            'patientsWaitLongerThanFcfs': data.get('patientsWaitLongerThanFcfs'),
            'makespanMinute': data.get('makespanMinute'),
            'objectiveValue': data.get('objectiveValue'),
            'reason': data.get('reason'),
        })
    return result


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--loads', default='6,12,18')
    ap.add_argument('--repetitions', type=int, default=3)
    ap.add_argument('--max-seconds', type=float, default=5.0)
    ap.add_argument('--seed', type=int, default=2026)
    ap.add_argument('--slacks', default='0,15')
    ap.add_argument('--replace-report', action='store_true')
    args = ap.parse_args()
    try:
        loads = int_csv(args.loads, low=2, high=40)
        slacks = int_csv(args.slacks, low=0, high=540)
        if not 1 <= args.repetitions <= 99:
            raise ValueError('--repetitions must be between 1 and 99')
        if not .1 <= args.max_seconds <= 120:
            raise ValueError('--max-seconds must be between 0.1 and 120')
        if not 0 <= args.seed < 2**31:
            raise ValueError('--seed outside supported range')
    except (ValueError, argparse.ArgumentTypeError) as exc:
        ap.error(str(exc))

    slug = f'seed_{args.seed}_loads_{"_".join(map(str, loads))}_reps_{args.repetitions}_t_{str(args.max_seconds).replace(".", "p")}_slacks_{"_".join(map(str, slacks))}'
    output = ROOT / 'data' / 'reports' / 'fairness' / slug
    if output.exists() and any(output.iterdir()) and not args.replace_report:
        ap.error('Fairness report already exists; select different parameters or use --replace-report')
    output.mkdir(parents=True, exist_ok=True)
    rows = []
    flat = []
    for load in loads:
        for repetition in range(1, args.repetitions + 1):
            scenario = make_stress_scenario(patients=load, repetition=repetition, seed=args.seed)
            record = compare_fairness(scenario, max_seconds=args.max_seconds, slacks=slacks)
            rows.append(record)
            flat.extend(_flatten(record))
            (output / f'{record["scenarioId"]}.json').write_text(json.dumps(
                {'scenario': scenario, 'comparison': record}, ensure_ascii=False, indent=2), encoding='utf-8')
            states = ' '.join(f'{k}={v["status"]}' for k,v in record['variants'].items())
            print(f'{record["scenarioId"]} {states}', flush=True)
    report = aggregate_fairness(rows)
    report['config'] = {'loads': loads, 'repetitions': args.repetitions, 'seed': args.seed,
                        'maxSecondsPerCpSat': args.max_seconds, 'slacks': slacks,
                        'fairCapReference': 'FCFS worst initial wait plus configured slack'}
    (output / 'summary.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    with (output / 'per_scenario.csv').open('w', encoding='utf-8-sig', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=list(flat[0]))
        writer.writeheader()
        writer.writerows(flat)
    print(json.dumps(report, indent=2, ensure_ascii=False))
    print('Reports saved:', output)


if __name__ == '__main__':
    main()
