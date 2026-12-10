import { MongoMemoryReplSet } from "mongodb-memory-server";
import { mkdirSync } from "node:fs";
import path from "node:path";
// Persistent local development data; production should use an operated replica set/Atlas.
const directory = path.resolve(".local-mongo");
mkdirSync(directory, { recursive: true });
async function main() {
  const server = await MongoMemoryReplSet.create({ binary: { version: "7.0.24" }, instanceOpts: [{ port: 27017, dbPath: directory }], replSet: { name: "rs0", count: 1, storageEngine: "wiredTiger" } });
  console.log("C-Claim local MongoDB replica set ready on 127.0.0.1:27017. Data is in .local-mongo. Keep this terminal open.");
  const stop = async () => { await server.stop({ doCleanup: false }); process.exit(0); };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
