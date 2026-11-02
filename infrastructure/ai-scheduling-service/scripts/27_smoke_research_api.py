"""Local HTTP smoke test using deterministic Bài 11 synthetic fixture; no external services."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src'))
from shms_ai_optimization.benchmark import make_stress_scenario


def post(port: int, endpoint: str, payload: dict) -> dict:
    request = Request(f'http://127.0.0.1:{port}{endpoint}',
                      data=json.dumps(payload, ensure_ascii=False).encode('utf-8'),
                      headers={'Content-Type': 'application/json'}, method='POST')
    try:
        with urlopen(request, timeout=20) as response:
            return json.load(response)
    except HTTPError as exc:
        raise RuntimeError(f'HTTP {exc.code}: {exc.read().decode("utf-8", errors="replace")}') from exc


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=8017)
    parser.add_argument('--cp-sat', action='store_true', help='Also smoke CP-SAT solve')
    args = parser.parse_args()
    if not 1024 <= args.port <= 65535:
        parser.error('port must be 1024..65535')
    scenario = make_stress_scenario(patients=6, repetition=1)
    common = {'scenario': scenario, 'acknowledgeSyntheticOnly': True}
    try:
        valid = post(args.port, '/v1/research/scenarios/validate', common)
        fcfs = post(args.port, '/v1/research/schedules/solve', {**common, 'method': 'FCFS'})
        result = {'scenarioId': scenario['scenarioId'], 'validate': valid['valid'],
                  'fcfsStatus': fcfs['result']['status'], 'cpSatStatus': 'NOT_REQUESTED',
                  'syntheticDemoOnly': True, 'productionReady': False}
        if args.cp_sat:
            cp = post(args.port, '/v1/research/schedules/solve',
                      {**common, 'method': 'CP_SAT', 'maxSeconds': 3,
                       'maxInitialWaitMinutes': 40})
            result['cpSatStatus'] = cp['result']['status']
    except URLError as exc:
        parser.error(f'Cannot reach loopback API; start script 26 first: {exc}')
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
