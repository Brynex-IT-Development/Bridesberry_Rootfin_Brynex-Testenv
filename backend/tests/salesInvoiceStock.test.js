// Stock checks of the sales invoice controller, run against in-memory model
// stubs: nothing here touches a database.
import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import SalesInvoice from "../model/SalesInvoice.js";
import User from "../model/UserModel.js";
import ItemGroup from "../model/ItemGroup.js";
import ShoeItem from "../model/ShoeItem.js";
import Transaction from "../model/Transaction.js";
import {
  createSalesInvoice,
  updateSalesInvoice,
  deleteSalesInvoice,
} from "../controllers/SalesInvoiceController.js";
import { computeInvoiceStockChanges } from "../utils/invoiceStockDiff.js";
import { updateStockOnInvoiceCreate, reverseStockOnInvoiceDelete } from "../utils/ultraEnhancedStockManagement.js";

const GROUP_ID = "65a000000000000000000001";
const ITEM_ID = "65a0000000000000000000a1";
const INVOICE_ID = "65a0000000000000000000c1";
const STORE = "Kannur Branch";
const ITEM_NAME = "Sherwani - Red/40";

const line = (quantity, overrides = {}) => ({
  item: ITEM_NAME,
  itemData: { _id: ITEM_ID, itemName: ITEM_NAME, itemGroupId: GROUP_ID, sku: "SHW-RED-40" },
  itemGroupId: GROUP_ID,
  itemSku: "SHW-RED-40",
  quantity,
  rate: 100,
  amount: 100 * quantity,
  ...overrides,
});

const invoiceBody = (lineItems, overrides = {}) => ({
  invoiceNumber: "INV-TEST-1",
  invoiceDate: "2026-12-06",
  customer: "Test Customer",
  userId: "admin@example.com",
  branch: STORE,
  warehouse: STORE,
  category: "income",
  finalTotal: 100,
  status: "sent",
  lineItems,
  ...overrides,
});

// ---- in-memory models -------------------------------------------------------

let groups;
let invoices;
let calls;

const castError = () => Object.assign(new Error("Cast to ObjectId failed"), { name: "CastError" });
const isObjectId = (id) => /^[0-9a-f]{24}$/i.test(String(id));

// A thenable that behaves like a mongoose query: .lean() gives plain data,
// awaiting it directly gives a document with save() and toObject().
const query = (load, toDocument) => {
  let lean = false;
  const q = {
    lean() { lean = true; return q; },
    select() { return q; },
    sort() { return q; },
    then(resolve, reject) {
      return Promise.resolve()
        .then(() => {
          const data = load();
          if (!data) return null;
          const copy = structuredClone(data);
          return lean ? copy : toDocument(copy);
        })
        .then(resolve, reject);
    },
  };
  return q;
};

const plain = (doc) => {
  const { save, markModified, toObject, ...rest } = doc;
  return structuredClone(rest);
};

const groupDocument = (copy) => Object.assign(copy, {
  markModified() {},
  async save() { groups.set(String(copy._id), plain(copy)); return copy; },
});

const invoiceDocument = (copy) => Object.assign(copy, {
  toObject() { return plain(copy); },
});

const findGroup = (id) => () => {
  if (!isObjectId(id)) throw castError();
  return groups.get(String(id));
};

