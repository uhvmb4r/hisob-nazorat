import { migrate, openDb } from "../src/lib/db";
import { isSeeded, seed } from "../src/lib/seed";
import { DB_FILE } from "./db-path";

const db = openDb(DB_FILE);
migrate(db);
if (isSeeded(db)) {
  console.log("Демо-данные уже есть. Чтобы пересоздать: npm run db:reset");
} else {
  seed(db);
  console.log("Демо-данные созданы (все вымышленные).");
}
db.close();
