import express from "express";
import { migrateAcademicSession } from "../controllers/sessionMigrationController.js";
import { protect } from "../middleware/authMiddleware.js";
import { authorize } from "../middleware/roleMiddleware.js";

const router = express.Router();

router.post("/", protect, authorize("ADMIN"), migrateAcademicSession);

export default router;
