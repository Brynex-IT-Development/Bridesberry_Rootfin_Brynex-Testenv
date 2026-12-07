// Stock checks for sales invoice create / edit / delete.
// Every model the controller reaches is stubbed with an in-memory store: no database is used.
import test, { beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

// Any query the stubs miss fails at once instead of waiting for a connection.
mongoose.set("bufferCommands", false);

const { default: SalesInvoice } = await import("../model/SalesInvoice.js");
const { default: ShoeItem } = await import("../model/ShoeItem.js");
const { default: ItemGroup } = await import("../model/ItemGroup.js");
const { default: User } = await import("../model/UserModel.js");
const { default: Transaction } = await import("../model/Transaction.js");
const { computeInvoiceStockChanges, getLineItemStockKey } = await import("../utils/invoiceStockDiff.js");
const { getStockForInvoiceLine } = await import("../utils/ultraEnhancedStockManagement.js");
const {
  createSalesInvoice,
  updateSalesInvoice,
  deleteSalesInvoice,
  findStockShortages,
} = await import("../controllers/SalesInvoiceController.js");

// ---------- in-memory store ----------

const SHOE_ID = "64b0000000000000000000a1";
const OTHER_ID = "64b0000000000000000000a2";
const GROUP_ID = "64b0000000000000000000b1";
const GROUP_ITEM_ID = "64b0000000000000000000b2";
const INVOICE_ID = "64b0000000000000000000c1";

let shoeItems;
let groups;
let invoices;

const clone = (value) => JSON.parse(JSON.stringify(value));

// Enough of a mongoose document for the stock helpers: mutate fields, then save().
const makeDoc = (data) => ({
  ...data,
  markModified() {},
  async save() { return this; },
  toObject() { return clone(this); },
});

// Chainable stand-in for a mongoose Query: await it for the doc, or .lean() for a plain copy.
const query = (resolve) => {
  const q = {
    select: () => q,
    sort: () => q,
    lean: async () => {
      const doc = await resolve();
      return doc ? clone(doc) : null;
    },
    then: (onFulfilled, onRejected) => Promise.resolve().then(resolve).then(onFulfilled, onRejected),
  };
  return q;
};

const castError = () => Object.assign(new Error("Cast to ObjectId failed"), { name: "CastError" });
const lookup = (map, id) => {
  if (!mongoose.Types.ObjectId.isValid(String(id))) throw castError();
  return map.get(String(id)) || null;
};

const shoeItem = (id, name, warehouseStocks) =>
  makeDoc({ _id: id, itemName: name, warehouseStocks });

const stockRow = (warehouse, qty) => ({
  warehouse,
  stockOnHand: qty,
  availableForSale: qty,
  physicalStockOnHand: qty,
  physicalAvailableForSale: qty,
});

const stockOf = (id, warehouse = "Warehouse") =>
  shoeItems.get(id).warehouseStocks.find((ws) => ws.warehouse === warehouse).stockOnHand;

const line = (id, name, quantity, extra = {}) => ({
  item: name,
  itemData: { _id: id, itemName: name, ...extra },
  quantity,
  rate: 100,
  amount: 100 * quantity,
});

const mockRes = () => {
  const res = { statusCode: 200, body: undefined };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
};

const waitFor = async (condition, ms = 2000) => {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error("timed out waiting for background stock update");
    await new Promise((r) => setTimeout(r, 10));
  }
};

beforeEach(() => {
  mock.restoreAll();
  // The stock helpers log every step; keep test output readable.
  mock.method(console, "log", () => {});
  mock.method(console, "warn", () => {});
  mock.method(console, "error", () => {});

  shoeItems = new Map();
  groups = new Map();
  invoices = new Map();

  mock.method(ShoeItem, "findById", (id) => query(() => lookup(shoeItems, id)));
  mock.method(ShoeItem, "findOne", (filter) => query(() => lookup(shoeItems, filter?._id)));
  mock.method(ItemGroup, "findById", (id) => query(() => lookup(groups, id)));
  mock.method(ItemGroup, "findOne", (filter) => query(() => lookup(groups, filter?._id)));

  mock.method(User, "findOne", () => query(() => ({ _id: "u1", email: "admin@test", role: "admin", power: "admin" })));
  mock.method(Transaction, "create", async (data) => data);
  mock.method(Transaction, "findOne", () => query(() => null));
  mock.method(Transaction, "deleteOne", async () => ({ deletedCount: 1 }));

  mock.method(SalesInvoice, "findOne", () => query(() => null));
  mock.method(SalesInvoice, "findById", (id) => query(() => lookup(invoices, id)));
  mock.method(SalesInvoice, "create", async (data) => {
    const doc = makeDoc({ _id: new mongoose.Types.ObjectId().toString(), ...clone(data) });
    invoices.set(doc._id, doc);
    return doc;
  });
  mock.method(SalesInvoice, "findByIdAndUpdate", async (id, body) => {
    const existing = lookup(invoices, id);
    if (!existing) return null;
    const updated = makeDoc({ ...clone(existing), ...clone(body) });
    invoices.set(String(id), updated);
    return updated;
  });
  mock.method(SalesInvoice, "findByIdAndDelete", async (id) => {
    const existing = lookup(invoices, id);
    invoices.delete(String(id));
    return existing;
  });
});

