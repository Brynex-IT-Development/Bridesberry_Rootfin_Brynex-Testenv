import test from "node:test";
import assert from "node:assert/strict";
import {
  parseTaxRate,
  parseDimensions,
  parseWeight,
  shapeStandaloneProduct,
  shapeVariantProduct,
} from "../controllers/PublicProductController.js";
import {
  normalizeOrderPayload,
  mapPaymentMethod,
  mapInvoiceStatus,
  buildOrderNotes,
} from "../controllers/PublicOrderController.js";
import { requirePublicApiKey } from "../route/PublicProductRoutes.js";

test("parseTaxRate handles Rootfin tax strings and non-taxable items", () => {
  assert.equal(parseTaxRate("non-taxable", "18%", ""), 0);
  assert.equal(parseTaxRate("taxable", "GST3 [3%]", ""), 3);
  assert.equal(parseTaxRate("taxable", "12.5%", ""), 12.5);
  assert.equal(parseTaxRate("taxable", "", "IGST18 [18%]"), 18);
  assert.equal(parseTaxRate("taxable", "5", ""), 5);
  assert.equal(parseTaxRate("taxable", "", ""), null);
});

test("parseDimensions and parseWeight parse common Rootfin formats", () => {
  assert.deepEqual(parseDimensions("10 x 10 x 5"), {
    packageLength: 10,
    packageWidth: 10,
    packageHeight: 5,
  });
  assert.deepEqual(parseDimensions("12.5x8x4 cm"), {
    packageLength: 12.5,
    packageWidth: 8,
    packageHeight: 4,
  });
  assert.deepEqual(parseDimensions(""), {
    packageLength: null,
    packageWidth: null,
    packageHeight: null,
  });

  assert.equal(parseWeight("0.2"), 0.2);
  assert.equal(parseWeight("0.25 kg"), 0.25);
  assert.equal(parseWeight("200 g"), 0.2);
  assert.equal(parseWeight(""), null);
});

test("shapeStandaloneProduct maps all required Bridesberry fields", () => {
  const shaped = shapeStandaloneProduct(
    {
      _id: "665f1a2b3c4d5e6f7a8b9c0d",
      sku: " BB-NECK-001 ",
      itemCode: "8901234567890",
      itemName: "Bridal Kundan Necklace",
      salesDescription: "Handcrafted gold-plated kundan necklace",
      sellingPrice: 2499,
      mrp: 2999,
      costPrice: 1200,
      unit: "pcs",
      category: "other",
      brand: "Bridesberry",
      size: "Free Size",
      hsnCode: "7117",
      taxPreference: "taxable",
      taxRateIntra: "GST3 [3%]",
      dimensions: "10 x 10 x 5",
      weight: "200 g",
      isActive: true,
      warehouseStocks: [
        { warehouse: "Brides Berry", availableForSale: 14, stockOnHand: 16 },
      ],
      updatedAt: "2026-05-01T10:00:00.000Z",
    },
    "Brides Berry"
  );

  assert.equal(shaped.id, "665f1a2b3c4d5e6f7a8b9c0d");
  assert.equal(shaped.sku, "BB-NECK-001");
  assert.equal(shaped.barcode, "8901234567890");
  assert.equal(shaped.name, "Bridal Kundan Necklace");
  assert.equal(shaped.description, "Handcrafted gold-plated kundan necklace");
  assert.equal(shaped.sellingPrice, 2499);
  assert.equal(shaped.mrp, 2999);
  assert.equal(shaped.costPrice, 1200);
  assert.equal(shaped.stock, 14);
  assert.equal(shaped.unit, "pcs");
  assert.equal(shaped.brand, "Bridesberry");
  assert.equal(shaped.size, "Free Size");
  assert.equal(shaped.hsnCode, "7117");
  assert.equal(shaped.taxRate, 3);
  assert.equal(shaped.packageLength, 10);
  assert.equal(shaped.packageWidth, 10);
  assert.equal(shaped.packageHeight, 5);
  assert.equal(shaped.packageWeight, 0.2);
  assert.equal(shaped.isActive, true);
  assert.equal(shaped.updatedAt, "2026-05-01T10:00:00.000Z");
});

