const fs = { mkdirSync() {}, existsSync: () => false, readFileSync: () => "", writeFileSync() {}, rmSync() {} };
export default fs;
