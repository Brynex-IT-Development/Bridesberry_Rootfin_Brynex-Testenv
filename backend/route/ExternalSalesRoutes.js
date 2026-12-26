// backend/route/ExternalSalesRoutes.js
import express from "express";
import {
  getExternalJewelleryBookings,
  getExternalJewelleryReturns,
  getJewellerySalesSummary,
  getJewellerySalesBySalesPerson,
} from "../controllers/ExternalSalesController.js";

const router = express.Router();

router.get("/external/jewellery-sales/bookings", getExternalJewelleryBookings);
router.get("/external/jewellery-sales/returns", getExternalJewelleryReturns);
router.get("/external/jewellery-sales/summary", getJewellerySalesSummary);
router.get("/external/jewellery-sales/by-salesperson", getJewellerySalesBySalesPerson);

export default router;
