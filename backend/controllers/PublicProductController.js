// backend/controllers/PublicProductController.js
// External storefront product catalog & SKU lookup API (Bridesberry integration).
import ShoeItem from "../model/ShoeItem.js";
import ItemGroup from "../model/ItemGroup.js";
import { config, availableIn, hasWarehouseRecord } from "./PublicOrderController.js";

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const cleanStr = (v) => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
};

const toNumber = (v, fallback = 0) => {
  if (v === undefined || v === null || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const toIsoString = (v) => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/**
 * Parse Rootfin tax rate strings such as "3", "3%", "GST3 [3%]", "IGST 18%", "12.5%".
 */
export const parseTaxRate = (taxPreference, intraRate, interRate) => {
  if (typeof taxPreference === "string" && taxPreference.trim().toLowerCase() === "non-taxable") {
    return 0;
  }
  const raw = cleanStr(intraRate) ?? cleanStr(interRate);
  if (!raw) return null;

  // Prefer explicit percentage inside brackets or followed by % (e.g., "GST5 [5%]" or "18%")
  const pctMatch = raw.match(/(\d+(?:\.\d+)?)\s*%/);
  if (pctMatch) {
    const n = parseFloat(pctMatch[1]);
    return Number.isFinite(n) ? n : null;
  }

  const numMatch = raw.match(/(\d+(?:\.\d+)?)/);
  if (numMatch) {
    const n = parseFloat(numMatch[1]);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

/**
 * Parse Rootfin dimensions string (e.g., "10 x 10 x 5", "10x10x5 cm", "10*10*5").
 */
export const parseDimensions = (dimensionsStr) => {
  const empty = { packageLength: null, packageWidth: null, packageHeight: null };
  const raw = cleanStr(dimensionsStr);
  if (!raw) return empty;

  const nums = raw.match(/\d+(?:\.\d+)?/g);
  if (!nums || nums.length < 3) return empty;

  const [l, w, h] = nums.slice(0, 3).map(Number);
  if (![l, w, h].every(Number.isFinite)) return empty;
  return { packageLength: l, packageWidth: w, packageHeight: h };
};

/**
 * Parse Rootfin weight string (e.g., "0.2", "0.2 kg", "200 g") into numeric kg.
 */
export const parseWeight = (weightStr) => {
  const raw = cleanStr(weightStr);
  if (!raw) return null;

  const match = raw.match(/(\d+(?:\.\d+)?)\s*(kg|kgs|kilograms?|g|gm|gms|grams?)?/i);
  if (!match) return null;

  const value = parseFloat(match[1]);
  if (!Number.isFinite(value)) return null;

  const unit = (match[2] || "").toLowerCase();
  if (unit === "g" || unit === "gm" || unit === "gms" || unit === "gram" || unit === "grams") {
    return Math.round((value / 1000) * 10000) / 10000;
  }
  return value;
};

/**
 * Extract named attributes from an ItemGroup's attributeRows + variant's attributeCombination.
 */
const extractGroupAttributes = (attributeRows, attributeCombination) => {
  const map = new Map();
  if (Array.isArray(attributeRows) && Array.isArray(attributeCombination)) {
    attributeRows.forEach((row, idx) => {
      const key = cleanStr(row?.attribute)?.toLowerCase();
      const val = cleanStr(attributeCombination[idx]);
      if (key && val) map.set(key, val);
    });
  }

  const pick = (...aliases) => {
    for (const alias of aliases) {
      if (map.has(alias)) return map.get(alias);
    }
    for (const [k, v] of map.entries()) {
      if (aliases.some((alias) => k.includes(alias))) return v;
    }
    return null;
  };

  return {
    material: pick("material", "metal", "fabric"),
    color: pick("color", "colour", "shade", "finish"),
    size: pick("size"),
    gender: pick("gender"),
    occasion: pick("occasion"),
    collection: pick("collection"),
  };
};

export const shapeStandaloneProduct = (item, warehouse) => {
  const { packageLength, packageWidth, packageHeight } = parseDimensions(item.dimensions);
  const fullDesc = cleanStr(item.salesDescription) ?? cleanStr(item.purchaseDescription);
  const shortDesc =
    cleanStr(item.salesDescription) && cleanStr(item.purchaseDescription) && item.salesDescription !== item.purchaseDescription
      ? cleanStr(item.salesDescription)
      : null;

  return {
    id: String(item._id),
    sku: cleanStr(item.sku) || "",
    barcode: cleanStr(item.itemCode) ?? cleanStr(item.upc) ?? cleanStr(item.ean) ?? cleanStr(item.isbn),
    name: cleanStr(item.itemName) || "",
    description: fullDesc,
    shortDescription: shortDesc,
    sellingPrice: toNumber(item.sellingPrice, 0),
    mrp: toNumber(item.mrp, 0),
    costPrice: toNumber(item.costPrice, 0),
    stock: availableIn(item.warehouseStocks, warehouse),
    unit: cleanStr(item.unit),
    category: cleanStr(item.category),
    subCategory: null,
    brand: cleanStr(item.brand),
    material: null,
    color: null,
    size: cleanStr(item.size),
    gender: null,
    occasion: null,
    collection: null,
    hsnCode: cleanStr(item.hsnCode),
    taxRate: parseTaxRate(item.taxPreference, item.taxRateIntra, item.taxRateInter),
    packageLength,
    packageWidth,
    packageHeight,
    packageWeight: parseWeight(item.weight),
    isActive: item.isActive !== false,
    updatedAt: toIsoString(item.updatedAt || item.createdAt),
  };
};

export const shapeVariantProduct = (group, variant, warehouse) => {
  const attrs = extractGroupAttributes(group.attributeRows, variant.attributeCombination);
  const groupName = cleanStr(group.name);
  const variantName = cleanStr(variant.name);
  let displayName = groupName || variantName || "";
  if (groupName && variantName) {
    displayName = variantName.toLowerCase().startsWith(groupName.toLowerCase())
      ? variantName
      : `${groupName} - ${variantName}`;
  }

  return {
    id: String(variant._id || `${group._id}_${cleanStr(variant.sku) || "variant"}`),
    sku: cleanStr(variant.sku) || "",
    barcode: cleanStr(variant.itemCode) ?? cleanStr(variant.upc) ?? cleanStr(variant.isbn),
    name: displayName,
    description: cleanStr(group.description),
    shortDescription: null,
    sellingPrice: toNumber(variant.sellingPrice, 0),
    mrp: toNumber(variant.mrp, 0),
    costPrice: toNumber(variant.costPrice, 0),
    stock: availableIn(variant.warehouseStocks, warehouse),
    unit: cleanStr(group.unit),
    category: cleanStr(group.category),
    subCategory: null,
    brand: cleanStr(group.brand),
    material: attrs.material,
    color: attrs.color,
    size: cleanStr(variant.size) ?? attrs.size,
    gender: attrs.gender,
    occasion: attrs.occasion,
    collection: attrs.collection,
    hsnCode: cleanStr(variant.hsnCode) ?? cleanStr(group.hsnCode),
    taxRate: parseTaxRate(group.taxPreference, group.intraStateTaxRate, group.interStateTaxRate),
    packageLength: null,
    packageWidth: null,
    packageHeight: null,
    packageWeight: null,
    isActive: group.isActive === false ? false : variant.isActive !== false,
    updatedAt: toIsoString(group.updatedAt || group.createdAt),
  };
};

/**
 * Direct indexed SKU lookup across standalone ShoeItems and ItemGroup variants
 * (case-insensitive, trimmed).
 */
export const findPublicProductBySku = async (rawSku) => {
  const trimmed = (rawSku || "").toString().trim();
  if (!trimmed) return null;

  const warehouse = config().warehouse;
  const rx = new RegExp(`^${escapeRegex(trimmed)}$`, "i");

  const shoe = await ShoeItem.findOne({ sku: rx }).lean();
  if (shoe) {
    return shapeStandaloneProduct(shoe, warehouse);
  }

  const group = await ItemGroup.findOne({ "items.sku": rx }).lean();
  if (!group) return null;

  const variant = (group.items || []).find((v) => v.sku && rx.test(String(v.sku).trim()));
  if (!variant) return null;

  return shapeVariantProduct(group, variant, warehouse);
};

/**
 * Load all public products stocked in the configured web warehouse.
 */
export const loadPublicProducts = async () => {
  const warehouse = config().warehouse;
  const [items, groups] = await Promise.all([
    ShoeItem.find({}).lean(),
    ItemGroup.find({}).lean(),
  ]);

  const products = items
    .filter((i) => i.sku && hasWarehouseRecord(i.warehouseStocks, warehouse))
    .map((i) => shapeStandaloneProduct(i, warehouse));

  for (const g of groups) {
    for (const v of g.items || []) {
      if (!v.sku || !hasWarehouseRecord(v.warehouseStocks, warehouse)) continue;
      products.push(shapeVariantProduct(g, v, warehouse));
    }
  }

  return products;
};

// GET /api/public/products?sku=<SKU>
// When ?sku= is provided, returns { success: true, data: { ... } } (or 404).
// When ?sku= is omitted, returns the web-warehouse product list (optional ?status=active|inactive).
export const getPublicProducts = async (req, res) => {
  try {
    if (req.query.sku !== undefined) {
      const sku = String(req.query.sku).trim();
      if (!sku) {
        return res.status(400).json({
          success: false,
          message: "sku query parameter must not be empty",
        });
      }

      const product = await findPublicProductBySku(sku);
      if (!product) {
        return res.status(404).json({
          success: false,
          message: `Product not found for SKU: ${sku}`,
        });
      }

      return res.json({ success: true, data: product });
    }

    let products = await loadPublicProducts();
    const status = (req.query.status || "").toString().trim().toLowerCase();
    if (status === "active") {
      products = products.filter((p) => p.isActive === true);
    } else if (status === "inactive") {
      products = products.filter((p) => p.isActive === false);
    }
    return res.json({ success: true, count: products.length, products });
  } catch (err) {
    console.error("Public products lookup failed:", err);
    return res.status(500).json({ success: false, message: "Failed to load products" });
  }
};

// GET /api/public/products/:sku (alias for GET /api/public/products?sku=<SKU>)
export const getPublicProductBySku = async (req, res) => {
  try {
    const sku = (req.params.sku || "").toString().trim();
    if (!sku) {
      return res.status(400).json({ success: false, message: "SKU is required" });
    }

    const product = await findPublicProductBySku(sku);
    if (!product) {
      return res.status(404).json({
        success: false,
        message: `Product not found for SKU: ${sku}`,
      });
    }

    return res.json({ success: true, data: product });
  } catch (err) {
    console.error("Public product lookup failed:", err);
    return res.status(500).json({ success: false, message: "Failed to load product" });
  }
};
