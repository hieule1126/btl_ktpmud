import express from "express";
import cors from "cors";
import { config } from "./config.js";
import authRoutes from "./routes/auth.js";
import catalogRoutes from "./routes/catalog.js";
import warehouseRoutes from "./routes/warehouse.js";
import countRoutes from "./routes/counts.js";
import recordRoutes from "./routes/records.js";
import { migrateDatabase } from "../scripts/database-migration.js";

const app = express();
const allowedOrigins = [config.clientUrl, "http://localhost:5173", "http://localhost:5174"];
app.use(cors({ origin: allowedOrigins }));
app.use(express.json());
app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
app.use("/api/auth", authRoutes);
app.use("/api/catalog", catalogRoutes);
app.use("/api/warehouse", warehouseRoutes);
app.use("/api/records", recordRoutes);
app.use("/api/counts", countRoutes);
app.use((error, _req, res, _next) => {
  if (error.type === "entity.too.large") return res.status(413).json({ message: "Dữ liệu gửi vượt giới hạn tải lên." });
  console.error(error);
  const duplicate = error.code === "ER_DUP_ENTRY";
  res.status(duplicate ? 409 : 400).json({ message: duplicate ? "Dữ liệu đã tồn tại." : error.message || "Đã xảy ra lỗi máy chủ." });
});
try {
  await migrateDatabase();
} catch (error) {
  throw new Error("Không thể chuẩn bị cơ sở dữ liệu KhoSmart. Kiểm tra MySQL và cấu hình server/.env.", { cause: error });
}
const server = app.listen(config.port, () => {
  console.log(`API chạy tại http://localhost:${server.address().port}`);
});

