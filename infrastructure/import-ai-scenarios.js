const fs = require('fs');
const path = require('path');

const database = db.getSiblingDB('shms_access');

const facilityId = ObjectId(
  '7f528d010000000000000001'
);

const scenarioDir = path.join(
  process.cwd(),
  'infrastructure',
  'ai-scheduling-service',
  'scenarios',
  'journey'
);

const scenarios = [
  {
    id: 'CONTENTION_6',
    title: '[DEMO] Tranh chấp tài nguyên - 6 bệnh nhân'
  },
  {
    id: 'RESULT_GATE_3',
    title: '[DEMO] Chờ kết quả CLS - 3 bệnh nhân'
  },
  {
    id: 'INFEASIBLE_WINDOW',
    title: '[DEMO] Ràng buộc thời gian không khả thi'
  }
];

const facility = database.facilities.findOne({
  _id: facilityId,
  status: 'ACTIVE'
});

if (!facility) {
  throw new Error('Không tìm thấy cơ sở ACTIVE');
}

for (const item of scenarios) {
  const filePath = path.join(
    scenarioDir,
    `${item.id}.json`
  );

  const scenario = JSON.parse(
    fs.readFileSync(filePath, 'utf8')
  );

  if (scenario.scenarioId !== item.id) {
    throw new Error(`Scenario ID không khớp: ${item.id}`);
  }

  const result = database.ai_research_scenarios.updateOne(
    {
      facilityId,
      scenarioId: item.id
    },
    {
      $set: {
        kind: 'RESEARCH_SIMULATION',
        syntheticOnly: true,
        status: 'ACTIVE',
        title: item.title,
        scenario,
        updatedAt: new Date()
      },
      $setOnInsert: {
        createdAt: new Date()
      }
    },
    { upsert: true }
  );

  printjson({
    scenarioId: item.id,
    matched: result.matchedCount,
    inserted: result.upsertedCount
  });
}

print('Import hoàn tất.');