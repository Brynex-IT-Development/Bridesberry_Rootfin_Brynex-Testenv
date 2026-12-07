// Works out how much stock an invoice create, edit or delete has to move.
// Pure functions only: nothing here reads or writes the database.

const STOCK_RETURNING_CATEGORIES = ["return", "refund", "cancel"];

// Return/refund/cancel invoices put stock back instead of taking it.
export const isStockReturningInvoice = (invoice) =>
  STOCK_RETURNING_CATEGORIES.includes(String(invoice?.category || "").toLowerCase().trim());

// The same resolution the controller uses when it deducts stock for an invoice.
export const getInvoiceStockWarehouse = (invoice) =>
  invoice?.warehouse || invoice?.branch || "Warehouse";

// Lines with the same key draw on the same stock row.
// Group items: group id + SKU. SKU is optional on group items, so fall back to the
// item's own id (then its name) rather than letting SKU-less items in one group collide.
export const getLineItemStockKey = (lineItem) => {
  const itemData = lineItem?.itemData || {};
  const groupId = itemData.itemGroupId || lineItem?.itemGroupId;
  if (groupId) {
    const sku = String(itemData.sku || lineItem?.itemSku || "").toLowerCase().trim();
    if (sku) return `group:${groupId}:${sku}`;
    if (itemData._id) return `group:${groupId}:id:${itemData._id}`;
    const name = String(itemData.itemName || itemData.name || lineItem?.item || "").toLowerCase().trim();
    return name ? `group:${groupId}:name:${name}` : null;
  }
  return itemData._id ? `item:${itemData._id}` : null;
};

// Total quantity per (warehouse, item) for one invoice, negative for returns.
const totalInvoiceQuantities = (invoice) => {
  const totals = new Map();
  if (!invoice || !Array.isArray(invoice.lineItems)) return totals;

  const warehouse = String(getInvoiceStockWarehouse(invoice)).trim();
  const sign = isStockReturningInvoice(invoice) ? -1 : 1;

  for (const lineItem of invoice.lineItems) {
    const itemKey = getLineItemStockKey(lineItem);
    const quantity = parseFloat(lineItem?.quantity) || 0;
    if (!itemKey || quantity <= 0) continue;

    const key = `${warehouse.toLowerCase()}\u0000${itemKey}`;
    const entry = totals.get(key) || { warehouse, lineItem, quantity: 0 };
    entry.quantity += sign * quantity;
    totals.set(key, entry);
  }
  return totals;
};

const addToWarehouse = (grouped, warehouse, entry) => {
  (grouped[warehouse] ||= []).push(entry);
};

/**
 * Stock to move when oldInvoice becomes newInvoice.
 * Pass oldInvoice = null for a new invoice, newInvoice = null for a deleted one.
 * Returns { toDeduct, toRestore }, each { [warehouse]: [lineItem with quantity = amount to move] }.
 */
export const computeInvoiceStockChanges = (oldInvoice, newInvoice) => {
  const oldTotals = totalInvoiceQuantities(oldInvoice);
  const newTotals = totalInvoiceQuantities(newInvoice);
  const toDeduct = {};
  const toRestore = {};

  for (const key of new Set([...oldTotals.keys(), ...newTotals.keys()])) {
    const before = oldTotals.get(key);
    const after = newTotals.get(key);
    const delta = (after?.quantity || 0) - (before?.quantity || 0);
    if (Math.abs(delta) < 1e-9) continue;

    // Prefer the new invoice's line: it carries the latest item data.
    const source = after || before;
    const entry = { ...source.lineItem, quantity: Math.abs(delta) };
    addToWarehouse(delta > 0 ? toDeduct : toRestore, source.warehouse, entry);
  }

  return { toDeduct, toRestore };
};
