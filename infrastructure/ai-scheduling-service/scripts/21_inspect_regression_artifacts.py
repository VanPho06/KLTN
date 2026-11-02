"""Inspect trusted local Bài 7 model vocab before explicitly mapping demo service codes."""
from __future__ import annotations
import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src'))
from shms_ai_integration.bridge import load_regression_artifacts


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--snapshot', default='demo_002')
    args = parser.parse_args()
    models = load_regression_artifacts(ROOT, args.snapshot)
    report = {
        'snapshot': args.snapshot,
        'models': {name: {
            'selectedModel': b['metrics']['selectedModel'],
            'featureColumns': b['task'].features,
            'predictionAtColumn': b['task'].time_column,
            'fittedCategories': b['categories'],
            'artifactPath': b['path'],
        } for name, b in models.items()},
        'syntheticDemoOnly': True,
        'note': 'Categories are from the fitted artifacts. Never silently infer real clinical mapping.'
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))

if __name__ == '__main__':
    main()