const stubs = {
  "SalesInvoice.findById": [SalesInvoice, "findById", (id) =>
    query(() => { if (!isObjectId(id)) throw castError(); return invoices.get(String(id)); }, invoiceDocument)],
  "SalesInvoice.findOne": [SalesInvoice, "findOne", () => query(() => null, invoiceDocument)],
  "SalesInvoice.create": [SalesInvoice, "create", async (data) => {
    calls.created.push(data);
    return { _id: "65a0000000000000000000d1", ...structuredClone(data) };
  }],
  "SalesInvoice.findByIdAndUpdate": [SalesInvoice, "findByIdAndUpdate", (id, body) => {
    calls.updated.push(body);
    return query(() => {
      const saved = invoices.get(String(id));
      if (!saved) return null;
      const merged = { ...saved, ...structuredClone(body) };
      invoices.set(String(id), merged);
      return merged;
    }, invoiceDocument);
  }],
  "SalesInvoice.findByIdAndDelete": [SalesInvoice, "findByIdAndDelete", async (id) => {
    invoices.delete(String(id));
    return null;
  }],
  "User.findOne": [User, "findOne", () =>
    query(() => ({ _id: "65a0000000000000000000e1", email: "admin@example.com", power: "admin", role: "admin" }), (u) => u)],
  "ItemGroup.findById": [ItemGroup, "findById", (id) => query(findGroup(id), groupDocument)],
  "ItemGroup.findOne": [ItemGroup, "findOne", (filter) => query(findGroup(filter?._id), groupDocument)],
  "ItemGroup.findByIdAndUpdate": [ItemGroup, "findByIdAndUpdate", () => query(() => null, (d) => d)],
  "ShoeItem.findById": [ShoeItem, "findById", (id) =>
    query(() => { if (!isObjectId(id)) throw castError(); return null; }, (d) => d)],
  "Transaction.findOne": [Transaction, "findOne", () => query(() => null, (d) => d)],
  "Transaction.create": [Transaction, "create", async (data) => data],
  "Transaction.deleteOne": [Transaction, "deleteOne", async () => ({ deletedCount: 1 })],
};

const originals = [];
const originalConsole = { log: console.log, warn: console.warn, error: console.error };

beforeEach(() => {
  groups = new Map([[GROUP_ID, {
    _id: GROUP_ID,
    name: "Sherwani",
    items: [{
      _id: ITEM_ID,
      name: ITEM_NAME,
      sku: "SHW-RED-40",
      warehouseStocks: [
        { warehouse: "Warehouse", stockOnHand: 20, availableForSale: 20, physicalStockOnHand: 20, physicalAvailableForSale: 20 },
        { warehouse: STORE, stockOnHand: 1, availableForSale: 1, physicalStockOnHand: 1, physicalAvailableForSale: 1 },
      ],
    }],
  }]]);
  invoices = new Map();
  calls = { created: [], updated: [] };

  for (const [model, name, stub] of Object.values(stubs)) {
    originals.push([model, name, model[name]]);
    model[name] = stub;
  }
  // The controller and stock utils log every step.
  console.log = console.warn = console.error = () => {};
});

afterEach(() => {
  for (const [model, name, original] of originals.splice(0)) model[name] = original;
  Object.assign(console, originalConsole);
});

// ---- helpers ----------------------------------------------------------------