const saveInvoice = (data) => {
  const doc = makeDoc({ _id: INVOICE_ID, invoiceNumber: "INV-000001", customer: "C", ...data });
  invoices.set(INVOICE_ID, doc);
  return doc;
};

const createBody = (lineItems, extra = {}) => ({
  customer: "Test Customer",
  userId: "admin@test",
  branch: "Warehouse",
  warehouse: "Warehouse",
  category: "income",
  finalTotal: 100,
  invoiceDate: new Date().toISOString(),
  lineItems,
  ...extra,
});

// ---------- computeInvoiceStockChanges ----------

test("new invoice: rows of the same item are totalled per warehouse", () => {
  const { toDeduct, toRestore } = computeInvoiceStockChanges(null, {
    warehouse: "Warehouse",
    lineItems: [line(SHOE_ID, "Shoe", 1), line(SHOE_ID, "Shoe", 1), line(OTHER_ID, "Other", 3)],
  });
  assert.deepEqual(toRestore, {});
  assert.deepEqual(
    toDeduct.Warehouse.map((l) => [l.itemData._id, l.quantity]),
    [[SHOE_ID, 2], [OTHER_ID, 3]]
  );
});

test("warehouse falls back to branch, then to Warehouse", () => {
  const byBranch = computeInvoiceStockChanges(null, { branch: "G.Palakkad", lineItems: [line(SHOE_ID, "Shoe", 1)] });
  assert.deepEqual(Object.keys(byBranch.toDeduct), ["G.Palakkad"]);
  const byDefault = computeInvoiceStockChanges(null, { lineItems: [line(SHOE_ID, "Shoe", 1)] });
  assert.deepEqual(Object.keys(byDefault.toDeduct), ["Warehouse"]);
});

test("edit: only the change in quantity moves", () => {
  const old = { warehouse: "Warehouse", lineItems: [line(SHOE_ID, "Shoe", 5), line(OTHER_ID, "Other", 1)] };
  const more = computeInvoiceStockChanges(old, { ...old, lineItems: [line(SHOE_ID, "Shoe", 5), line(SHOE_ID, "Shoe", 4), line(OTHER_ID, "Other", 1)] });
  assert.deepEqual(more.toDeduct.Warehouse.map((l) => l.quantity), [4]);
  assert.deepEqual(more.toRestore, {});

  const fewer = computeInvoiceStockChanges(old, { ...old, lineItems: [line(SHOE_ID, "Shoe", 2)] });
  assert.deepEqual(fewer.toDeduct, {});
  assert.deepEqual(fewer.toRestore.Warehouse.map((l) => [l.itemData._id, l.quantity]), [[SHOE_ID, 3], [OTHER_ID, 1]]);

  assert.deepEqual(computeInvoiceStockChanges(old, old), { toDeduct: {}, toRestore: {} });
});

test("return/refund/cancel invoices restore stock and are never deducted", () => {
  for (const category of ["Return", "refund", " CANCEL "]) {
    const { toDeduct, toRestore } = computeInvoiceStockChanges(null, {
      category, warehouse: "Warehouse", lineItems: [line(SHOE_ID, "Shoe", 4)],
    });
    assert.deepEqual(toDeduct, {}, category);
    assert.equal(toRestore.Warehouse[0].quantity, 4, category);
  }
});

