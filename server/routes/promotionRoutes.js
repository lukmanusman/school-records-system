import express from "express";
import { protect } from "../middleware/authMiddleware.js";
import { authorize } from "../middleware/roleMiddleware.js";
import {
  preparePromotion,
  updatePromotionDecision,
  finalizePromotion,
  getPromotion,
} from "../controllers/promotionController.js";

const router = express.Router();

router.get("/", protect, authorize("ADMIN"), getPromotion);
router.post("/", protect, authorize("ADMIN"), preparePromotion);
router.patch("/decision", protect, authorize("ADMIN"), updatePromotionDecision);
router.post("/finalize", protect, authorize("ADMIN"), finalizePromotion);

export default router;
