// backend/controllers/PublicOrderController.js
// Accepts e-commerce orders from the Bridesberry storefront.
// Each order is idempotently converted into a Rootfin SalesInvoice,
// atomically deducts stock in the configured web warehouse (with rollback on error),
// and posts the financial transaction for paid orders.
import ShoeItem from "../model/ShoeItem.js";
import ItemGroup from "../model/ItemGroup.js";
import SalesInvoice from "../model/SalesInvoice.js";
import { nextGlobalSalesInvoice } from "../utils/nextSalesInvoice.js";
import { updateStockOnInvoiceCreate, reverseStockOnInvoiceDelete } from "../utils/ultraEnhancedStockManagement.js";
import { createFinancialTransaction } from "./SalesInvoiceController.js";

// Web store settings (configurable via env, with Rootfin Bridesberry defaults).
export const config = () =>
  Object.freeze({
    warehouse: (process.env.PUBLIC_WAREHOUSE || "Brides Berry").trim(),
    branch: (process.env.PUBLIC_BRANCH || "Bridesberry").trim(),
    locCode: (process.env.PUBLIC_LOC_CODE || "155").trim(),
    userId: (process.env.PUBLIC_USER_ID || "store front").trim(),
    category: "Sales",
    subCategory: "Online",
  });

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const round2 = (n) => Math.round(n * 100) / 100;

const parseOptionalNonNegativeNumber = (v) => {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? round2(n) : null;
};

// In-process lock to serialize concurrent duplicate webhook retries for the same orderNumber.
const inFlightOrders = new Map();

export const mapPaymentMethod = (rawMethod) => {
  const normalized = (rawMethod || "").toString().trim().toUpperCase();
  if (["PHONEPE", "UPI", "ONLINE", "RAZORPAY", "GPAY"].includes(normalized)) return "UPI";
  if (["COD", "CASH", "CASH_ON_DELIVERY"].includes(normalized)) return "Cash";
  if (["CARD", "BANK", "NETBANKING", "CARD / BANK"].includes(normalized)) return "Bank";
  return "UPI";
};

export const mapInvoiceStatus = (rawPaymentStatus, rawPaymentMethod) => {
  const status = (rawPaymentStatus || "").toString().trim().toUpperCase();
  if (status === "PAID" || status === "COMPLETED" || status === "SUCCESS") return "paid";
  if (status === "PENDING" || status === "UNPAID" || status === "COD") return "sent";
  const method = (rawPaymentMethod || "").toString().trim().toUpperCase();
  return method === "COD" ? "sent" : "paid";
};

export const buildOrderNotes = ({
  orderId,
  paymentMethod,
  paymentStatus,
  currency,
  customerEmail,
  shippingAddress,
  paymentReference,
}) => {
  const parts = ["Channel: ONLINE / E-COMMERCE"];
  if (orderId) parts.push(`Order ID: ${orderId}`);
  parts.push(`Payment: ${paymentMethod} (${paymentStatus})`);
  if (currency && currency !== "INR") parts.push(`Currency: ${currency}`);
  if (paymentReference) parts.push(`Ref: ${paymentReference}`);
  if (customerEmail) parts.push(`Email: ${customerEmail}`);
  if (shippingAddress && typeof shippingAddress === "object") {
    const addrParts = [
      shippingAddress.line1,
      shippingAddress.line2,
      shippingAddress.city,
      shippingAddress.state,
      shippingAddress.pincode,
      shippingAddress.country,
    ]
      .map((s) => (s || "").toString().trim())
      .filter(Boolean);
    if (addrParts.length > 0) {
      parts.push(`Ship To: ${addrParts.join(", ")}`);
    }
  }
  return parts.join(" | ");
};

/**
 * Validate and normalize both the Bridesberry e-commerce payload and legacy payload.
 */