test("moving an invoice to another warehouse restores the old one and deducts the new one", () => {
  const old = { warehouse: "Warehouse", lineItems: [line(SHOE_ID, "Shoe", 2)] };
  const { toDeduct, toRestore } = computeInvoiceStockChanges(old, { ...old, warehouse: "Kannur Branch" });
  assert.equal(toRestore.Warehouse[0].quantity, 2);
  assert.equal(toDeduct["Kannur Branch"][0].quantity, 2);
});

test("deleted invoice restores everything it took", () => {
  const { toDeduct, toRestore } = computeInvoiceStockChanges(
    { warehouse: "Warehouse", lineItems: [line(SHOE_ID, "Shoe", 5), line(SHOE_ID, "Shoe", 1)] },
    null
  );
  assert.deepEqual(toDeduct, {});
  assert.equal(toRestore.Warehouse[0].quantity, 6);
});

test("rows with no item or no quantity are skipped", () => {
  const { toDeduct } = computeInvoiceStockChanges(null, {
    lineItems: [{ item: "typed by hand", quantity: 2 }, line(SHOE_ID, "Shoe", 0), line(OTHER_ID, "Other", -1)],
  });
  assert.deepEqual(toDeduct, {});
});

test("group items are keyed by group and SKU, falling back to the item id when there is no SKU", () => {
  assert.equal(
    getLineItemStockKey({ itemData: { _id: GROUP_ITEM_ID, itemGroupId: GROUP_ID, sku: " SKU-9 " } }),
    `group:${GROUP_ID}:sku-9`
  );
  assert.equal(
    getLineItemStockKey({ itemGroupId: GROUP_ID, itemSku: "ABC", itemData: { _id: GROUP_ITEM_ID } }),
    `group:${GROUP_ID}:abc`
  );
  const a = getLineItemStockKey({ itemData: { _id: "x1", itemGroupId: GROUP_ID } });
  const b = getLineItemStockKey({ itemData: { _id: "x2", itemGroupId: GROUP_ID } });
  assert.notEqual(a, b);
  assert.equal(getLineItemStockKey({ itemData: { _id: SHOE_ID } }), `item:${SHOE_ID}`);
});

// ---------- getStockForInvoiceLine ----------

test("getStockForInvoiceLine reads a standalone item's stock using the deduction's warehouse matching", async () => {
  shoeItems.set(SHOE_ID, shoeItem(SHOE_ID, "Shoe", [stockRow("Warehouse", 7), stockRow("Palakkad Branch", 2)]));
  assert.deepEqual(await getStockForInvoiceLine(line(SHOE_ID, "Shoe", 1), "Warehouse"), { itemName: "Shoe", found: true, stockOnHand: 7 });
  // "G.Palakkad" maps to "Palakkad Branch" in the deduction's warehouse table
  assert.equal((await getStockForInvoiceLine(line(SHOE_ID, "Shoe", 1), "G.Palakkad")).stockOnHand, 2);
  assert.equal((await getStockForInvoiceLine(line(SHOE_ID, "Shoe", 1), "Kannur Branch")).found, false);
});

test("getStockForInvoiceLine finds a group item by SKU", async () => {
  groups.set(GROUP_ID, makeDoc({
    _id: GROUP_ID,
    name: "Group",
    items: [
      { _id: "64b0000000000000000000b9", name: "Other size", sku: "G-40", warehouseStocks: [stockRow("Warehouse", 9)] },
      { _id: GROUP_ITEM_ID, name: "Group Shoe", sku: "G-41", warehouseStocks: [stockRow("Warehouse", 3)] },
    ],
  }));
  const result = await getStockForInvoiceLine(
    { item: "Group Shoe", itemData: { _id: "stale-id", itemGroupId: GROUP_ID, sku: "g-41", itemName: "Group Shoe" }, quantity: 1 },
    "Warehouse"
  );
  assert.deepEqual(result, { itemName: "Group Shoe", found: true, stockOnHand: 3 });
});

test("getStockForInvoiceLine treats a malformed id as not found", async () => {
  // Use the real model here: mongoose casts the id before it would need a connection.
  mock.restoreAll();
  const result = await getStockForInvoiceLine(line("not-an-object-id", "Broken", 1), "Warehouse");
  assert.deepEqual(result, { itemName: "Broken", found: false, stockOnHand: 0 });
});

// ---------- create ----------