const call = async (handler, req) => {
  const res = {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
  await handler({ params: {}, query: {}, ...req }, res);
  return res;
};

const stockIn = (warehouse) =>
  groups.get(GROUP_ID).items[0].warehouseStocks.find((ws) => ws.warehouse === warehouse).stockOnHand;

const setStock = (warehouse, quantity) => {
  const group = groups.get(GROUP_ID);
  const ws = group.items[0].warehouseStocks.find((w) => w.warehouse === warehouse);
  Object.assign(ws, { stockOnHand: quantity, availableForSale: quantity, physicalStockOnHand: quantity, physicalAvailableForSale: quantity });
};

// Creating an invoice moves stock after it responds.
const backgroundWork = () => new Promise((resolve) => setTimeout(resolve, 50));

// An invoice of 9+1 that a return of 4 brought down to 5+1: the store has 4 left.
const saveReturnedInvoice = () => {
  setStock(STORE, 4);
  invoices.set(INVOICE_ID, {
    _id: INVOICE_ID,
    ...invoiceBody([line(5), line(1)]),
    returnStatus: "partial",
  });
};

// ---- computeInvoiceStockChanges ---------------------------------------------

test("stock changes total the rows of each item and net an edit against the saved invoice", () => {
  const created = computeInvoiceStockChanges(null, invoiceBody([line(1), line(1)]));
  assert.deepEqual(created.toRestore, {});
  assert.equal(created.toDeduct[STORE].length, 1);
  assert.equal(created.toDeduct[STORE][0].quantity, 2);

  const saved = invoiceBody([line(5), line(1)]);
  const added = computeInvoiceStockChanges(saved, invoiceBody([line(5), line(1), line(4)]));
  assert.equal(added.toDeduct[STORE][0].quantity, 4);
  assert.deepEqual(added.toRestore, {});

  const reduced = computeInvoiceStockChanges(saved, invoiceBody([line(5)]));
  assert.equal(reduced.toRestore[STORE][0].quantity, 1);
  assert.deepEqual(reduced.toDeduct, {});

  const unchanged = computeInvoiceStockChanges(saved, invoiceBody([line(1), line(5)]));
  assert.deepEqual(unchanged, { toDeduct: {}, toRestore: {} });

  const moved = computeInvoiceStockChanges(saved, invoiceBody([line(6)], { warehouse: "Warehouse" }));
  assert.equal(moved.toRestore[STORE][0].quantity, 6);
  assert.equal(moved.toDeduct.Warehouse[0].quantity, 6);

  const returned = computeInvoiceStockChanges(null, invoiceBody([line(3)], { category: "Return" }));
  assert.deepEqual(returned.toDeduct, {});
  assert.equal(returned.toRestore[STORE][0].quantity, 3);

  const deleted = computeInvoiceStockChanges(saved, null);
  assert.equal(deleted.toRestore[STORE][0].quantity, 6);

  const freeText = computeInvoiceStockChanges(null, invoiceBody([{ item: "Alteration", quantity: 1 }]));
  assert.deepEqual(freeText, { toDeduct: {}, toRestore: {} });

  const branchOnly = computeInvoiceStockChanges(null, invoiceBody([line(1)], { warehouse: "" }));
  assert.equal(branchOnly.toDeduct[STORE][0].quantity, 1);
});

// ---- create -----------------------------------------------------------------

test("a new invoice cannot sell more than the stock, counting every row of the item", async () => {
  const refused = await call(createSalesInvoice, { body: invoiceBody([line(1), line(1)]) });
  assert.equal(refused.statusCode, 400);
  assert.equal(refused.body.message, `Not enough stock:\n${ITEM_NAME}: needs 2 pcs, only 1 available in ${STORE}`);
  assert.equal(refused.body.shortages.length, 1);
  assert.equal(calls.created.length, 0);

  await backgroundWork();
  assert.equal(stockIn(STORE), 1);

  const saved = await call(createSalesInvoice, { body: invoiceBody([line(1)]) });
  assert.equal(saved.statusCode, 201);
  await backgroundWork();
  assert.equal(stockIn(STORE), 0);
  assert.equal(stockIn("Warehouse"), 20);
});

test("a new invoice is refused for an item that has no stock row", async () => {
  const unknownGroupItem = line(1, {
    item: "Missing size",
    itemData: { _id: "65a0000000000000000000a9", itemName: "Missing size", itemGroupId: GROUP_ID, sku: "NOPE" },
    itemSku: "NOPE",
  });
  const badId = line(1, {
    item: "Bad id",
    itemData: { _id: "not-an-object-id", itemName: "Bad id" },
    itemGroupId: null,
    itemSku: "",
  });

  const refused = await call(createSalesInvoice, { body: invoiceBody([unknownGroupItem, badId]) });
  assert.equal(refused.statusCode, 400);
  assert.deepEqual(refused.body.shortages.map((s) => s.message).sort(), [
    `Bad id: needs 1 pcs, but has no stock in ${STORE}`,
    `Missing size: needs 1 pcs, but has no stock in ${STORE}`,
  ]);
  assert.equal(calls.created.length, 0);
});

test("a return invoice is not checked and puts its stock back", async () => {
  setStock(STORE, 0);
  const saved = await call(createSalesInvoice, {
    body: invoiceBody([line(3)], { invoiceNumber: "RTN-TEST-1", category: "Return", finalTotal: -300 }),
  });
  assert.equal(saved.statusCode, 201);
  await backgroundWork();
  assert.equal(stockIn(STORE), 3);
});

// ---- update -----------------------------------------------------------------

test("an edit can use the stock its saved rows took, plus what is left", async () => {
  saveReturnedInvoice();

  const refused = await call(updateSalesInvoice, {
    params: { id: INVOICE_ID },
    body: invoiceBody([line(5), line(1), line(5)]),
  });
  assert.equal(refused.statusCode, 400);
  assert.equal(refused.body.message, `Not enough stock:\n${ITEM_NAME}: needs 5 more pcs, only 4 available in ${STORE}`);
  assert.equal(calls.updated.length, 0);
  assert.equal(stockIn(STORE), 4);

  const saved = await call(updateSalesInvoice, {
    params: { id: INVOICE_ID },
    body: invoiceBody([line(5), line(1), line(4)]),
  });
  assert.equal(saved.statusCode, 200);
  assert.equal(stockIn(STORE), 0);
});

test("an edit that lowers quantities puts the difference back", async () => {
  saveReturnedInvoice();
  const saved = await call(updateSalesInvoice, {
    params: { id: INVOICE_ID },
    body: invoiceBody([line(3), line(1)]),
  });
  assert.equal(saved.statusCode, 200);
  assert.equal(stockIn(STORE), 6);
});

test("the return flow's update of the original invoice saves without moving stock", async () => {
  saveReturnedInvoice();
  setStock(STORE, 0);

  const partial = await call(updateSalesInvoice, {
    params: { id: INVOICE_ID },
    body: { lineItems: [line(5)], returnStatus: "Partial", userId: "admin@example.com" },
  });
  assert.equal(partial.statusCode, 200);
  assert.equal(stockIn(STORE), 0);

  const full = await call(updateSalesInvoice, {
    params: { id: INVOICE_ID },
    body: { lineItems: [], returnStatus: "full", userId: "admin@example.com" },
  });
  assert.equal(full.statusCode, 200);
  assert.equal(stockIn(STORE), 0);
});

test("an update without line items is not checked", async () => {
  saveReturnedInvoice();
  setStock(STORE, 0);
  const saved = await call(updateSalesInvoice, {
    params: { id: INVOICE_ID },
    body: { status: "paid", userId: "admin@example.com" },
  });
  assert.equal(saved.statusCode, 200);
  assert.equal(stockIn(STORE), 0);
});

test("updating a missing invoice is a 404", async () => {
  const missing = await call(updateSalesInvoice, {
    params: { id: "65a0000000000000000000f1" },
    body: invoiceBody([line(1)]),
  });
  assert.equal(missing.statusCode, 404);
  assert.equal(calls.updated.length, 0);
});

// ---- delete -----------------------------------------------------------------

test("deleting an invoice puts back the stock it took", async () => {
  saveReturnedInvoice();
  const deleted = await call(deleteSalesInvoice, { params: { id: INVOICE_ID }, body: {} });
  assert.equal(deleted.statusCode, 200);
  assert.equal(stockIn(STORE), 10);
});

// ---- stock saves -------------------------------------------------------------

test("stock moves even when the item has an unrelated field outside its allowed values", async () => {
  // A real document, as loaded from the database, with a category the schema rejects.
  const item = ShoeItem.hydrate({
    _id: "65a0000000000000000000b1",
    itemName: "Loose item",
    category: "test12",
    warehouseStocks: [{ warehouse: "Warehouse", stockOnHand: 3, availableForSale: 3, physicalStockOnHand: 3, physicalAvailableForSale: 3 }],
  });
  const writes = [];
  const originalUpdateOne = ShoeItem.collection.updateOne;
  ShoeItem.collection.updateOne = async (_filter, update) => {
    writes.push(update);
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
  };
  ShoeItem.findById = async () => item;

  const looseLine = {
    item: "Loose item",
    itemData: { _id: "65a0000000000000000000b1", itemName: "Loose item", itemGroupId: null, sku: "LOOSE-1" },
    itemGroupId: null,
    itemSku: "LOOSE-1",
    quantity: 2,
  };
  try {
    const result = await updateStockOnInvoiceCreate([looseLine], "Warehouse");
    assert.equal(result.successful, 1);
    assert.equal(writes.length, 1);
    assert.equal(item.warehouseStocks[0].stockOnHand, 1);

    await reverseStockOnInvoiceDelete([{ ...looseLine, quantity: 1 }], "Warehouse");
    assert.equal(writes.length, 2);
    assert.equal(item.warehouseStocks[0].stockOnHand, 2);
  } finally {
    ShoeItem.collection.updateOne = originalUpdateOne;
  }
});
