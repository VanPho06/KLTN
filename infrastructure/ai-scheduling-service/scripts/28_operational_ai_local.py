
"""SHMS local AI pilot: persisted S1/S2 data and research evaluation.

Only for localhost development.
Never automatically modifies existing appointments after optimization.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import unicodedata
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit

from bson import ObjectId
from pymongo import MongoClient, ASCENDING

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from shms_ai_optimization.journey import (
    optimize_journey,
    validate_scenario,
    verify_solution,
)
from shms_ai_optimization.fcfs import schedule_fcfs

FACILITY = ObjectId("7f528d010000000000000001")
MANAGER_STAFF = ObjectId("7f528d110000000000000001")
MANAGER_ACCOUNT = ObjectId("7f528d100000000000000001")
TZ = timezone(timedelta(hours=7))


def catalog_id(prefix: str, n: int) -> ObjectId:
    return ObjectId("7f528d" + prefix + f"{n:016x}")


def seeded_id(key: str) -> ObjectId:
    value = f"SHMS-AI-PILOT-V1:{FACILITY}:{key}".encode()
    return ObjectId(hashlib.sha256(value).digest()[:12])


def normalize(name: str) -> str:
    value = unicodedata.normalize("NFD", name)
    value = "".join(
        c for c in value
        if unicodedata.category(c) != "Mn"
    )
    return " ".join(
        value.replace("đ", "d")
        .replace("Đ", "D")
        .lower()
        .split()
    )


def checks(s1, s2):
    facility = s2.facilities.find_one({
        "_id": FACILITY,
        "status": "ACTIVE",
    })

    if (
        not facility
        or facility.get("timezone") != "Asia/Ho_Chi_Minh"
    ):
        raise RuntimeError("Facility S2 không hợp lệ")

    manager = s1.staff.find_one({
        "_id": MANAGER_STAFF,
        "facilityId": FACILITY,
        "jobType": "MANAGER",
        "status": "ACTIVE",
        "userAccountId": MANAGER_ACCOUNT,
    })

    account = s1.user_accounts.find_one({
        "_id": MANAGER_ACCOUNT,
        "staffId": MANAGER_STAFF,
        "accountType": "STAFF",
        "status": "ACTIVE",
    })

    if not manager or not account:
        raise RuntimeError("MANAGER S1 không hợp lệ")

    for number, department_no in [(1, 2), (2, 3)]:
        department_id = catalog_id("02", department_no)
        specialty_id = catalog_id("03", number)
        room_id = catalog_id("04", number)
        service_id = catalog_id("05", number)

        if not s2.departments.find_one({
            "_id": department_id,
            "facilityId": FACILITY,
            "status": "ACTIVE",
        }):
            raise RuntimeError("Thiếu khoa S2")

        if not s2.specialties.find_one({
            "_id": specialty_id,
            "facilityId": FACILITY,
            "departmentId": department_id,
            "status": "ACTIVE",
        }):
            raise RuntimeError("Thiếu chuyên khoa S2")

        if not s2.rooms.find_one({
            "_id": room_id,
            "facilityId": FACILITY,
            "departmentId": department_id,
            "roomType": "CONSULTATION",
            "status": "ACTIVE",
        }):
            raise RuntimeError("Thiếu phòng khám S2")

        if not s2.service_catalogs.find_one({
            "_id": service_id,
            "facilityId": FACILITY,
            "departmentId": department_id,
            "specialtyId": specialty_id,
            "serviceType": "EXAM",
            "status": "ACTIVE",
            "durationMinutes": 30,
        }):
            raise RuntimeError("Thiếu dịch vụ khám S2")


def pilot_docs(on_date: date):
    day = on_date.isoformat()
    day0 = datetime(
        on_date.year,
        on_date.month,
        on_date.day,
        tzinfo=TZ,
    )
    now = datetime.now(timezone.utc)

    docs = {
        "staff": [],
        "patients": [],
        "doctor_schedules": [],
        "appointment_slots": [],
        "appointments": [],
    }

    patients = []

    # 8 bệnh nhân thử nghiệm lưu trong S1.
    for k in range(1, 9):
        patient_code = f"AI-P-{k:03d}"
        full_name = f"[AI DEMO] Bệnh nhân số {k:02d}"

        patient = {
            "_id": seeded_id(f"patient:{k}"),
            "facilityId": FACILITY,
            "patientCode": patient_code,
            "fullName": full_name,
            "normalizedFullName": normalize(full_name),
            "dateOfBirth": datetime(
                1990 + k, 1, 15, tzinfo=timezone.utc
            ),
            "sex": "FEMALE" if k % 2 else "MALE",
            "addresses": [],
            "contacts": [],
            "status": "ACTIVE",
            "mergedIntoId": None,
            "version": 0,
            "createdAt": now,
            "updatedAt": now,
        }

        patients.append(patient)
        docs["patients"].append(patient)

    # Hai bác sĩ: Nội và Nhi.
    for number, label, department_no in [
        (1, "Nội tổng quát", 2),
        (2, "Nhi khoa", 3),
    ]:
        staff_id = seeded_id(f"doctor:{number}")
        schedule_id = seeded_id(
            f"schedule:{day}:{number}"
        )

        department_id = catalog_id("02", department_no)
        specialty_id = catalog_id("03", number)
        room_id = catalog_id("04", number)
        service_id = catalog_id("05", number)

        full_name = f"[AI DEMO] Bác sĩ {label}"

        docs["staff"].append({
            "_id": staff_id,
            "facilityId": FACILITY,
            "staffCode": f"AI-DOCTOR-{number:02d}",
            "fullName": full_name,
            "normalizedName": normalize(full_name),
            "userAccountId": None,
            "departmentId": department_id,
            "jobType": "DOCTOR",
            "specialtyIds": [specialty_id],
            "licenseNo": None,
            "contact": None,
            "status": "ACTIVE",
            "profileRevision": 0,
            "version": 0,
            "createdAt": now,
            "updatedAt": now,
        })

        docs["doctor_schedules"].append({
            "_id": schedule_id,
            "facilityId": FACILITY,
            "practitionerId": staff_id,
            "specialtyId": specialty_id,
            "roomId": room_id,
            "validFrom": day0,
            "validTo": day0,
            "timeZone": "Asia/Ho_Chi_Minh",
            "weeklyWindows": [{
                "dayOfWeek": on_date.isoweekday(),
                "startMinute": 480,
                "endMinute": 720,
                "mode": "IN_PERSON",
            }],
            "exceptions": [],
            "slotDurationMinutes": 30,
            "capacityPerSlot": 1,
            "status": "PUBLISHED",
            "version": 1,
            "createdAt": now,
            "updatedAt": now,
        })

        # 8 slot/bác sĩ, 08:00-12:00.
        for index in range(8):
            start = day0 + timedelta(
                minutes=480 + index * 30
            )
            end = start + timedelta(minutes=30)

            slot_id = seeded_id(
                f"slot:{day}:{number}:{index}"
            )
            booked = index < 4

            docs["appointment_slots"].append({
                "_id": slot_id,
                "facilityId": FACILITY,
                "scheduleId": schedule_id,
                "scheduleVersion": 1,
                "practitionerId": staff_id,
                "specialtyId": specialty_id,
                "roomId": room_id,
                "mode": "IN_PERSON",
                "startAt": start,
                "endAt": end,
                "capacity": 1,
                "reservedCount": 1 if booked else 0,
                "status": "FULL" if booked else "OPEN",
                "version": 0,
                "createdAt": now,
                "updatedAt": now,
            })

            if not booked:
                continue

            appointment_no = (
                (number - 1) * 4 + index + 1
            )
            patient = patients[appointment_no - 1]

            service_code = (
                "DEMO-EXAM-NOI"
                if number == 1
                else "DEMO-EXAM-NHI"
            )
            service_name = (
                "[DEMO] Khám Nội tổng quát"
                if number == 1
                else "[DEMO] Khám Nhi"
            )

            docs["appointments"].append({
                "_id": seeded_id(
                    f"appointment:{day}:{appointment_no}"
                ),
                "facilityId": FACILITY,
                "appointmentCode":
                    f"AI-APT-{day.replace('-', '')}-{appointment_no:02d}",
                "patientId": patient["_id"],
                "slotId": slot_id,
                "practitionerId": staff_id,
                "specialtyId": specialty_id,
                "serviceId": service_id,
                "startAt": start,
                "endAt": end,
                "mode": "IN_PERSON",
                "timeZone": "Asia/Ho_Chi_Minh",
                "status": "CONFIRMED",
                "source": "RECEPTIONIST",
                "reason": "[AI DEMO] Dữ liệu thử nghiệm",
                "patientSnapshot": {
                    "patientCode": patient["patientCode"],
                    "fullName": patient["fullName"],
                    "version": 0,
                },
                "serviceSnapshot": {
                    "serviceCode": service_code,
                    "name": service_name,
                    "durationMinutes": 30,
                    "version": 0,
                },
                "createdBy": MANAGER_ACCOUNT,
                "cancelledBy": None,
                "cancelledAt": None,
                "cancelReason": None,
                "checkedInAt": None,
                "rescheduledFromId": None,
                "rescheduledToId": None,
                "rescheduledAt": None,
                "rescheduleReason": None,
                "rescheduledBy": None,
                "version": 0,
                "createdAt": now,
                "updatedAt": now,
            })

    return docs


def docs_status(s1, s2, docs, session=None):
    counts = {}

    for collection_name, rows in docs.items():
        database = (
            s1 if collection_name in ("staff", "patients")
            else s2
        )

        ids = [row["_id"] for row in rows]

        found = list(database[collection_name].find(
            {"_id": {"$in": ids}},
            session=session,
        ))

        counts[collection_name] = len(found)
        found_by_id = {
            row["_id"]: row for row in found
        }

        for expected in rows:
            saved = found_by_id.get(expected["_id"])

            if saved is None:
                continue

            fields = set(expected) - {
                "createdAt", "updatedAt"
            }

            if any(
                saved.get(key) != expected[key]
                for key in fields
            ):
                raise RuntimeError(
                    f"Fixture đã thay đổi: "
                    f"{collection_name}/{expected['_id']}"
                )

        business_key = {
            "staff": "staffCode",
            "patients": "patientCode",
            "appointments": "appointmentCode",
        }.get(collection_name)

        if business_key:
            values = [
                row[business_key] for row in rows
            ]

            duplicate = database[collection_name].find_one(
                {
                    "facilityId": FACILITY,
                    business_key: {"$in": values},
                    "_id": {"$nin": ids},
                },
                session=session,
            )

            if duplicate:
                raise RuntimeError(
                    f"Trùng mã nghiệp vụ: {collection_name}"
                )

    complete = all(
        counts[name] == len(rows)
        for name, rows in docs.items()
    )

    empty = all(
        value == 0 for value in counts.values()
    )

    if not complete and not empty:
        raise RuntimeError(
            "Fixture chỉ tồn tại một phần. "
            "Không tự ghi đè dữ liệu."
        )

    return complete, counts


def seed(client, on_date, apply):
    s1 = client.shms_identity_patient
    s2 = client.shms_access

    checks(s1, s2)

    docs = pilot_docs(on_date)
    complete, counts = docs_status(s1, s2, docs)

    print(json.dumps({
        "mode": "APPLY" if apply else "DRY_RUN",
        "date": on_date.isoformat(),
        "existingFixture": counts,
        "alreadyComplete": complete,
        "expected": {
            name: len(rows)
            for name, rows in docs.items()
        },
    }, ensure_ascii=False, indent=2))

    if complete:
        print("Fixture đã tồn tại, không ghi thêm.")
        return

    if not apply:
        print("DRY-RUN: Chưa ghi dữ liệu.")
        return

    if (
        os.getenv("SHMS_AI_FIXTURE_CONFIRM")
        != "CREATE-LOCAL-AI-FIXTURE"
        or os.getenv("SHMS_AI_FIXTURE_BACKUP_DONE")
        != "YES"
    ):
        raise RuntimeError(
            "Thiếu xác nhận backup và APPLY"
        )

    with client.start_session() as session:
        with session.start_transaction():
            checks(s1, s2)

            done, _ = docs_status(
                s1, s2, docs, session=session
            )

            if done:
                raise RuntimeError(
                    "Fixture đã được tạo từ tiến trình khác"
                )

            for name in [
                "staff",
                "patients",
                "doctor_schedules",
                "appointment_slots",
                "appointments",
            ]:
                database = (
                    s1 if name in ("staff", "patients")
                    else s2
                )

                database[name].insert_many(
                    docs[name],
                    session=session,
                )

    complete, counts = docs_status(s1, s2, docs)

    if not complete:
        raise RuntimeError(
            "Sau commit, dữ liệu chưa đầy đủ"
        )

    print("SEED THÀNH CÔNG:", counts)


def operational_scenario(client, on_date):
    s1 = client.shms_identity_patient
    s2 = client.shms_access

    checks(s1, s2)

    docs = pilot_docs(on_date)

    if not docs_status(s1, s2, docs)[0]:
        raise RuntimeError("Chưa seed đầy đủ fixture")

    appointments = sorted(
        list(s2.appointments.find({
            "_id": {
                "$in": [
                    row["_id"]
                    for row in docs["appointments"]
                ]
            },
            "facilityId": FACILITY,
            "status": "CONFIRMED",
        })),
        key=lambda item: (
            item["startAt"], str(item["_id"])
        ),
    )

    if len(appointments) != 8:
        raise RuntimeError(
            "Không đủ 8 Appointment CONFIRMED"
        )

    day0 = datetime(
        on_date.year,
        on_date.month,
        on_date.day,
        tzinfo=TZ,
    )

    scenario = {
        "scenarioId":
            "OPS_REPLAY_" + on_date.strftime("%Y%m%d"),
        "anchorLocal":
            day0.isoformat(timespec="seconds"),
        "horizonMinutes": 1440,
        "resources": [],
        "patients": [],
    }

    sources = []
    case_mapping = []

    # Đọc bác sĩ, lịch, phòng và slot từ MongoDB.
    for number in (1, 2):
        doctor = s1.staff.find_one({
            "_id": seeded_id(f"doctor:{number}"),
            "facilityId": FACILITY,
            "jobType": "DOCTOR",
            "status": "ACTIVE",
        })

        schedule = s2.doctor_schedules.find_one({
            "_id": seeded_id(
                f"schedule:{on_date.isoformat()}:{number}"
            ),
            "facilityId": FACILITY,
            "status": "PUBLISHED",
        })

        if (
            not doctor
            or not schedule
            or schedule["specialtyId"]
                not in doctor["specialtyIds"]
        ):
            raise RuntimeError(
                "Doctor/Schedule không hợp lệ"
            )

        room = s2.rooms.find_one({
            "_id": schedule["roomId"],
            "facilityId": FACILITY,
            "status": "ACTIVE",
            "roomType": "CONSULTATION",
        })

        if not room:
            raise RuntimeError("Phòng không hợp lệ")

        slots = list(s2.appointment_slots.find({
            "facilityId": FACILITY,
            "scheduleId": schedule["_id"],
        }))

        if (
            len(slots) != 8
            or any(
                slot["capacity"] != 1
                or slot["mode"] != "IN_PERSON"
                or slot["scheduleVersion"]
                    != schedule["version"]
                for slot in slots
            )
        ):
            raise RuntimeError(
                "Slot của lịch đã thay đổi"
            )

        windows = sorted([
            (
                int(
                    (slot["startAt"] - day0)
                    .total_seconds() // 60
                ),
                int(
                    (slot["endAt"] - day0)
                    .total_seconds() // 60
                ),
            )
            for slot in slots
        ])

        expected_windows = [
            (480 + i * 30, 510 + i * 30)
            for i in range(8)
        ]

        if windows != expected_windows:
            raise RuntimeError(
                "Slot không còn đủ khung 08:00–12:00"
            )

        scenario["resources"].extend([
            {
                "id": f"DOCTOR_{doctor['_id']}",
                "kind": "DOCTOR",
                "windows": [{
                    "start": 480,
                    "end": 720,
                }],
            },
            {
                "id": f"ROOM_{room['_id']}",
                "kind": "ROOM",
                "windows": [{
                    "start": 480,
                    "end": 720,
                }],
            },
        ])

        sources.extend([
            [
                "staff",
                str(doctor["_id"]),
                doctor["version"],
            ],
            [
                "doctor_schedules",
                str(schedule["_id"]),
                schedule["version"],
            ],
            [
                "rooms",
                str(room["_id"]),
                room["version"],
            ],
        ])

        sources.extend([
            [
                "appointment_slots",
                str(slot["_id"]),
                slot["version"],
                slot["status"],
                slot["reservedCount"],
            ]
            for slot in slots
        ])

    # Đọc 8 lịch hẹn thật từ S2.
    # Không chuyển tên hoặc thông tin bệnh nhân sang AI.
    for index, appointment in enumerate(
        appointments, 1
    ):
        slot = s2.appointment_slots.find_one({
            "_id": appointment["slotId"],
            "facilityId": FACILITY,
        })

        service = s2.service_catalogs.find_one({
            "_id": appointment["serviceId"],
            "facilityId": FACILITY,
            "status": "ACTIVE",
        })

        patient = s1.patients.find_one({
            "_id": appointment["patientId"],
            "facilityId": FACILITY,
            "status": "ACTIVE",
        })

        if (
            not slot
            or not service
            or not patient
            or slot["status"] != "FULL"
            or slot["reservedCount"] != 1
            or slot["practitionerId"]
                != appointment["practitionerId"]
            or slot["specialtyId"]
                != appointment["specialtyId"]
            or slot["startAt"]
                != appointment["startAt"]
            or service["specialtyId"]
                != appointment["specialtyId"]
            or service["serviceType"] != "EXAM"
            or service["durationMinutes"] != 30
        ):
            raise RuntimeError(
                f"Appointment không hợp lệ: "
                f"{appointment['_id']}"
            )

        arrival = int(
            (appointment["startAt"] - day0)
            .total_seconds() // 60
        )

        case_id = f"CASE_{index:02d}"

        case_mapping.append({
            "caseId": case_id,
            "appointmentId": appointment["_id"],
            "appointmentVersion":
                appointment["version"],
        })

        scenario["patients"].append({
            "id": case_id,
            "arriveAtMinute": arrival,
            "steps": [{
                "id": "exam",
                "serviceCode":
                    service["serviceCode"],
                "durationMinutes":
                    service["durationMinutes"],
                "allowedResourceIds": [
                    f"DOCTOR_{appointment['practitionerId']}"
                ],
                "requiredResourceIds": [
                    f"ROOM_{slot['roomId']}"
                ],
            }],
        })

        sources.extend([
            [
                "appointments",
                str(appointment["_id"]),
                appointment["version"],
                appointment["status"],
            ],
            [
                "patients",
                str(patient["_id"]),
                patient["version"],
                patient["status"],
            ],
            [
                "service_catalogs",
                str(service["_id"]),
                service["version"],
            ],
        ])

    validate_scenario(scenario)

    canonical = json.dumps(
        {
            "scenario": scenario,
            "sources": sorted(sources, key=str),
        },
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    )

    fingerprint = hashlib.sha256(
        canonical.encode()
    ).hexdigest()

    return scenario, fingerprint, case_mapping


def evaluate(client, on_date, save, seconds):
    scenario, fingerprint, mapping = (
        operational_scenario(client, on_date)
    )

    # Hai thuật toán xử lý cùng một snapshot.
    fcfs = schedule_fcfs(scenario)
    cp_sat = optimize_journey(
        scenario,
        max_seconds=seconds,
    )

    if fcfs.get("status") == "FEASIBLE":
        verify_solution(scenario, fcfs)

    if cp_sat.get("status") in (
        "OPTIMAL", "FEASIBLE"
    ):
        verify_solution(scenario, cp_sat)

    print(json.dumps({
        "sourceHash": fingerprint,
        "appointmentsRead": len(mapping),
        "FCFS": {
            "status": fcfs["status"],
            "summary": fcfs.get("summary"),
        },
        "CP_SAT": {
            "status": cp_sat["status"],
            "summary": cp_sat.get("summary"),
        },
    }, ensure_ascii=False, indent=2))

    if not save:
        print("READ-ONLY: Chưa lưu kết quả AI.")
        return

    if os.getenv("SHMS_AI_EVAL_SAVE") != "YES":
        raise RuntimeError(
            "Cần SHMS_AI_EVAL_SAVE=YES"
        )

    # Không lưu kết quả nếu nguồn thay đổi khi AI đang chạy.
    _, current_hash, _ = operational_scenario(
        client, on_date
    )

    if current_hash != fingerprint:
        raise RuntimeError(
            "Dữ liệu S1/S2 đã thay đổi. Không lưu."
        )

    collection = (
        client.shms_access.ai_operational_evaluations
    )

    collection.create_index(
        [
            ("facilityId", ASCENDING),
            ("sourceHash", ASCENDING),
            ("runConfigHash", ASCENDING),
        ],
        unique=True,
    )

    run_config_hash = hashlib.sha256(
        f"{fingerprint}:research-v1:{seconds}".encode()
    ).hexdigest()

    key = {
        "facilityId": FACILITY,
        "sourceHash": fingerprint,
        "runConfigHash": run_config_hash,
    }

    result = collection.update_one(
        key,
        {
            "$setOnInsert": {
                **key,
                "engineVersion": "research-v1",
                "serviceDate": on_date.isoformat(),
                "appointmentRefs": mapping,
                "sourceKind":
                    "S2_CONFIRMED_APPOINTMENTS_REPLAY",
                "status": "RESEARCH_ONLY",
                "appliesToAppointments": False,
                "createdAt":
                    datetime.now(timezone.utc),
                "methodResults": {
                    "FCFS": fcfs,
                    "CP_SAT": cp_sat,
                },
                "assumptions": [
                    "Arrival = appointment startAt "
                    "(proxy, not measured check-in)",
                    "One EXAM step per booking; "
                    "no clinical/CLS steps",
                    "Never automatically apply "
                    "to appointments or slots",
                ],
            }
        },
        upsert=True,
    )

    print("ĐÃ LƯU ĐÁNH GIÁ AI:", {
        "new": bool(result.upserted_id),
        "matchedExisting": result.matched_count,
    })


def main():
    parser = argparse.ArgumentParser(
        description="SHMS S1/S2 local AI pilot"
    )

    parser.add_argument(
        "action",
        choices=["seed", "verify", "evaluate"],
    )
    parser.add_argument(
        "--date",
        required=True,
        help="YYYY-MM-DD",
    )
    parser.add_argument(
        "--apply",
        action="store_true",
    )
    parser.add_argument(
        "--save",
        action="store_true",
    )
    parser.add_argument(
        "--seconds",
        type=float,
        default=3.0,
    )

    args = parser.parse_args()

    try:
        target = date.fromisoformat(args.date)
    except ValueError as exc:
        parser.error(str(exc))

    if (
        not re.fullmatch(
            r"20\d{2}-\d{2}-\d{2}",
            args.date,
        )
        or target.isoformat() != args.date
    ):
        parser.error(
            "Ngày phải có dạng YYYY-MM-DD"
        )

    if (
        args.action == "seed"
        and target <= datetime.now(TZ).date()
    ):
        parser.error(
            "Chỉ seed ngày tương lai"
        )

    uri = os.environ.get("MONGODB_URI", "")
    parsed = urlsplit(uri)

    if (
        parsed.scheme != "mongodb"
        or parsed.hostname not in (
            "localhost",
            "127.0.0.1",
            "::1",
        )
    ):
        parser.error(
            "Chỉ cho phép MongoDB local"
        )

    if (
        (args.apply and args.action != "seed")
        or (
            args.save
            and args.action != "evaluate"
        )
    ):
        parser.error(
            "--apply chỉ dùng seed; "
            "--save chỉ dùng evaluate"
        )

    with MongoClient(
        uri,
        serverSelectionTimeoutMS=5000,
        tz_aware=True,
        tzinfo=timezone.utc,
    ) as client:
        client.admin.command("ping")

        if args.action == "seed":
            seed(client, target, args.apply)

        elif args.action == "verify":
            scenario, fingerprint, mapping = (
                operational_scenario(client, target)
            )

            print(json.dumps({
                "status": "VERIFY_PASSED",
                "appointments": len(mapping),
                "resources":
                    len(scenario["resources"]),
                "sourceHash": fingerprint,
            }, indent=2))

        else:
            evaluate(
                client,
                target,
                args.save,
                args.seconds,
            )


if __name__ == "__main__":
    main()