test("shapeVariantProduct inherits group metadata and extracts variant attributes", () => {
  const shaped = shapeVariantProduct(
    {
      _id: "group1",
      name: "Temple Jhumka",
      description: "Traditional South Indian jhumka",
      unit: "pair",
      category: "other",
      brand: "Bridesberry",
      taxPreference: "taxable",
      intraStateTaxRate: "3%",
      isActive: true,
      attributeRows: [
        { attribute: "Material", options: ["Gold Plated Silver"] },
        { attribute: "Color", options: ["Antique Gold"] },
        { attribute: "Occasion", options: ["Bridal"] },
      ],
      updatedAt: "2026-05-02T12:00:00.000Z",
    },
    {
      _id: "var1",
      name: "Antique Gold",
      sku: "BB-JHUM-01",
      sellingPrice: 1499,
      mrp: 1999,
      costPrice: 700,
      hsnCode: "7117",
      isActive: true,
      attributeCombination: ["Gold Plated Silver", "Antique Gold", "Bridal"],
      warehouseStocks: [{ warehouse: "Brides Berry", stockOnHand: 8 }],
    },
    "Brides Berry"
  );

  assert.equal(shaped.id, "var1");
  assert.equal(shaped.sku, "BB-JHUM-01");
  assert.equal(shaped.name, "Temple Jhumka - Antique Gold");
  assert.equal(shaped.material, "Gold Plated Silver");
  assert.equal(shaped.color, "Antique Gold");
  assert.equal(shaped.occasion, "Bridal");
  assert.equal(shaped.stock, 8);
  assert.equal(shaped.taxRate, 3);
  assert.equal(shaped.subCategory, null);
});

test("normalizeOrderPayload validates and normalizes Bridesberry order payload", () => {
  const { data, error } = normalizeOrderPayload({
    orderId: "uuid-1234",
    orderNumber: "BB-2026-0001",
    paymentMethod: "PHONEPE",
    paymentStatus: "PAID",
    currency: "INR",
    subtotal: 2499,
    shippingFee: 0,
    discount: 0,
    totalAmount: 2499,
    customer: {
      name: "Ananya Nair",
      email: "ananya@example.com",
      phone: "9876543210",
    },
    shippingAddress: {
      line1: "MG Road",
      city: "Kochi",
      state: "Kerala",
      pincode: "682016",
      country: "India",
    },
    items: [
      { sku: "BB-001", name: "Necklace", quantity: 1, unitPrice: 2499, totalPrice: 2499 },
      { sku: "bb-001", name: "Necklace", quantity: 2, unitPrice: 2499, totalPrice: 4998 },
    ],
  });

  assert.equal(error, undefined);
  assert.equal(data.orderNumber, "BB-2026-0001");
  assert.equal(data.orderId, "uuid-1234");
  assert.equal(data.rootfinPaymentMethod, "UPI");
  assert.equal(data.rootfinStatus, "paid");
  assert.equal(data.customerName, "Ananya Nair");
  assert.equal(data.customerPhone, "9876543210");
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].qty, 3);
  assert.equal(data.items[0].unitPrice, 2499);
});

test("payment method, status, and notes helpers map COD and PHONEPE cleanly", () => {
  assert.equal(mapPaymentMethod("PHONEPE"), "UPI");
  assert.equal(mapPaymentMethod("COD"), "Cash");
  assert.equal(mapInvoiceStatus("PAID", "PHONEPE"), "paid");
  assert.equal(mapInvoiceStatus("PENDING", "COD"), "sent");

  const notes = buildOrderNotes({
    orderId: "ord-1",
    paymentMethod: "COD",
    paymentStatus: "PENDING",
    currency: "INR",
    customerEmail: "test@example.com",
    shippingAddress: { line1: "123 Street", city: "Kochi", state: "KL", pincode: "682001", country: "India" },
  });
  assert.match(notes, /ONLINE \/ E-COMMERCE/);
  assert.match(notes, /Order ID: ord-1/);
  assert.match(notes, /Payment: COD \(PENDING\)/);
  assert.match(notes, /Ship To: 123 Street, Kochi, KL, 682001, India/);
});

test("requirePublicApiKey enforces x-api-key header", () => {
  const prev = process.env.PUBLIC_API_KEY;
  try {
    delete process.env.PUBLIC_API_KEY;
    delete process.env.ROOTFIN_API_KEY;

    const makeRes = () => {
      const out = { statusCode: 200, body: null };
      return {
        out,
        status(code) {
          out.statusCode = code;
          return this;
        },
        json(payload) {
          out.body = payload;
          return this;
        },
      };
    };

    // Unconfigured -> 503
    let nextCalled = false;
    const res503 = makeRes();
    requirePublicApiKey({ method: "GET", headers: {} }, res503, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res503.out.statusCode, 503);

    // Configured, wrong key -> 401
    process.env.PUBLIC_API_KEY = "super-secret-key";
    const res401 = makeRes();
    requirePublicApiKey({ method: "GET", headers: { "x-api-key": "wrong" } }, res401, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res401.out.statusCode, 401);

    // Configured, valid key -> next()
    const res200 = makeRes();
    requirePublicApiKey(
      { method: "POST", headers: { "x-api-key": "super-secret-key" } },
      res200,
      () => {
        nextCalled = true;
      }
    );
    assert.equal(nextCalled, true);
  } finally {
    if (prev === undefined) delete process.env.PUBLIC_API_KEY;
    else process.env.PUBLIC_API_KEY = prev;
  }
});
