// Chạy bằng mongosh, trên MongoDB local/test. Dùng dữ liệu giả, không chứa PII.
// Thay FACILITY_ID bằng _id cơ sở ACTIVE mà STAFF đang đăng nhập được gán.
const FACILITY_ID = '7f528d010000000000000001';
const scenario = {
  "scenarioId": "SHMS_AI_DEMO_BASIC_5",
  "anchorLocal": "2026-11-02T08:00:00+07:00",
  "horizonMinutes": 240,
  "resources": [
    {
      "id": "DOCTOR_GENERAL",
      "kind": "DOCTOR",
      "windows": [
        {
          "start": 0,
          "end": 240
        }
      ]
    },
    {
      "id": "DOCTOR_ENT",
      "kind": "DOCTOR",
      "windows": [
        {
          "start": 0,
          "end": 240
        }
      ]
    },
    {
      "id": "LAB_ROOM",
      "kind": "LAB",
      "windows": [
        {
          "start": 0,
          "end": 240
        }
      ]
    },
    {
      "id": "EXAM_ROOM_GENERAL",
      "kind": "ROOM",
      "windows": [
        {
          "start": 0,
          "end": 240
        }
      ]
    },
    {
      "id": "EXAM_ROOM_ENT",
      "kind": "ROOM",
      "windows": [
        {
          "start": 0,
          "end": 240
        }
      ]
    }
  ],
  "patients": [
    {
      "id": "P01",
      "arriveAtMinute": 0,
      "steps": [
        {
          "id": "exam",
          "serviceCode": "GENERAL_EXAM",
          "durationMinutes": 20,
          "allowedResourceIds": [
            "DOCTOR_GENERAL"
          ],
          "requiredResourceIds": [
            "EXAM_ROOM_GENERAL"
          ]
        },
        {
          "id": "lab",
          "serviceCode": "LAB_TEST",
          "durationMinutes": 15,
          "allowedResourceIds": [
            "LAB_ROOM"
          ],
          "dependsOn": [
            "exam"
          ],
          "resultLagMinutes": 35
        },
        {
          "id": "review",
          "serviceCode": "REVIEW_RESULTS",
          "durationMinutes": 10,
          "allowedResourceIds": [
            "DOCTOR_GENERAL"
          ],
          "dependsOn": [
            "lab"
          ],
          "requiredResourceIds": [
            "EXAM_ROOM_GENERAL"
          ]
        }
      ]
    },
    {
      "id": "P02",
      "arriveAtMinute": 0,
      "steps": [
        {
          "id": "exam",
          "serviceCode": "ENT_EXAM",
          "durationMinutes": 25,
          "allowedResourceIds": [
            "DOCTOR_ENT"
          ],
          "requiredResourceIds": [
            "EXAM_ROOM_ENT"
          ]
        }
      ]
    },
    {
      "id": "P03",
      "arriveAtMinute": 10,
      "steps": [
        {
          "id": "exam",
          "serviceCode": "GENERAL_EXAM",
          "durationMinutes": 25,
          "allowedResourceIds": [
            "DOCTOR_GENERAL"
          ],
          "requiredResourceIds": [
            "EXAM_ROOM_GENERAL"
          ]
        }
      ]
    },
    {
      "id": "P04",
      "arriveAtMinute": 15,
      "steps": [
        {
          "id": "lab",
          "serviceCode": "LAB_TEST",
          "durationMinutes": 20,
          "allowedResourceIds": [
            "LAB_ROOM"
          ],
          "resultLagMinutes": 25
        },
        {
          "id": "review",
          "serviceCode": "ENT_REVIEW",
          "durationMinutes": 15,
          "allowedResourceIds": [
            "DOCTOR_ENT"
          ],
          "dependsOn": [
            "lab"
          ],
          "requiredResourceIds": [
            "EXAM_ROOM_ENT"
          ]
        }
      ]
    },
    {
      "id": "P05",
      "arriveAtMinute": 20,
      "steps": [
        {
          "id": "exam",
          "serviceCode": "ENT_EXAM",
          "durationMinutes": 30,
          "allowedResourceIds": [
            "DOCTOR_ENT"
          ],
          "requiredResourceIds": [
            "EXAM_ROOM_ENT"
          ]
        }
      ]
    }
  ]
};
const database = db.getSiblingDB('shms_access');
const facilityId = ObjectId(FACILITY_ID);
const facility = database.facilities.findOne({_id:facilityId, status:'ACTIVE'});
if (!facility) throw new Error('Không tìm thấy cơ sở ACTIVE. Kiểm tra FACILITY_ID.');
const result = database.ai_research_scenarios.updateOne(
  {facilityId, scenarioId:scenario.scenarioId},
  {$set:{kind:'RESEARCH_SIMULATION',syntheticOnly:true,status:'ACTIVE',title:'[DEMO] Hành trình khám 5 bệnh nhân',scenario,updatedAt:new Date()},
   $setOnInsert:{createdAt:new Date()}},
  {upsert:true}
);
database.ai_research_scenarios.createIndex({facilityId:1,scenarioId:1},{unique:true});
printjson({matched:result.matchedCount,upserted:result.upsertedCount,scenarioId:scenario.scenarioId});
