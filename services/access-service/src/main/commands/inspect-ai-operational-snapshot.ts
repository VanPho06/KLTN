
import mongoose from "mongoose";

import { connectAccessDatabase } from
  "../../infrastructure/database/mongoose/connection.js";

import { buildOperationalSnapshot } from
  "../../application/ai-scheduling/build-operational-snapshot.js";

function getArg(name: string): string {
  const index = process.argv.indexOf(`--${name}`);

  if (index === -1) {
    throw new Error(`Thiếu tham số --${name}`);
  }

  const value = process.argv[index + 1];

  if (value === undefined || value.startsWith("--")) {
    throw new Error(`Thiếu giá trị cho tham số --${name}`);
  }

  return value;
}

async function main() {
  // Node.js 24: đọc .env nếu chưa có MONGODB_URI.
  if (!process.env.MONGODB_URI) {
    process.loadEnvFile(".env");
  }

  const uri = process.env.MONGODB_URI;

  if (!uri) {
    throw new Error("Thiếu MONGODB_URI");
  }

  const facilityId = getArg("facility");
  const serviceDate = getArg("date");

  await connectAccessDatabase(uri);

  const s2 = mongoose.connection.db;
  const s1 = mongoose.connection
    .getClient()
    .db("shms_identity_patient");

  if (!s2) {
    throw new Error("S2 chưa kết nối MongoDB");
  }

  const session = await mongoose.startSession();

  try {
    const snapshot = await session.withTransaction(
      async () => {
        return buildOperationalSnapshot({
          s1,
          s2,
          session,
          facilityId,
          serviceDate,
        });
      },
      {
        readConcern: { level: "snapshot" },
      }
    );

    if (!snapshot) {
      throw new Error("Không tạo được snapshot");
    }

    console.log(JSON.stringify(snapshot, null, 2));
    console.log("\nOPERATIONAL_SNAPSHOT_BUILT");
  } finally {
    await session.endSession();
  }
}

main()
  .catch((error: unknown) => {
    console.error("AI_SNAPSHOT_FAILED");

    if (error instanceof Error) {
      console.error(error.message);
      console.error(error.stack);
    } else {
      console.error(error);
    }

    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
