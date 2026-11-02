
import json
import sys
from ortools.sat.python import cp_model


def overlaps(a, b):
    return (
        a["startMinute"] < b["endMinute"]
        and b["startMinute"] < a["endMinute"]
    )


def main():
    data = json.load(sys.stdin)

    requests = data["requests"]
    slots = {
        slot["slotId"]: slot
        for slot in data["slots"]
    }

    if not requests:
        raise ValueError("Không có yêu cầu cần lập lịch")

    model = cp_model.CpModel()
    variables = {}
    options = []

    # Mỗi yêu cầu phải được gán vào đúng một slot.
    for request in requests:
        request_id = request["requestId"]
        candidates = request["candidateSlotIds"]

        if not candidates:
            raise ValueError(
                f"Yêu cầu {request_id} không có slot"
            )

        choices = []

        for slot_id in candidates:
            slot = slots.get(slot_id)

            if slot is None:
                raise ValueError(
                    f"Slot không tồn tại: {slot_id}"
                )

            # Phiên bản đầu: mỗi slot khám nhận tối đa
            # một bệnh nhân mới.
            if slot["remainingCapacity"] != 1:
                raise ValueError(
                    "Mô hình v1 chỉ hỗ trợ capacity = 1"
                )

            key = (request_id, slot_id)

            var = model.NewBoolVar(
                f"assign_{request_id}_{slot_id}"
            )

            variables[key] = var
            choices.append(var)

            options.append({
                "request": request,
                "slot": slot,
                "var": var,
            })

        model.Add(sum(choices) == 1)

    # Không gán hai yêu cầu vào cùng một slot.
    for slot_id in slots:
        occupants = [
            option["var"]
            for option in options
            if option["slot"]["slotId"] == slot_id
        ]

        if occupants:
            model.Add(sum(occupants) <= 1)

    # Không trùng bác sĩ, phòng hoặc bệnh nhân.
    for i in range(len(options)):
        a = options[i]

        for j in range(i + 1, len(options)):
            b = options[j]

            # Hai lựa chọn của cùng yêu cầu đã được
            # kiểm soát bằng ràng buộc exactly-one.
            if (
                a["request"]["requestId"]
                == b["request"]["requestId"]
            ):
                continue

            if not overlaps(a["slot"], b["slot"]):
                continue

            same_doctor = (
                a["slot"]["doctorId"]
                == b["slot"]["doctorId"]
            )

            same_room = (
                a["slot"]["roomId"]
                == b["slot"]["roomId"]
            )

            same_patient = (
                a["request"]["patientKey"]
                == b["request"]["patientKey"]
            )

            if same_doctor or same_room or same_patient:
                model.Add(
                    a["var"] + b["var"] <= 1
                )

    # Ưu tiên slot sớm, giảm thời gian chờ.
    model.Minimize(
        sum(
            (
                option["slot"]["startMinute"]
                - option["request"]["earliestStartMinute"]
            ) * option["var"]
            for option in options
        )
    )

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = float(
        data.get("maxSeconds", 5)
    )
    solver.parameters.num_search_workers = 1

    result = solver.Solve(model)

    if result not in (
        cp_model.OPTIMAL,
        cp_model.FEASIBLE
    ):
        print(json.dumps({
            "status": (
                "INFEASIBLE"
                if result == cp_model.INFEASIBLE
                else "UNKNOWN"
            ),
            "assignments": []
        }))
        return

    assignments = []

    for option in options:
        if solver.Value(option["var"]) != 1:
            continue

        assignments.append({
            "requestId":
                option["request"]["requestId"],
            "slotId":
                option["slot"]["slotId"]
        })

    assignments.sort(
        key=lambda item: item["requestId"]
    )

    print(json.dumps({
        "status": (
            "OPTIMAL"
            if result == cp_model.OPTIMAL
            else "FEASIBLE"
        ),
        "objectiveValue":
            solver.ObjectiveValue(),
        "assignments": assignments
    }))


if __name__ == "__main__":
    main()
