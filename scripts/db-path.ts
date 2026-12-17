import path from "node:path";
export const DATA_DIR = process.env.HISOB_DATA_DIR ?? path.join(process.cwd(), "data");
export const DB_FILE = path.join(DATA_DIR, "hisob.db");
