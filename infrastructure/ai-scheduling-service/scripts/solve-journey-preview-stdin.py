"""Local demo-only Journey CP-SAT runner. Reads one pre-verified D3.3 scenario from stdin.
No HTTP server, SHMS credentials, database access, or booking writes.
Invoked by tools/run-journey-preview.mjs for a one-patient research demonstration.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src'))
from shms_ai_optimization.journey import ScenarioValidationError
from shms_ai_optimization.evaluation_v2 import solve_pair


def main() -> int:
    try:
        data = sys.stdin.buffer.read(256 * 1024 + 1)
        if len(data) > 256 * 1024 or not data:
            raise ValueError('Scenario input must be non-empty and <=256 KiB')
        scenario = json.loads(data.decode('utf-8'))
        if not isinstance(scenario, dict):
            raise ValueError('Expected scenario JSON object')
        result, _, comparison = solve_pair(scenario, max_seconds=3.0)
        # Honest label: local supervised demo, NEVER a booking plan.
        print(json.dumps({
            'scenarioId': scenario.get('scenarioId'),
            'previewOnly': True,
            'readyForApply': False,
            'writesS2': False,
            'result': result,
            'comparison': comparison,
        }, ensure_ascii=False))
        return 0
    except (ScenarioValidationError, ValueError, RuntimeError, UnicodeError, json.JSONDecodeError) as exc:
        print(json.dumps({'error': type(exc).__name__, 'message': str(exc)[:300]}), file=sys.stderr)
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
