const databases = [
  "shms_access",
  "shms_clinical",
  "shms_identity_patient"
];

for (const name of databases) {
  const database = db.getSiblingDB(name);

  print("");
  print("DATABASE: " + name);

  for (const collection of database.getCollectionNames()) {
    if (collection.startsWith("system.")) {
      continue;
    }

    const count = database
      .getCollection(collection)
      .countDocuments({});

    if (count > 0) {
      print(collection + ": " + count + " documents");
    }
  }
}