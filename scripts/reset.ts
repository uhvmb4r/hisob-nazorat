import fs from "node:fs";
import { migrate, openDb } from "../src/lib/db";
import { seed } from "../src/lib/seed";
import { DB_FILE } from "./db-path";

for (const f of [DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`]) fs.rmSync(f, { force: true });
const db = openDb(DB_FILE);
migrate(db);
seed(db);
db.close();
console.log(`База пересоздана: ${DB_FILE}`);