export const normalizeOrderPayload = (body) => {
  const b = body && typeof body === "object" ? body : {};

  const orderNumber = (b.orderNumber || b.orderRef || b.orderId || "").toString().trim();
  const orderId = (b.orderId || "").toString().trim();

  if (!orderNumber) {
    return { error: "orderNumber is required" };
  }

  let customerName = "";
  let customerEmail = "";
  let customerPhone = "";

  if (b.customer && typeof b.customer === "object") {
    customerName = (b.customer.name || "").toString().trim();
    customerEmail = (b.customer.email || "").toString().trim();
    customerPhone = (b.customer.phone || b.customerPhone || "").toString().trim();
  } else if (typeof b.customer === "string") {
    customerName = b.customer.trim();
    customerEmail = (b.customerEmail || "").toString().trim();
    customerPhone = (b.customerPhone || "").toString().trim();
  }

  if (!customerName) {
    return { error: "customer.name is required" };
  }

  if (!Array.isArray(b.items) || b.items.length === 0) {
    return { error: "items must be a non-empty array" };
  }

  // Validate and merge duplicate SKUs.
  const merged = new Map();
  for (const it of b.items) {
    const sku = (it?.sku || "").toString().trim();
    const qty = Number(it?.quantity);
    if (!sku || !Number.isInteger(qty) || qty <= 0) {
      return { error: "Each item needs a sku and a positive whole quantity" };
    }
    const unitPrice = parseOptionalNonNegativeNumber(it?.unitPrice);
    const key = sku.toLowerCase();
    const prev = merged.get(key);
    merged.set(key, {
      sku,
      name: (it?.name || prev?.name || "").toString().trim(),
      qty: (prev?.qty || 0) + qty,
      unitPrice: unitPrice !== null ? unitPrice : (prev?.unitPrice ?? null),
    });
  }

  const paymentMethodRaw = (b.paymentMethod || "PHONEPE").toString().trim().toUpperCase();
  const paymentStatusRaw = (
    b.paymentStatus || (paymentMethodRaw === "COD" ? "PENDING" : "PAID")
  )
    .toString()
    .trim()
    .toUpperCase();

  return {
    data: {
      orderId,
      orderNumber,
      paymentMethodRaw,
      paymentStatusRaw,
      rootfinPaymentMethod: mapPaymentMethod(paymentMethodRaw),
      rootfinStatus: mapInvoiceStatus(paymentStatusRaw, paymentMethodRaw),
      currency: (b.currency || "INR").toString().trim().toUpperCase(),
      subtotal: parseOptionalNonNegativeNumber(b.subtotal),
      shippingFee: parseOptionalNonNegativeNumber(b.shippingFee) ?? 0,
      discount: parseOptionalNonNegativeNumber(b.discount) ?? 0,
      totalAmount: parseOptionalNonNegativeNumber(b.totalAmount),
      customerName,
      customerEmail,
      customerPhone,
      shippingAddress: b.shippingAddress && typeof b.shippingAddress === "object" ? b.shippingAddress : null,
      paymentReference: (b.paymentReference || "").toString().trim(),
      items: Array.from(merged.values()),
    },
  };
};

// Look up a SKU in standalone items first, then inside item groups.
const findBySku = async (sku) => {
  const rx = new RegExp(`^${escapeRegex(sku.trim())}$`, "i");

  const shoe = await ShoeItem.findOne({ sku: rx }).lean();
  if (shoe) {
    return {
      standalone: true,
      itemGroupId: null,
      itemId: String(shoe._id),
      itemName: shoe.itemName,
      displayName: shoe.itemName,
      sku: shoe.sku.trim(),
      rate: Number(shoe.sellingPrice) || 0,
      size: shoe.size || "",
      taxStr: shoe.taxRateIntra || shoe.taxRateInter || "",
      isActive: shoe.isActive !== false,
      warehouseStocks: shoe.warehouseStocks || [],
    };
  }

  const group = await ItemGroup.findOne({ "items.sku": rx }).lean();
  if (!group) return null;
  const variant = (group.items || []).find((v) => v.sku && rx.test(v.sku.trim()));
  if (!variant) return null;

  return {
    standalone: false,
    itemGroupId: String(group._id),
    itemId: String(variant._id),
    itemName: variant.name,
    displayName: group.name ? `${group.name} - ${variant.name}` : variant.name,
    sku: variant.sku.trim(),
    rate: Number(variant.sellingPrice) || 0,
    size: variant.size || "",
    taxStr: group.intraStateTaxRate || group.interStateTaxRate || "",
    isActive: group.isActive !== false && variant.isActive !== false,
    warehouseStocks: variant.warehouseStocks || [],
  };
};

