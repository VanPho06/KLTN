"""Compare deterministic FCFS with saved CP-SAT outputs for same research scenario."""
from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'src'))
from shms_ai_optimization.fcfs import schedule_fcfs, compare_reports
from shms_ai_optimization.journey import ScenarioValidationError

SCENARIOS = ('BASIC_5', 'CONTENTION_6', 'RESULT_GATE_3')


def main() -> int:
    parser = argparse.ArgumentParser(description='Research-only FCFS vs saved CP-SAT solution')
    parser.add_argument('--scenario', default='ALL', choices=(*SCENARIOS, 'ALL'))
    parser.add_argument('--replace-report', action='store_true', help='Replace derived comparison output only')
    args = parser.parse_args()
    output_dir = ROOT/'data'/'reports'/'comparison'
    names = SCENARIOS if args.scenario == 'ALL' else (args.scenario,)
    prepared = []
    for sid in names:
        scenario_file = ROOT/'scenarios'/'journey'/f'{sid}.json'
        cp_file = ROOT/'data'/'reports'/'optimization'/f'{sid}.json'
        out_file = output_dir/f'{sid}_FCFS_VS_CPSAT.json'
        if not scenario_file.is_file():
            parser.error(f'Scenario not found: {scenario_file}')
        if not cp_file.is_file():
            parser.error(f'CP-SAT report not found: {cp_file}. Run 17_optimize_journey.py first.')
        if out_file.exists() and not args.replace_report:
            parser.error(f'Comparison already exists: {out_file}. Use --replace-report.')
        try:
            scenario = json.loads(scenario_file.read_text(encoding='utf-8'))
            cp = json.loads(cp_file.read_text(encoding='utf-8'))
            fcfs = schedule_fcfs(scenario)
            result = compare_reports(scenario, cp, fcfs)
        except (ScenarioValidationError, ValueError, AssertionError, KeyError) as exc:
            parser.error(f'{sid}: invalid inputs or outputs: {exc}')
        prepared.append((sid, out_file, {'comparison': result, 'fcfsSchedule': fcfs.get('schedule', []),
                                         'fcfsPatientMetrics': fcfs.get('patientMetrics', [])}))
    output_dir.mkdir(parents=True, exist_ok=True)
    for sid, path, body in prepared:
        path.write_text(json.dumps(body, indent=2, ensure_ascii=False)+'\n', encoding='utf-8')
        print(json.dumps(body['comparison'], indent=2, ensure_ascii=False))
        print(f'Comparison saved: {path}')
    return 0

if __name__ == '__main__':
    raise SystemExit(main())
