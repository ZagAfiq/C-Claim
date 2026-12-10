import { MongoMemoryReplSet } from "mongodb-memory-server";
async function main() { const server = await MongoMemoryReplSet.create({ binary: { version: "7.0.24" }, replSet: { count: 1, storageEngine: "wiredTiger" } }); console.log("MongoDB test binary and replica-set startup verified."); await server.stop(); }
main().catch(error => { console.error(error.message); process.exitCode = 1; });
