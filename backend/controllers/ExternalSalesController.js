// backend/controllers/ExternalSalesController.js
import SalesInvoice from "../model/SalesInvoice.js";
import SalesPerson from "../model/SalesPerson.js";
import Store from "../model/Store.js";

const RETURN_CATEGORY_REGEX = /^(return|refund|cancel)$/i;
const RETURN_INVOICE_PREFIX_REGEX = /^(RTN|RET|REFUND|CANCEL)-/i;
const OBJECT_ID_REGEX = /^[a-f0-9]{24}$/i;

// Fallback store names aligned with StoreController.js
const FALLBACK_STORE_MAP = {
  "858": "Warehouse",
  "103": "Warehouse",
  "155": "Brides Berry",
};

// Jewellery terms that contain generic accessory substrings (e.g., "nose pin", "hip belt")
const SPECIFIC_JEWELLERY_REGEX =
  /\b(nose\s*pin|nosepin|hip\s*belt|waist\s*belt|saree\s*pin|bridal\s*set|jewellery\s*set|jewelry\s*set|necklace\s*set|choker\s*set)\b/i;

const ACCESSORIES_KEYWORD_REGEX =
  /\b(accessory|accessories|brooch|brooches|pin|pins|hair\s*pin|hairpin|hair\s*clip|hair\s*comb|hairband|hair\s*band|clip|clips|belt|belts|tie|ties|cufflink|cufflinks|pocket\s*square|bag|bags|handbag|handbags|sling\s*bag|tote\s*bag|clutch|clutches|potli|pouch|pouches|box|boxes|tiara|crown|veil|scrunchie|scrunchies|stole|shawl|dupatta|sunglass|sunglasses|watch|watches|wallet|purse|keychain|organizer|case|tray|mirror|comb|bridal\s*shoe|bridal\s*shoes|jutti|juttie|jutties|footwear)\b/i;

const JEWELLERY_KEYWORD_REGEX =
  /\b(jewel|jewels|jewellery|jewelry|necklace|necklaces|chain|chains|ring|rings|earring|earrings|ear\s*ring|ear\s*rings|bangle|bangles|bracelet|bracelets|pendant|pendants|choker|chokers|mala|malas|haar|haram|kangan|kangans|kada|kadas|anklet|anklets|payal|maang|tikka|mangtika|maangtika|jhumka|jhumkas|jhumki|jhumkis|stud|studs|hoop|hoops|chandbali|mangalsutra|nath|kamarband|kamarbandh|vanki|bajuband|bajubandh|armlet|matha\s*patti|sheesh\s*phool|passa|juda|kundan|polki|meenakari|locket|lockets|charm|charms|cuff|cuffs|pearl|pearls|set|sets)\b/i;

const toNumber = (value) => {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
};

const formatDateTime = (dateValue) => {
  if (!dateValue) return "";
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 19);
};

const parsePagination = (query) => {
  const parsedLimit = Number.parseInt(query.limit, 10);
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(Math.max(parsedLimit, 1), 1000)
    : 100;

  const parsedPage = Number.parseInt(query.page, 10);
  const page = Number.isFinite(parsedPage) ? Math.max(parsedPage, 1) : 1;

  return { limit, page, skip: (page - 1) * limit };
};

const buildCommonFilterConditions = (reqQuery) => {
  const { fromDate, toDate, locCode, storeName, branch, warehouse } = reqQuery;
  const conditions = [];

  if (fromDate || toDate) {
    const dateFilter = {};
    if (fromDate) {
      const from = new Date(fromDate);
      if (Number.isNaN(from.getTime())) {
        return { error: "Invalid fromDate parameter" };
      }
      from.setUTCHours(0, 0, 0, 0);
      dateFilter.$gte = from;
    }
    if (toDate) {
      const to = new Date(toDate);
      if (Number.isNaN(to.getTime())) {
        return { error: "Invalid toDate parameter" };
      }
      to.setUTCHours(23, 59, 59, 999);
      dateFilter.$lte = to;
    }
    conditions.push({ invoiceDate: dateFilter });
  }

  const trimmedLocCode = String(locCode || "").trim();
  if (trimmedLocCode) {
    conditions.push({ locCode: trimmedLocCode });
  }

  const selectedStore = String(storeName || branch || warehouse || "").trim();
  if (selectedStore) {
    conditions.push({
      $or: [{ branch: selectedStore }, { warehouse: selectedStore }],
    });
  }

  return { conditions };
};

