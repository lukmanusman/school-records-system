import express from "express";
import {
  getTerms,
  activateTerm,
  activateResultEntry,
} from "../controllers/termController.js";
import { protect } from "../middleware/authMiddleware.js";
import { authorize } from "../middleware/roleMiddleware.js";

const router = express.Router();

// Retrieve terms.
router.get("/", getTerms);

// Admin-only academic term activation.
router.patch("/activate", protect, authorize("ADMIN"), activateTerm);

// Admin-only result-entry activation.
router.patch(
  "/activate-result-entry",
  protect,
  authorize("ADMIN"),
  activateResultEntry,
);

export default router;
