"""Research-only multi-load benchmark. No DB access or writes outside reports."""
from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src'))
from shms_ai_optimization.benchmark import aggregate, make_stress_scenario, run_instance


def parse_loads(raw: str) -> list[int]:
    try:
        values = [int(x.strip()) for x in raw.split(',')]
    except ValueError as exc:
        raise argparse.ArgumentTypeError('loads must be comma-separated integers') from exc
    if not values or len(values) > 8 or len(values) != len(set(values)) or not all(2 <= n <= 40 for n in values):
        raise argparse.ArgumentTypeError('loads must be unique integers 2..40; at most 8 levels')
    return values


def main() -> int:
    parser = argparse.ArgumentParser(description='Synthetic SHMS FCFS vs CP-SAT benchmark across loads')
    parser.add_argument('--loads', type=parse_loads, default=[6, 12, 18], help='e.g. 6,12,18')
    parser.add_argument('--repetitions', type=int, default=3, help='1..20 random repetitions per load')
    parser.add_argument('--seed', type=int, default=2026, help='0..2147483647')
    parser.add_argument('--max-seconds', type=float, default=5.0, help='CP-SAT limit per scenario: 0.1..120')
    parser.add_argument('--replace-report', action='store_true', help='Overwrite only Bài 11 report files')
    args = parser.parse_args()
    if not 1 <= args.repetitions <= 20:
        parser.error('--repetitions must be 1..20')
    if not 0.1 <= args.max_seconds <= 120:
        parser.error('--max-seconds must be 0.1..120')
    if not 0 <= args.seed < 2**31:
        parser.error('--seed must be between 0 and 2147483647')

    dirname = f'seed_{args.seed}_loads_{"_".join(map(str, args.loads))}_reps_{args.repetitions}_t_{args.max_seconds:g}'
    folder = ROOT / 'data' / 'reports' / 'benchmark' / dirname
    summary_file = folder / 'summary.json'
    csv_file = folder / 'per_scenario.csv'
    if folder.exists() and not args.replace_report:
        parser.error(f'Existing benchmark folder: {folder}; use --replace-report to regenerate')

    scenarios = []
    rows = []
    for size in args.loads:
        for rep in range(1, args.repetitions + 1):
            scenario = make_stress_scenario(patients=size, repetition=rep, seed=args.seed)
            result = run_instance(scenario, max_seconds=args.max_seconds)
            print(f"{result['scenarioId']} FCFS={result['fcfsStatus']} "
                  f"CP-SAT={result['cpSatStatus']} compared={result['comparable']} "
                  f"cp_s={result['cpSatRuntimeSeconds']}", flush=True)
            scenarios.append(scenario)
            rows.append(result)
    summary = aggregate(rows)
    summary['config'] = {
        'loads': args.loads, 'repetitions': args.repetitions, 'seed': args.seed,
        'maxSecondsPerCpSat': args.max_seconds, 'fixedHorizonMinutes': 540,
        'scenarioGeneration': 'Bài 11 deterministic synthetic independent per load/repetition'
    }

    folder.mkdir(parents=True, exist_ok=True)
    for scenario in scenarios:
        p = folder / f"{scenario['scenarioId']}.json"
        p.write_text(json.dumps(scenario, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    fields = list(dict.fromkeys(k for row in rows for k in row))
    with csv_file.open('w', newline='', encoding='utf-8-sig') as fp:
        writer = csv.DictWriter(fp, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)
    summary_file.write_text(json.dumps(summary, indent=2, ensure_ascii=False)+'\n', encoding='utf-8')
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    print(f'Reports saved: {folder}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