test("create: the same item on two rows can't exceed its stock", async () => {
  shoeItems.set(SHOE_ID, shoeItem(SHOE_ID, "Shoe", [stockRow("Warehouse", 1)]));
  const res = mockRes();
  await createSalesInvoice({ body: createBody([line(SHOE_ID, "Shoe", 1), line(SHOE_ID, "Shoe", 1)]) }, res);

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.message, "Not enough stock:\nShoe: needs 2 pcs, only 1 available in Warehouse");
  assert.deepEqual(res.body.shortages, ["Shoe: needs 2 pcs, only 1 available in Warehouse"]);
  assert.equal(invoices.size, 0, "nothing saved");
  assert.equal(SalesInvoice.create.mock.callCount(), 0);
  assert.equal(stockOf(SHOE_ID), 1, "stock untouched");
});

test("create: an item with no stock row in the warehouse is refused", async () => {
  shoeItems.set(SHOE_ID, shoeItem(SHOE_ID, "Shoe", [stockRow("Kannur Branch", 5)]));
  const res = mockRes();
  await createSalesInvoice({ body: createBody([line(SHOE_ID, "Shoe", 1)], { branch: "Calicut", warehouse: "Calicut" }) }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.message, "Not enough stock:\nShoe: needs 1 pcs, but has no stock in Calicut");
});

test("create: a sale within stock saves and deducts", async () => {
  shoeItems.set(SHOE_ID, shoeItem(SHOE_ID, "Shoe", [stockRow("Warehouse", 2)]));
  const res = mockRes();
  await createSalesInvoice({ body: createBody([line(SHOE_ID, "Shoe", 1), line(SHOE_ID, "Shoe", 1)]) }, res);

  assert.equal(res.statusCode, 201);
  await waitFor(() => stockOf(SHOE_ID) === 0);
});

test("create: return invoices are not checked and put stock back", async () => {
  shoeItems.set(SHOE_ID, shoeItem(SHOE_ID, "Shoe", [stockRow("Warehouse", 0)]));
  const res = mockRes();
  await createSalesInvoice({ body: createBody([line(SHOE_ID, "Shoe", 4)], { category: "Return", finalTotal: -400 }) }, res);

  assert.equal(res.statusCode, 201);
  await waitFor(() => stockOf(SHOE_ID) === 4);
});

// ---------- update ----------
// Stock was 10, the invoice sold 9 + 1, then 4 were returned: rows are 5 + 1 and stock is 4.

const editedInvoice = () =>
  saveInvoice({ warehouse: "Warehouse", branch: "Warehouse", category: "income", returnStatus: "partial", finalTotal: 600, lineItems: [line(SHOE_ID, "Shoe", 5), line(SHOE_ID, "Shoe", 1)] });

