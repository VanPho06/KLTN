"""Bài 17: localhost-only, opt-in HTTP envelope for synthetic Bài 9-16B engines.

DO NOT expose publicly or route production patient data to this application.
All inference and optimization are demo-only, no MongoDB or SHMS writes.
"""
from __future__ import annotations

import importlib.util
import json
import os
from asyncio import Semaphore
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from shms_ai_optimization.journey import ScenarioValidationError, validate_scenario
from shms_ai_optimization.fcfs import schedule_fcfs
from shms_ai_optimization.journey import optimize_journey
from shms_ai_optimization.recovery_advice import RecoveryReportError, build_recovery_advice

MAX_JSON_BYTES = 256 * 1024
SOLVER_LIMITER = Semaphore(1)  # single concurrent optimization in local research process
BASE_FLAGS = {'syntheticDemoOnly': True, 'productionReady': False,
              'writesS2': False, 'automaticallyApprovesBookings': False}

app = FastAPI(
    title='SHMS AI Scheduling — Research API', version='0.1.0-research',
    description='Synthetic-only research interface. NEVER use to book or reschedule real patients.',
    docs_url='/docs', redoc_url=None,
)


def _enabled() -> bool:
    return os.environ.get('SHMS_AI_RESEARCH_API_ENABLED') == '1'


def _require_enabled() -> None:
    if not _enabled():
        raise HTTPException(status_code=403, detail='Research API disabled; explicit local opt-in required')