const buildSalesPersonEmpIdMap = (salesPersons) => {
  const empIdMap = new Map();

  for (const sp of salesPersons || []) {
    const empId = String(sp.employeeId || "").trim();
    if (!empId) continue;

    const firstName = String(sp.firstName || "").trim();
    const rawLastName = String(sp.lastName || "").trim();
    const lastName = rawLastName === "-" ? "" : rawLastName;

    if (firstName) {
      empIdMap.set(firstName.toLowerCase(), empId);

      if (lastName) {
        const spaceFull = `${firstName} ${lastName}`.replace(/\s+/g, " ").toLowerCase();
        const hyphenFull = `${firstName}-${lastName}`.toLowerCase();
        empIdMap.set(spaceFull, empId);
        empIdMap.set(hyphenFull, empId);
      }
    }
  }

  return empIdMap;
};

const resolveSalesPersonEmpId = (salespersonName, empIdMap) => {
  const normalized = String(salespersonName || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

  if (!normalized) return "";
  return empIdMap.get(normalized) || "";
};

const resolveLineItemName = (lineItem) => {
  const raw = String(lineItem?.item || "").trim();
  if (raw && !OBJECT_ID_REGEX.test(raw)) {
    return raw;
  }
  return String(
    lineItem?.itemData?.itemName ||
      lineItem?.itemData?.name ||
      lineItem?.itemName ||
      lineItem?.name ||
      ""
  ).trim();
};

const resolveLineItemSku = (lineItem) =>
  String(lineItem?.itemSku || lineItem?.sku || lineItem?.itemData?.sku || "").trim();

const resolveLineItemCategory = (lineItem, itemName, sku, invoiceSubCategory) => {
  const explicitCategory = String(
    lineItem?.category || lineItem?.itemData?.category || ""
  )
    .trim()
    .toLowerCase();

  // In this repo ShoeItem/ItemGroup default `category` to "other"; only treat
  // non-empty, non-"other" values as explicit categories before keyword inference.
  if (explicitCategory && explicitCategory !== "other") {
    if (explicitCategory.includes("accessor")) return "accessories";
    if (explicitCategory.includes("jewel")) return "jewellery";
    return explicitCategory;
  }

  const searchableText = [
    itemName,
    lineItem?.itemData?.itemGroupName,
    lineItem?.itemData?.groupName,
    sku,
    invoiceSubCategory,
  ]
    .filter(Boolean)
    .join(" ");

  if (SPECIFIC_JEWELLERY_REGEX.test(searchableText)) {
    return "jewellery";
  }
  if (ACCESSORIES_KEYWORD_REGEX.test(searchableText)) {
    return "accessories";
  }
  if (JEWELLERY_KEYWORD_REGEX.test(searchableText)) {
    return "jewellery";
  }

  return "other";
};

const resolveInvoiceCategory = (invoice, mappedItems) => {
  const existingSubCategory = String(invoice?.subCategory || "").trim();
  if (existingSubCategory) {
    return existingSubCategory;
  }

  const itemCategories = new Set(
    mappedItems.map((item) => item.category).filter((cat) => cat && cat !== "other")
  );

  if (itemCategories.size === 1) {
    const [onlyCategory] = itemCategories;
    if (onlyCategory === "jewellery") return "jewellery sales";
    if (onlyCategory === "accessories") return "accessories sales";
    return `${onlyCategory} sales`;
  }

  if (itemCategories.has("jewellery") && itemCategories.has("accessories")) {
    return "mixed sales";
  }

  return "";
};

const formatInvoiceResponse = (invoice, empIdMap, dateFieldName) => {
  const lineItems = Array.isArray(invoice?.lineItems) ? invoice.lineItems : [];

  const items = lineItems.map((lineItem) => {
    const itemName = resolveLineItemName(lineItem);
    const sku = resolveLineItemSku(lineItem);
    const category = resolveLineItemCategory(
      lineItem,
      itemName,
      sku,
      invoice?.subCategory
    );

    return {
      itemName,
      sku,
      category,
      quantity: toNumber(lineItem?.quantity),
      rate: toNumber(lineItem?.rate ?? lineItem?.price),
      amount: toNumber(lineItem?.amount),
      costPrice: toNumber(lineItem?.itemData?.costPrice ?? lineItem?.costPrice),
    };
  });

  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
  const salesPerson = String(invoice?.salesperson || "").trim();
  const resolvedEmpId = resolveSalesPersonEmpId(salesPerson, empIdMap);

  return {
    invoiceNo: String(invoice?.invoiceNumber || ""),
    customerName: String(invoice?.customer || ""),
    phoneNo: String(invoice?.customerPhone || ""),
    [dateFieldName]: formatDateTime(invoice?.invoiceDate),
    category: resolveInvoiceCategory(invoice, items),
    value: toNumber(invoice?.finalTotal),
    quantity: totalQuantity,
    salesPerson,
    employeeId: resolvedEmpId,
    empId: resolvedEmpId,
    items,
  };
};

// GET /api/external/jewellery-sales/bookings
export const getExternalJewelleryBookings = async (req, res) => {
  try {
    const { conditions, error } = buildCommonFilterConditions(req.query);
    if (error) {
      return res.status(400).json({ message: error });
    }

    const { limit, skip } = parsePagination(req.query);

    const filterConditions = [
      { category: { $not: RETURN_CATEGORY_REGEX } },
      { invoiceNumber: { $not: RETURN_INVOICE_PREFIX_REGEX } },
      { returnStatus: { $nin: ["full", "Full", "FULL"] } },
      ...conditions,
    ];

    const mongoQuery = { $and: filterConditions };

    const [invoices, salesPersons] = await Promise.all([
      SalesInvoice.find(mongoQuery)
        .sort({ invoiceDate: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      SalesPerson.find({}).select("firstName lastName employeeId").lean(),
    ]);

    const empIdMap = buildSalesPersonEmpIdMap(salesPersons);
    const response = invoices.map((invoice) =>
      formatInvoiceResponse(invoice, empIdMap, "billedDate")
    );

    return res.status(200).json(response);
  } catch (err) {
    console.error("Error fetching external jewellery sales bookings:", err);
    return res.status(500).json({
      message: "Failed to fetch external jewellery sales bookings",
      error: err.message,
    });
  }
};

// GET /api/external/jewellery-sales/returns
export const getExternalJewelleryReturns = async (req, res) => {
  try {
    const { conditions, error } = buildCommonFilterConditions(req.query);
    if (error) {
      return res.status(400).json({ message: error });
    }

    const { limit, skip } = parsePagination(req.query);

    const filterConditions = [
      {
        $or: [
          { category: { $regex: RETURN_CATEGORY_REGEX } },
          { invoiceNumber: { $regex: RETURN_INVOICE_PREFIX_REGEX } },
        ],
      },
      ...conditions,
    ];

    const mongoQuery = { $and: filterConditions };

    const [invoices, salesPersons] = await Promise.all([
      SalesInvoice.find(mongoQuery)
        .sort({ invoiceDate: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      SalesPerson.find({}).select("firstName lastName employeeId").lean(),
    ]);

    const empIdMap = buildSalesPersonEmpIdMap(salesPersons);
    const response = invoices.map((invoice) =>
      formatInvoiceResponse(invoice, empIdMap, "billedReturnedDate")
    );

    return res.status(200).json(response);
  } catch (err) {
    console.error("Error fetching external jewellery sales returns:", err);
    return res.status(500).json({
      message: "Failed to fetch external jewellery sales returns",
      error: err.message,
    });
  }
};

const round2 = (value) => Math.round((toNumber(value) + Number.EPSILON) * 100) / 100;

const createEmptyBucket = () => ({ bills: 0, qty: 0, value: 0 });

const createEmptyBuckets = () => ({
  jewellery: createEmptyBucket(),
  accessories: createEmptyBucket(),
  mixed: createEmptyBucket(),
  total: createEmptyBucket(),
});

const addToBucket = (bucket, qty, value) => {
  bucket.bills += 1;
  bucket.qty += qty;
  bucket.value = round2(bucket.value + value);
};

const accumulateInvoiceBuckets = (target, categoryBucket, qty, value) => {
  if (categoryBucket && target[categoryBucket]) {
    addToBucket(target[categoryBucket], qty, value);
  }
  addToBucket(target.total, qty, value);
};

const buildStoreNameMap = (stores) => {
  const storeMap = new Map();
  for (const store of stores || []) {
    const code = String(store.locCode || "").trim();
    const name = String(store.name || "").trim();
    if (code && name) {
      storeMap.set(code, name);
    }
  }
  return storeMap;
};

const resolveStoreName = (locCode, invoice, storeMap) => {
  const code = String(locCode || "").trim();
  if (code && storeMap.has(code)) {
    return storeMap.get(code);
  }
  if (code && FALLBACK_STORE_MAP[code]) {
    return FALLBACK_STORE_MAP[code];
  }
  return String(invoice?.branch || invoice?.warehouse || code || "Unknown").trim();
};

const resolveSummaryBucket = (invoice) => {
  const sub = String(invoice?.subCategory || "").trim().toLowerCase();
  if (sub) {
    if (sub.includes("mixed")) return "mixed";
    if (sub.includes("accessor")) return "accessories";
    if (sub.includes("jewel")) return "jewellery";
  }

  const lineItems = Array.isArray(invoice?.lineItems) ? invoice.lineItems : [];
  let hasJewellery = false;
  let hasAccessories = false;

  for (const lineItem of lineItems) {
    const itemName = resolveLineItemName(lineItem);
    const sku = resolveLineItemSku(lineItem);
    const cat = resolveLineItemCategory(lineItem, itemName, sku, invoice?.subCategory);
    if (cat === "jewellery") hasJewellery = true;
    else if (cat === "accessories") hasAccessories = true;
  }

  if (hasJewellery && hasAccessories) return "mixed";
  if (hasJewellery) return "jewellery";
  if (hasAccessories) return "accessories";
  return null;
};

const buildSummaryInvoiceQuery = (reqQuery) => {
  const { fromDate, toDate, locCode } = reqQuery;
  const { conditions, error } = buildCommonFilterConditions({
    fromDate,
    toDate,
    locCode,
  });

  if (error) {
    return { error };
  }

  const filterConditions = [
    { category: { $not: RETURN_CATEGORY_REGEX } },
    { invoiceNumber: { $not: RETURN_INVOICE_PREFIX_REGEX } },
    { returnStatus: { $nin: ["full", "Full", "FULL"] } },
    { status: { $nin: ["draft", "Draft", "DRAFT"] } },
    ...conditions,
  ];

  return {
    mongoQuery: { $and: filterConditions },
    meta: {
      fromDate: fromDate ? String(fromDate).trim() : null,
      toDate: toDate ? String(toDate).trim() : null,
      locCode: locCode && String(locCode).trim() ? String(locCode).trim() : null,
    },
  };
};

// GET /api/external/jewellery-sales/summary
export const getJewellerySalesSummary = async (req, res) => {
  try {
    const { mongoQuery, meta, error } = buildSummaryInvoiceQuery(req.query);
    if (error) {
      return res.status(400).json({ message: error });
    }

    const [invoices, stores] = await Promise.all([
      SalesInvoice.find(mongoQuery)
        .select("locCode branch warehouse subCategory finalTotal lineItems")
        .lean(),
      Store.find({}).select("locCode name").lean(),
    ]);

    const storeMap = buildStoreNameMap(stores);
    const storeAgg = new Map();
    const grandTotal = createEmptyBuckets();

    for (const invoice of invoices) {
      const locCode = String(invoice.locCode || "").trim() || "unknown";
      const storeName = resolveStoreName(locCode, invoice, storeMap);
      const bucket = resolveSummaryBucket(invoice);
      // Matches SalesReportController.getSalesByInvoice (`itemCount = lineItems.length`)
      const qty = Array.isArray(invoice.lineItems) ? invoice.lineItems.length : 0;
      const value = toNumber(invoice.finalTotal);

      if (!storeAgg.has(locCode)) {
        storeAgg.set(locCode, {
          locCode,
          storeName,
          ...createEmptyBuckets(),
        });
      }

      accumulateInvoiceBuckets(storeAgg.get(locCode), bucket, qty, value);
      accumulateInvoiceBuckets(grandTotal, bucket, qty, value);
    }

    const sortedStores = [...storeAgg.values()].sort((a, b) =>
      a.storeName.localeCompare(b.storeName, undefined, { sensitivity: "base" })
    );

    return res.status(200).json({
      fromDate: meta.fromDate,
      toDate: meta.toDate,
      locCode: meta.locCode,
      stores: sortedStores,
      grandTotal,
    });
  } catch (err) {
    console.error("Error fetching jewellery sales summary:", err);
    return res.status(500).json({
      message: "Failed to fetch jewellery sales summary",
      error: err.message,
    });
  }
};

// GET /api/external/jewellery-sales/by-salesperson
export const getJewellerySalesBySalesPerson = async (req, res) => {
  try {
    const { mongoQuery, meta, error } = buildSummaryInvoiceQuery(req.query);
    if (error) {
      return res.status(400).json({ message: error });
    }

    const [invoices, salesPersons, stores] = await Promise.all([
      SalesInvoice.find(mongoQuery)
        .select("locCode branch warehouse subCategory finalTotal lineItems salesperson")
        .lean(),
      SalesPerson.find({}).select("firstName lastName employeeId").lean(),
      Store.find({}).select("locCode name").lean(),
    ]);

    const empIdMap = buildSalesPersonEmpIdMap(salesPersons);
    const storeMap = buildStoreNameMap(stores);
    const spAgg = new Map();
    const grandTotal = createEmptyBuckets();

    for (const invoice of invoices) {
      const rawSalesperson = String(invoice.salesperson || "").trim();
      const salespersonName = rawSalesperson || "Unassigned";
      const resolvedEmpId = rawSalesperson
        ? resolveSalesPersonEmpId(rawSalesperson, empIdMap)
        : "";

      // Merge case-variant names (e.g., "Selin K S" / "SELIN K S") into one entry
      const spKey = resolvedEmpId
        ? `emp:${resolvedEmpId.toLowerCase()}`
        : `name:${salespersonName.replace(/\s+/g, " ").toLowerCase()}`;

      const locCode = String(invoice.locCode || "").trim() || "unknown";
      const storeName = resolveStoreName(locCode, invoice, storeMap);
      const bucket = resolveSummaryBucket(invoice);
      // Matches SalesReportController.getSalesByInvoice (`itemCount = lineItems.length`)
      const qty = Array.isArray(invoice.lineItems) ? invoice.lineItems.length : 0;
      const value = toNumber(invoice.finalTotal);

      if (!spAgg.has(spKey)) {
        spAgg.set(spKey, {
          salesperson: salespersonName,
          employeeId: resolvedEmpId,
          empId: resolvedEmpId,
          ...createEmptyBuckets(),
          storesMap: new Map(),
        });
      }

      const spEntry = spAgg.get(spKey);
      accumulateInvoiceBuckets(spEntry, bucket, qty, value);

      if (!spEntry.storesMap.has(locCode)) {
        spEntry.storesMap.set(locCode, {
          locCode,
          storeName,
          ...createEmptyBuckets(),
        });
      }
      accumulateInvoiceBuckets(spEntry.storesMap.get(locCode), bucket, qty, value);

      accumulateInvoiceBuckets(grandTotal, bucket, qty, value);
    }

    const sortedSalespersons = [...spAgg.values()]
      .map(({ storesMap, ...spEntry }) => ({
        ...spEntry,
        stores: [...storesMap.values()].sort((a, b) =>
          a.storeName.localeCompare(b.storeName, undefined, { sensitivity: "base" })
        ),
      }))
      .sort((a, b) => {
        if (b.total.value !== a.total.value) {
          return b.total.value - a.total.value;
        }
        return a.salesperson.localeCompare(b.salesperson, undefined, { sensitivity: "base" });
      });

    return res.status(200).json({
      fromDate: meta.fromDate,
      toDate: meta.toDate,
      locCode: meta.locCode,
      salespersons: sortedSalespersons,
      grandTotal,
    });
  } catch (err) {
    console.error("Error fetching jewellery sales by salesperson:", err);
    return res.status(500).json({
      message: "Failed to fetch jewellery sales by salesperson",
      error: err.message,
    });
  }
};