// Sellable quantity in the given warehouse (availableForSale, else stockOnHand).
const findWarehouseStock = (warehouseStocks, warehouse) => {
  const target = warehouse.trim().toLowerCase();
  return (warehouseStocks || []).find(
    (s) => (s.warehouse || "").toString().trim().toLowerCase() === target
  );
};

// True when the item has a stock record for this warehouse.
export const hasWarehouseRecord = (warehouseStocks, warehouse) =>
  Boolean(findWarehouseStock(warehouseStocks, warehouse));

export const availableIn = (warehouseStocks, warehouse) => {
  const ws = findWarehouseStock(warehouseStocks, warehouse);
  if (!ws) return 0;
  const raw = ws.availableForSale != null && ws.availableForSale !== ""
    ? Number(ws.availableForSale)
    : Number(ws.stockOnHand);
  return Number.isFinite(raw) ? Math.max(0, raw) : 0;
};

const buildLine = (found, qty, rate) => ({
  item: found.displayName,
  itemData: {
    _id: found.itemId,
    itemName: found.itemName,
    itemGroupId: found.itemGroupId,
    sku: found.sku,
    isFromGroup: !found.standalone,
  },
  itemGroupId: found.itemGroupId,
  itemSku: found.sku,
  size: found.size,
  quantity: qty,
  rate,
  tax: found.taxStr || "",
  amount: round2(rate * qty),
});

const formatSyncResponse = (invoice, { duplicate = false } = {}) => ({
  success: true,
  ...(duplicate ? { duplicate: true } : {}),
  billId: String(invoice._id),
  billNumber: invoice.invoiceNumber,
  orderNumber: invoice.orderNumber,
  syncedAt: (invoice.createdAt instanceof Date
    ? invoice.createdAt
    : new Date(invoice.createdAt || Date.now())
  ).toISOString(),
});

const findExistingOrderInvoice = async (orderNumber, orderId) => {
  const byNumber = await SalesInvoice.findOne({ orderNumber }).lean();
  if (byNumber) return byNumber;

  if (orderId && orderId !== orderNumber) {
    const byId = await SalesInvoice.findOne({
      $or: [
        { orderNumber: orderId },
        { notes: { $regex: escapeRegex(`Order ID: ${orderId}`) } },
      ],
    }).lean();
    if (byId) return byId;
  }

  return null;
};