async def _json_object(request: Request) -> dict[str, Any]:
    _require_enabled()
    if request.headers.get('content-type', '').split(';')[0].strip().lower() != 'application/json':
        raise HTTPException(status_code=415, detail='Content-Type must be application/json')
    length = request.headers.get('content-length')
    if length is not None:
        try:
            n = int(length)
        except ValueError:
            raise HTTPException(status_code=400, detail='Invalid Content-Length') from None
        if n < 0 or n > MAX_JSON_BYTES:
            raise HTTPException(status_code=413, detail='JSON request exceeds size limit')
    parts = []
    nbytes = 0
    async for chunk in request.stream():
        nbytes += len(chunk)
        if nbytes > MAX_JSON_BYTES:
            raise HTTPException(status_code=413, detail='JSON request exceeds size limit')
        parts.append(chunk)
    try:
        def reject_nonstandard(value: str) -> None:
            raise ValueError('Nonstandard JSON number')
        def pairs_unique(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
            result = {}
            for key, value in pairs:
                if key in result:
                    raise ValueError('Duplicate JSON object key')
                result[key] = value
            return result
        raw = json.loads(b''.join(parts).decode('utf-8'), parse_constant=reject_nonstandard,
                         object_pairs_hook=pairs_unique)
    except (UnicodeDecodeError, json.JSONDecodeError, ValueError):
        raise HTTPException(status_code=400, detail='Malformed or ambiguous JSON body') from None
    if not isinstance(raw, dict):
        raise HTTPException(status_code=422, detail='JSON root must be an object')
    return raw


def _keys(obj: Any, *, allowed: set[str], required: set[str], label: str) -> None:
    if not isinstance(obj, dict):
        raise HTTPException(status_code=422, detail=f'{label} must be an object')
    if not required.issubset(obj) or (set(obj) - allowed):
        raise HTTPException(status_code=422, detail=f'{label} has missing or unsupported fields')


def _synthetic_scenario(obj: Any) -> dict:
    # Reject incidental production fields (emails, DOB, real IDs, payers, etc.)
    # rather than trusting that validate_scenario will discard them.
    _keys(obj, allowed={'scenarioId', 'anchorLocal', 'horizonMinutes', 'resources', 'patients'},
          required={'scenarioId', 'anchorLocal', 'horizonMinutes', 'resources', 'patients'}, label='scenario')
    if not isinstance(obj['resources'], list) or not isinstance(obj['patients'], list):
        raise HTTPException(status_code=422, detail='scenario resources and patients must be lists')
    for resource in obj['resources']:
        _keys(resource, allowed={'id', 'kind', 'windows'}, required={'id', 'windows'}, label='resource')
        if not isinstance(resource['windows'], list):
            raise HTTPException(status_code=422, detail='resource.windows must be a list')
        for window in resource['windows']:
            _keys(window, allowed={'start', 'end'}, required={'start', 'end'}, label='window')
    for patient in obj['patients']:
        _keys(patient, allowed={'id', 'arriveAtMinute', 'steps'},
              required={'id', 'arriveAtMinute', 'steps'}, label='patient')
        if not isinstance(patient['steps'], list):
            raise HTTPException(status_code=422, detail='patient.steps must be a list')
        for step in patient['steps']:
            _keys(step, allowed={'id', 'serviceCode', 'durationMinutes', 'resultLagMinutes',
                                 'allowedResourceIds', 'requiredResourceIds', 'dependsOn'},
                  required={'id', 'serviceCode', 'durationMinutes', 'allowedResourceIds'}, label='step')
    try:
        validate_scenario(obj)
    except (ScenarioValidationError, ValueError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=f'Invalid synthetic scenario: {str(exc)[:180]}') from None
    return obj


def _boolean_flag(body: dict, key: str) -> None:
    if body.get(key) is not True:
        raise HTTPException(status_code=422, detail=f'{key} must be explicitly true')


@app.get('/health/live')
def live() -> dict:
    return {'status': 'UP', 'service': 'shms-ai-research-api', **BASE_FLAGS}


@app.get('/health/ready')
def ready() -> JSONResponse:
    if not _enabled():
        return JSONResponse(status_code=503, content={'status': 'NOT_READY',
                            'reason': 'research_mode_disabled', **BASE_FLAGS})
    if importlib.util.find_spec('ortools') is None:
        return JSONResponse(status_code=503, content={'status': 'NOT_READY',
                            'reason': 'ortools_not_installed', **BASE_FLAGS})
    return JSONResponse(content={'status': 'READY', **BASE_FLAGS})


@app.post('/v1/research/scenarios/validate')
async def validate(request: Request) -> dict:
    body = await _json_object(request)
    _keys(body, allowed={'scenario', 'acknowledgeSyntheticOnly'},
          required={'scenario', 'acknowledgeSyntheticOnly'}, label='request')
    _boolean_flag(body, 'acknowledgeSyntheticOnly')
    scenario = _synthetic_scenario(body['scenario'])
    return {'valid': True, 'scenarioId': scenario['scenarioId'],
            'numPatients': len(scenario['patients']),
            'numSteps': sum(len(p['steps']) for p in scenario['patients']), **BASE_FLAGS}


@app.post('/v1/research/schedules/solve')
async def solve(request: Request) -> dict:
    body = await _json_object(request)
    _keys(body,
          allowed={'scenario', 'method', 'maxSeconds', 'maxInitialWaitMinutes', 'acknowledgeSyntheticOnly'},
          required={'scenario', 'method', 'acknowledgeSyntheticOnly'}, label='request')
    _boolean_flag(body, 'acknowledgeSyntheticOnly')
    scenario = _synthetic_scenario(body['scenario'])
    method = body['method']
    if method not in ('FCFS', 'CP_SAT'):
        raise HTTPException(status_code=422, detail='method must be FCFS or CP_SAT')
    seconds = body.get('maxSeconds', 3)
    if type(seconds) not in (int, float) or not (0.1 <= seconds <= 10):
        raise HTTPException(status_code=422, detail='maxSeconds must be numeric in [0.1,10]')
    cap = body.get('maxInitialWaitMinutes')
    if cap is not None and (type(cap) is not int or not 0 <= cap <= 1440):
        raise HTTPException(status_code=422, detail='maxInitialWaitMinutes must be integer in [0,1440]')
    if method == 'FCFS' and cap is not None:
        raise HTTPException(status_code=422, detail='FCFS does not optimize under fairness cap')
    try:
        async with SOLVER_LIMITER:
            if method == 'FCFS':
                outcome = await run_in_threadpool(schedule_fcfs, scenario)
            else:
                outcome = await run_in_threadpool(
                    optimize_journey, scenario, max_seconds=float(seconds), max_initial_wait_minutes=cap
                )
    except RuntimeError:
        raise HTTPException(status_code=503, detail='CP-SAT dependency is unavailable') from None
    return {'scenarioId': scenario['scenarioId'], 'method': method,
            'maxInitialWaitMinutes': cap, 'result': outcome, **BASE_FLAGS}


@app.post('/v1/research/recovery/advice')
async def recovery_advice(request: Request) -> dict:
    body = await _json_object(request)
    _keys(body, allowed={'diagnosedReport', 'acknowledgeSyntheticOnly'},
          required={'diagnosedReport', 'acknowledgeSyntheticOnly'}, label='request')
    _boolean_flag(body, 'acknowledgeSyntheticOnly')
    try:
        advisory = build_recovery_advice(body['diagnosedReport'])
    except RecoveryReportError:
        raise HTTPException(status_code=422, detail='Invalid or unsupported diagnosed synthetic report') from None
    return {'result': advisory, **BASE_FLAGS}
