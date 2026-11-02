"""Bài 16B: read-only advisory from a Bài 16A research JSON report."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src'))

from shms_ai_optimization.recovery_advice import build_recovery_advice


def main() -> None:
    parser = argparse.ArgumentParser(description='Read-only recovery options from diagnosed synthetic replan failures')
    parser.add_argument('--report', required=True, help='Relative path under data/reports/dynamic_rescheduling')
    parser.add_argument('--output-tag', default='b16b_advice')
    args = parser.parse_args()
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,60}', args.output_tag):
        parser.error('Invalid output tag')
    base = (ROOT / 'data' / 'reports' / 'dynamic_rescheduling').resolve()
    path = (ROOT / args.report).resolve()
    if not path.is_relative_to(base) or not path.is_file() or path.suffix.lower() != '.json':
        parser.error('Report must be an existing JSON file under data/reports/dynamic_rescheduling')
    if path.stat().st_size > 20_000_000:
        parser.error('Report is too large')
    source = json.loads(path.read_text(encoding='utf-8'))
    result = build_recovery_advice(source)
    result['inputReport'] = str(path.relative_to(ROOT.resolve()))
    destination = ROOT / 'data' / 'reports' / 'recovery_options' / f'{path.stem}_{args.output_tag}.json'
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists():
        raise FileExistsError(f'Report already exists; choose different --output-tag: {destination}')
    with destination.open('x', encoding='utf-8') as fout:
        json.dump(result, fout, ensure_ascii=False, indent=2)
    compact = {
        'scenarioId': result['scenarioId'],
        'numDiagnosedFailures': result['numDiagnosedFailures'],
        'cases': [{'method': case['method'],
                   'factor': case['durationMultiplier'],
                   'atMinute': case['evidence']['atMinute'],
                   'fairnessCapMinutes': case['evidence']['fairnessCapMinutes'],
                   'unstartedPatientBounds': case['evidence']['unstartedPatientBounds'],
                   'provableAdditionalWaitAllowanceLowerBoundMinutes': case['evidence']['provableAdditionalWaitAllowanceLowerBoundMinutes'],
                   'uncappedWitnessAdditionalWaitAllowanceMinutes': case['evidence']['uncappedWitnessAdditionalWaitAllowanceMinutes'],
                   'exactMinimumAdditionalAllowanceForFrozenSnapshotMinutes': case['evidence']['exactMinimumAdditionalAllowanceForFrozenSnapshotMinutes'],
                   'advisoryOptionIds': [o['id'] for o in case['advisoryOptions']]}
                  for case in result['cases']],
        'productionReady': False,
    }
    print(json.dumps(compact, ensure_ascii=False, indent=2))
    print(f'Report saved: {destination}')


if __name__ == '__main__':
    main()
