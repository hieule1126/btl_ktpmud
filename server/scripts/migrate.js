import { migrateDatabase } from "./database-migration.js";

await migrateDatabase();
console.log("Đã cập nhật nghiệp vụ kho Handan và giữ dữ liệu hiện có.");