test("update: adding up to the free stock saves and deducts only the extra", async () => {
  shoeItems.set(SHOE_ID, shoeItem(SHOE_ID, "Shoe", [stockRow("Warehouse", 4)]));
  editedInvoice();
  const res = mockRes();
  await updateSalesInvoice({
    params: { id: INVOICE_ID },
    body: { warehouse: "Warehouse", branch: "Warehouse", category: "income", finalTotal: 1000, lineItems: [line(SHOE_ID, "Shoe", 5), line(SHOE_ID, "Shoe", 1), line(SHOE_ID, "Shoe", 4)] },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(stockOf(SHOE_ID), 0);
});

test("update: going past the free stock is refused before saving", async () => {
  shoeItems.set(SHOE_ID, shoeItem(SHOE_ID, "Shoe", [stockRow("Warehouse", 4)]));
  editedInvoice();
  const res = mockRes();
  await updateSalesInvoice({
    params: { id: INVOICE_ID },
    body: { warehouse: "Warehouse", branch: "Warehouse", category: "income", finalTotal: 1100, lineItems: [line(SHOE_ID, "Shoe", 5), line(SHOE_ID, "Shoe", 1), line(SHOE_ID, "Shoe", 5)] },
  }, res);

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.message, "Not enough stock:\nShoe: needs 5 more pcs, only 4 available in Warehouse");
  assert.equal(SalesInvoice.findByIdAndUpdate.mock.callCount(), 0);
  assert.equal(invoices.get(INVOICE_ID).lineItems.length, 2, "invoice unchanged");
  assert.equal(stockOf(SHOE_ID), 4, "stock untouched");
});

test("update: lowering a quantity puts the difference back", async () => {
  shoeItems.set(SHOE_ID, shoeItem(SHOE_ID, "Shoe", [stockRow("Warehouse", 4)]));
  editedInvoice();
  const res = mockRes();
  await updateSalesInvoice({
    params: { id: INVOICE_ID },
    body: { warehouse: "Warehouse", finalTotal: 300, lineItems: [line(SHOE_ID, "Shoe", 3)] },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(stockOf(SHOE_ID), 7);
});

test("update: the return flow's update to the original invoice is not checked and moves no stock", async () => {
  // Stock 0 after the sale; the Return invoice has already put 4 back.
  shoeItems.set(SHOE_ID, shoeItem(SHOE_ID, "Shoe", [stockRow("Warehouse", 4)]));
  saveInvoice({ warehouse: "Warehouse", category: "income", finalTotal: 1000, lineItems: [line(SHOE_ID, "Shoe", 9), line(SHOE_ID, "Shoe", 1)] });
  const res = mockRes();
  await updateSalesInvoice({
    params: { id: INVOICE_ID },
    body: { lineItems: [line(SHOE_ID, "Shoe", 5), line(SHOE_ID, "Shoe", 1)], returnStatus: "partial", finalTotal: 600 },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(stockOf(SHOE_ID), 4, "not restored a second time");
  assert.equal(invoices.get(INVOICE_ID).returnStatus, "partial");
});

test("update: a full return with empty lineItems still saves", async () => {
  shoeItems.set(SHOE_ID, shoeItem(SHOE_ID, "Shoe", [stockRow("Warehouse", 6)]));
  editedInvoice();
  const res = mockRes();
  await updateSalesInvoice({ params: { id: INVOICE_ID }, body: { lineItems: [], returnStatus: "FULL" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(stockOf(SHOE_ID), 6);
});

test("update: editing a return invoice is not blocked when its returned quantity grows", async () => {
  shoeItems.set(SHOE_ID, shoeItem(SHOE_ID, "Shoe", [stockRow("Warehouse", 0)]));
  saveInvoice({ warehouse: "Warehouse", category: "Return", finalTotal: -200, lineItems: [line(SHOE_ID, "Shoe", 2)] });
  const res = mockRes();
  await updateSalesInvoice({
    params: { id: INVOICE_ID },
    body: { warehouse: "Warehouse", category: "Return", finalTotal: -300, lineItems: [line(SHOE_ID, "Shoe", 3)] },
  }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(stockOf(SHOE_ID), 1);
});

test("update: a body without lineItems skips the stock check", async () => {
  shoeItems.set(SHOE_ID, shoeItem(SHOE_ID, "Shoe", [stockRow("Warehouse", 0)]));
  editedInvoice();
  const res = mockRes();
  await updateSalesInvoice({ params: { id: INVOICE_ID }, body: { status: "Paid", finalTotal: 600 } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(invoices.get(INVOICE_ID).status, "paid");
});

test("update: a missing invoice is a 404", async () => {
  const res = mockRes();
  await updateSalesInvoice({ params: { id: INVOICE_ID }, body: { lineItems: [] } }, res);
  assert.equal(res.statusCode, 404);
});

test("findStockShortages: messages say 'more' only for edits", async () => {
  shoeItems.set(SHOE_ID, shoeItem(SHOE_ID, "Shoe", [stockRow("Warehouse", 0.5)]));
  const invoice = { warehouse: "Warehouse", lineItems: [line(SHOE_ID, "Shoe", 1)] };
  assert.deepEqual(await findStockShortages(null, invoice), ["Shoe: needs 1 pcs, only 0.5 available in Warehouse"]);
  assert.deepEqual(
    await findStockShortages({ ...invoice, lineItems: [] }, invoice),
    ["Shoe: needs 1 more pcs, only 0.5 available in Warehouse"]
  );
  assert.deepEqual(await findStockShortages(invoice, invoice), []);
});

// ---------- delete ----------

test("delete: a sale's stock is put back", async () => {
  shoeItems.set(SHOE_ID, shoeItem(SHOE_ID, "Shoe", [stockRow("Warehouse", 4)]));
  editedInvoice();
  const res = mockRes();
  await deleteSalesInvoice({ params: { id: INVOICE_ID }, body: {}, query: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(stockOf(SHOE_ID), 10);
  assert.equal(invoices.size, 0);
});
