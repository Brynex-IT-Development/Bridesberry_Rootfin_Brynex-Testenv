// Works out how much stock an invoice change takes or gives back, per warehouse
// and item, so creating, editing and deleting an invoice all move stock the
// same way.

const STOCK_RETURNING_CATEGORIES = ["return", "refund", "cancel"];

// The warehouse an invoice's stock moves in. Creating an invoice deducts from
// this same warehouse.
export const getInvoiceStockWarehouse = (invoice) =>
  invoice?.warehouse || invoice?.branch || "Warehouse";

export const isStockReturningInvoice = (invoice) =>
  STOCK_RETURNING_CATEGORIES.includes(String(invoice?.category || "").toLowerCase().trim());

// Line items with the same key draw on the same stock row.
export const getLineItemStockKey = (lineItem) => {
  const itemData = lineItem?.itemData;
  const itemGroupId = itemData?.itemGroupId || lineItem?.itemGroupId;
  if (itemGroupId) {
    const sku = String(itemData?.sku || lineItem?.itemSku || "").toLowerCase().trim();
    // Without a SKU, fall back to the id so that different SKU-less items of
    // one group are not counted as one item.
    const itemInGroup = sku || (itemData?._id ? `id:${itemData._id}` : "");
    return itemInGroup ? `group:${itemGroupId}:${itemInGroup}` : null;
  }
  return itemData?._id ? `item:${itemData._id}` : null;
};

// Total quantity per warehouse and item. Return, refund and cancel invoices
// give stock back, so their quantities count negative.
const totalQuantities = (invoice) => {
  const totals = new Map();
  if (!invoice) return totals;

  const warehouse = getInvoiceStockWarehouse(invoice);
  const sign = isStockReturningInvoice(invoice) ? -1 : 1;

  for (const lineItem of invoice.lineItems || []) {
    const itemKey = getLineItemStockKey(lineItem);
    const quantity = parseFloat(lineItem?.quantity) || 0;
    if (!itemKey || quantity <= 0) continue;

    const key = `${String(warehouse).toLowerCase().trim()}|${itemKey}`;
    const entry = totals.get(key) || { warehouse, lineItem, quantity: 0 };
    entry.quantity += sign * quantity;
    totals.set(key, entry);
  }
  return totals;
};

/**
 * Compares the stock an invoice used before and after a change. Pass null as
 * oldInvoice when creating and null as newInvoice when deleting.
 *
 * Returns { toDeduct, toRestore }, each grouped by warehouse:
 * { [warehouse]: [lineItem with quantity = the difference] }.
 */
export const computeInvoiceStockChanges = (oldInvoice, newInvoice) => {
  const oldTotals = totalQuantities(oldInvoice);
  const newTotals = totalQuantities(newInvoice);
  const toDeduct = {};
  const toRestore = {};

  for (const key of new Set([...oldTotals.keys(), ...newTotals.keys()])) {
    const before = oldTotals.get(key);
    const after = newTotals.get(key);
    const delta = (after?.quantity || 0) - (before?.quantity || 0);
    if (Math.abs(delta) < 1e-9) continue;

    // Prefer the new line item: its itemData is the one the user saved last.
    const { warehouse, lineItem } = after || before;
    const target = delta > 0 ? toDeduct : toRestore;
    (target[warehouse] ||= []).push({ ...lineItem, quantity: Math.abs(delta) });
  }

  return { toDeduct, toRestore };
};