const processPublicOrder = async (parsed, cfg) => {
  // 1. Idempotency check: return existing bill without deducting stock again.
  const existing = await findExistingOrderInvoice(parsed.orderNumber, parsed.orderId);
  if (existing) {
    return { status: 200, body: formatSyncResponse(existing, { duplicate: true }) };
  }

  // 2. Validate every SKU and stock availability before mutating inventory.
  const problems = [];
  const resolvedLines = [];
  for (const item of parsed.items) {
    const found = await findBySku(item.sku);
    if (!found) {
      problems.push({ sku: item.sku, reason: "not found" });
      continue;
    }
    if (!found.isActive) {
      problems.push({ sku: item.sku, reason: "inactive" });
      continue;
    }
    const available = availableIn(found.warehouseStocks, cfg.warehouse);
    if (available < item.qty) {
      problems.push({
        sku: item.sku,
        reason: "insufficient stock",
        available,
        requested: item.qty,
      });
      continue;
    }
    const rate = item.unitPrice !== null ? item.unitPrice : found.rate;
    resolvedLines.push({ found, qty: item.qty, rate });
  }

  if (problems.length > 0) {
    return {
      status: 409,
      body: { success: false, message: "Some items cannot be ordered", problems },
    };
  }

  // 3. Deduct stock atomically per line using Rootfin's stock engine, with full rollback on error.
  const applied = [];
  const rollback = async () => {
    for (const l of applied) {
      try {
        await reverseStockOnInvoiceDelete([l], cfg.warehouse);
      } catch (err) {
        console.error("Rollback failed for line:", l.itemSku, err);
      }
    }
  };

  const lineItems = [];
  for (const { found, qty, rate } of resolvedLines) {
    const line = buildLine(found, qty, rate);
    let report;
    try {
      report = await updateStockOnInvoiceCreate([line], cfg.warehouse);
    } catch (err) {
      report = { failed: 1, error: err.message };
    }
    if (report?.failed > 0) {
      await rollback();
      return {
        status: 409,
        body: {
          success: false,
          message: `Stock could not be reserved for ${found.sku}`,
          problems: [{ sku: found.sku, reason: report.error || "stock update failed" }],
        },
      };
    }
    applied.push(line);
    lineItems.push(line);
  }

  // 4. Generate SalesInvoice using Rootfin's sequential numbering and billing fields.
  const computedSubTotal = round2(lineItems.reduce((sum, l) => sum + l.amount, 0));
  const subTotal = parsed.subtotal !== null ? parsed.subtotal : computedSubTotal;
  const discountAmount = parsed.discount;
  const adjustmentAmount = parsed.shippingFee;
  const finalTotal =
    parsed.totalAmount !== null
      ? parsed.totalAmount
      : Math.max(0, round2(subTotal - discountAmount + adjustmentAmount));

  let invoice;
  try {
    const invoiceNumber = await nextGlobalSalesInvoice("INV-");
    invoice = await SalesInvoice.create({
      invoiceNumber,
      invoiceDate: new Date(),
      customer: parsed.customerName,
      customerPhone: parsed.customerPhone,
      branch: cfg.branch,
      orderNumber: parsed.orderNumber,
      terms: "Due on Receipt",
      warehouse: cfg.warehouse,
      category: cfg.category,
      subCategory: cfg.subCategory,
      remark: "ONLINE / E-COMMERCE",
      paymentMethod: parsed.rootfinPaymentMethod,
      isSplitPayment: false,
      lineItems,
      customerNotes: "Thanks for your business.",
      subTotal,
      discountAmount,
      totalTax: 0,
      tdsTcsAmount: 0,
      adjustmentAmount,
      finalTotal,
      status: parsed.rootfinStatus,
      userId: cfg.userId,
      locCode: cfg.locCode,
      notes: buildOrderNotes({
        orderId: parsed.orderId,
        paymentMethod: parsed.paymentMethodRaw,
        paymentStatus: parsed.paymentStatusRaw,
        currency: parsed.currency,
        customerEmail: parsed.customerEmail,
        shippingAddress: parsed.shippingAddress,
        paymentReference: parsed.paymentReference,
      }),
    });
  } catch (err) {
    await rollback();
    throw err;
  }

  // 5. Post financial transaction for paid orders (preserves DayBook cash integrity for COD/PENDING).
  if (invoice.status === "paid") {
    try {
      await createFinancialTransaction(invoice);
    } catch (err) {
      console.error(`Financial transaction failed for ${invoice.invoiceNumber}:`, err);
    }
  }

  return { status: 201, body: formatSyncResponse(invoice) };
};

// POST /api/public/orders
export const createPublicOrder = async (req, res) => {
  const { data: parsed, error } = normalizeOrderPayload(req.body);
  if (error) {
    return res.status(400).json({ success: false, message: error });
  }

  const cfg = config();
  const lockKey = parsed.orderNumber.toLowerCase();

  try {
    // If an identical orderNumber is currently in flight, wait for it and return the idempotent result.
    if (inFlightOrders.has(lockKey)) {
      const result = await inFlightOrders.get(lockKey);
      if (result.status === 201) {
        return res.status(200).json({ ...result.body, duplicate: true });
      }
      return res.status(result.status).json(result.body);
    }

    const work = processPublicOrder(parsed, cfg);
    inFlightOrders.set(lockKey, work);
    try {
      const result = await work;
      return res.status(result.status).json(result.body);
    } finally {
      inFlightOrders.delete(lockKey);
    }
  } catch (err) {
    console.error("Public order sync failed:", err);
    return res.status(500).json({ success: false, message: "Failed to process order" });
  }
};
