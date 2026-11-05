async function runCleanup() {
const APPLY = true;

const mongo = db.getMongo();
const s2 = mongo.getDB("shms_access");
const s3 = mongo.getDB("shms_clinical");

const facilityId = ObjectId("7f528d010000000000000001");
const journeyId = ObjectId("6ae93cf706de69b6abd9555b");
const visitId = ObjectId("6ae93cdc06de69b6abd95551");
const appointmentId = ObjectId("6ae93c9506de69b6abd9554d");

const filter = {
  _id: journeyId,
  facilityId,
  visitId,
  serviceDate: "2026-11-03",
  status: "REQUESTED",
  clinicalOrdersApproved: false,
  version: 0
};

const request = s2.patient_journey_requests.findOne(filter);

if (!request) {
  throw new Error("REQUEST_NOT_FOUND_OR_CHANGED");
}

const checks = {
  visit: s2.visits.countDocuments({
    _id: visitId, facilityId
  }),
  appointment: s2.appointments.countDocuments({
    _id: appointmentId, facilityId
  }),
  queue: s2.queue_entries.countDocuments({
    facilityId, visitId
  }),
  clinicalEvidence: s2.journey_clinical_evidence.countDocuments({
    facilityId,
    $or: [{ visitId }, { journeyRequestId: journeyId }]
  }),
  clinicalPlan: s3.journey_clinical_plans.countDocuments({
    facilityId, visitId
  }),
  clinicalRecord: s3.clinical_records.countDocuments({
    facilityId, visitId
  })
};

print("=== PRECHECK ===");
printjson(checks);

if (Object.values(checks).some(count => count !== 0)) {
  throw new Error("DEPENDENCIES_STILL_EXIST");
}

if (!APPLY) {
  print("DRY_RUN_OK - No data modified");
} else {
  const archiveName = "patient_journey_requests_archive";

  // Chuẩn bị archive collection trước transaction.
  if (!s2.getCollectionNames().includes(archiveName)) {
    s2.createCollection(archiveName);
  }

  const session = mongo.startSession();

  try {
    const txDb = session.getDatabase("shms_access");

    await session.withTransaction(async () => {
      const current = await txDb
        .getCollection("patient_journey_requests")
        .findOne(filter);

      if (!current) {
        throw new Error("REQUEST_CHANGED_DURING_CLEANUP");
      }

      const stillExists = await txDb
        .getCollection("journey_clinical_evidence")
        .countDocuments({
          facilityId,
          $or: [{ visitId }, { journeyRequestId: journeyId }]
        });

      const visitExists = await txDb
        .getCollection("visits")
        .countDocuments({ _id: visitId, facilityId });

      const queueExists = await txDb
        .getCollection("queue_entries")
        .countDocuments({ facilityId, visitId });

      if (stillExists || visitExists || queueExists) {
        throw new Error("DEPENDENCY_CHANGED_DURING_CLEANUP");
      }

      await txDb.getCollection(archiveName).insertOne({
        _id: journeyId,
        archivedAt: new Date(),
        archiveReason: "ORPHAN_DEMO_JOURNEY",
        originalDocument: current
      });

      const result = await txDb
        .getCollection("patient_journey_requests")
        .deleteOne(filter);

      if (result.deletedCount !== 1) {
        throw new Error("DELETE_COUNT_MISMATCH");
      }
    }, {
      readPreference: "primary",
      readConcern: { level: "snapshot" },
      writeConcern: { w: "majority" }
    });

    print("CLEANUP_SUCCESS");
  } finally {
    await session.endSession();
  }
}
}
runCleanup().catch(error => {
  print("=== CLEANUP FAILED ===");
  print(error.stack || error.message);
});