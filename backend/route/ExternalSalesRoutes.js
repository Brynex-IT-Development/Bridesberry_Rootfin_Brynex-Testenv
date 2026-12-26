// backend/route/ExternalSalesRoutes.js
import express from "express";
import {
  getExternalJewelleryBookings,
  getExternalJewelleryReturns,
} from "../controllers/ExternalSalesController.js";

const router = express.Router();

router.get("/external/jewellery-sales/bookings", getExternalJewelleryBookings);
router.get("/external/jewellery-sales/returns", getExternalJewelleryReturns);

export default router;
