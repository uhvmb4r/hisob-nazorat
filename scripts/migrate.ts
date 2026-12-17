import { migrate, openDb } from "../src/lib/db";
import { DB_FILE } from "./db-path";

const db = openDb(DB_FILE);
const applied = migrate(db);
console.log(applied.length ? `Применены миграции: ${applied.join(", ")}` : "Новых миграций нет.");
db.close();
