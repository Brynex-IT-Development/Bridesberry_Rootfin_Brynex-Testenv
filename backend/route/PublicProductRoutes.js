// backend/route/PublicProductRoutes.js
import crypto from "crypto";
import express from "express";
import cors from "cors";
import { getPublicProducts, getPublicProductBySku } from "../controllers/PublicProductController.js";
import { createPublicOrder } from "../controllers/PublicOrderController.js";

const router = express.Router();

// Open CORS for external storefront / backend-to-backend integration.
router.use(cors({
  origin: "*",
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "x-api-key"],
}));

const getConfiguredApiKey = () =>
  (process.env.PUBLIC_API_KEY || process.env.ROOTFIN_API_KEY || "").trim();

const timingSafeMatch = (provided, expected) => {
  if (typeof provided !== "string" || !provided) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
};

// Require a valid x-api-key header on all external e-commerce endpoints.
export const requirePublicApiKey = (req, res, next) => {
  if (req.method === "OPTIONS") return next();

  const expected = getConfiguredApiKey();
  if (!expected) {
    return res.status(503).json({
      success: false,
      message: "Public API is not configured (PUBLIC_API_KEY missing)",
    });
  }

  const provided = (req.headers["x-api-key"] || "").toString().trim();
  if (!timingSafeMatch(provided, expected)) {
    return res.status(401).json({
      success: false,
      message: "Invalid or missing API key",
    });
  }

  next();
};

router.use(requirePublicApiKey);

// GET /api/public/products?sku=<SKU> (or catalog list when sku is omitted)
router.get("/products", getPublicProducts);
// GET /api/public/products/:sku (alias for single-SKU lookup)
router.get("/products/:sku", getPublicProductBySku);
// POST /api/public/orders (idempotent stock deduction + sales invoice creation)
router.post("/orders", createPublicOrder);

export default router;
