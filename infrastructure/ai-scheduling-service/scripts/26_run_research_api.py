"""Research-only FastAPI. ALWAYS binds 127.0.0.1, never public interface."""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src'))


def main() -> None:
    parser = argparse.ArgumentParser(description='SHMS AI research-only loopback API')
    parser.add_argument('--port', type=int, default=8017)
    args = parser.parse_args()
    if not 1024 <= args.port <= 65535:
        parser.error('port must be 1024..65535')
    if os.environ.get('SHMS_AI_RESEARCH_API_ENABLED') != '1':
        parser.error('Set SHMS_AI_RESEARCH_API_ENABLED=1 explicitly for synthetic-only local demo')
    try:
        import uvicorn
    except ImportError as exc:
        parser.error('uvicorn missing; install with: python -m pip install -r requirements-api.txt')
        raise AssertionError('unreachable') from exc
    print('RESEARCH MODE ONLY: localhost, synthetic scenarios, no SHMS data writes.')
    uvicorn.run('shms_ai_api.app:app', host='127.0.0.1', port=args.port, reload=False, workers=1,
                log_level='info')


if __name__ == '__main__':
    main()
