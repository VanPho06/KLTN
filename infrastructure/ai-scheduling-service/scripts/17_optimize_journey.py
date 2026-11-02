"""Run isolated research optimization scenario. No real booking or MongoDB writes."""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src'))
from shms_ai_optimization.journey import ScenarioValidationError, optimize_journey


def main() -> int:
    parser = argparse.ArgumentParser(description='SHMS AI research-only CP-SAT journey optimizer')
    parser.add_argument('--scenario', required=True,
                        help='BASIC_5 | CONTENTION_6 | RESULT_GATE_3 | INFEASIBLE_WINDOW')
    parser.add_argument('--max-seconds', type=float, default=10.0)
    parser.add_argument('--replace-report', action='store_true',
                        help='Overwrite prior derived optimization report only; never raw or artifacts')
    args = parser.parse_args()
    if not re.fullmatch(r'[A-Z0-9_]{1,50}', args.scenario):
        parser.error('scenario must match [A-Z0-9_]{1,50}')
    path = ROOT / 'scenarios' / 'journey' / f'{args.scenario}.json'
    if not path.is_file():
        parser.error(f'Scenario file not found: {path}')
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
        if data.get('scenarioId') != args.scenario:
            parser.error('scenarioId does not match filename')
        result = optimize_journey(data, max_seconds=args.max_seconds)
    except (ScenarioValidationError, ValueError, RuntimeError) as exc:
        parser.error(str(exc))
    output = ROOT / 'data' / 'reports' / 'optimization' / f'{args.scenario}.json'
    if output.exists() and not args.replace_report:
        parser.error(f'Report already exists: {output}. Use --replace-report to replace derived report.')
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    print(json.dumps({k:v for k,v in result.items() if k != 'schedule' and k != 'patientMetrics'},
                     indent=2, ensure_ascii=False))
    print(f'Report saved: {output}')
    return 0 if result['status'] in {'OPTIMAL', 'FEASIBLE', 'INFEASIBLE'} else 2


if __name__ == '__main__':
    raise SystemExit(main())
