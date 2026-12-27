// Pure transaction classification helpers for IncomeExpenseReport.jsx

export const SHOE_OR_SHIRT_SALES_LABELS = new Set([
  "shoe sales",
  "shirt sales",
  "mixed sales",
]);

export const SALES_RETURN_LABELS = new Set([
  "shoe sales return",
  "shirt sales return",
  "mixed sales return",
  "jewellery sales return",
  "jewelry sales return",
]);

export const JEWELLERY_SALES_LABELS = new Set([
  "jewellery sales",
  "jewelry sales",
  "online jewellery sales",
  "online jewelry sales",
]);

const GENERIC_SUBCATEGORIES = new Set(["", "general", "income", "sales", "receivable"]);

const normalizeJewellerySubCategory = (rawSubCategory, rawCategory) => {
  const sub = String(rawSubCategory || "").trim();
  const subLower = sub.toLowerCase();
  const catLower = String(rawCategory || "").toLowerCase().trim();

  if (subLower === "online" || subLower === "online jewellery sales" || subLower === "online jewelry sales") {
    return "Online Jewellery Sales";
  }
  if (GENERIC_SUBCATEGORIES.has(subLower) || subLower === "jewellery sales" || subLower === "jewelry sales") {
    return "Jewellery Sales";
  }
  if (catLower === "jewellery sales" || catLower === "jewelry sales") {
    return sub || "Jewellery Sales";
  }
  return sub || "Jewellery Sales";
};

/**
 * Classifies a MongoDB Transaction document into one of the Income & Expenses Report buckets:
 * "income" | "expense" | "cashToBank" | "bankToCash" | "securityRefund" | null (skipped)
 */
export function classifyMongoTransaction(
  t,
  { expenseCategories, userCanSeeAdminExpenses = false, fallbackLocCode = "" } = {}
) {
  const tp = String(t?.type || "").toLowerCase().trim();
  const sub = String(t?.subCategory || "").toLowerCase().trim();
  const cat = String(t?.category || "").toLowerCase().trim();
  const inv = String(t?.invoiceNo || "").toUpperCase().trim();

  const isShoeOrShirtSale = SHOE_OR_SHIRT_SALES_LABELS.has(sub) || SHOE_OR_SHIRT_SALES_LABELS.has(cat);
  const isExplicitJewellerySale = JEWELLERY_SALES_LABELS.has(sub) || JEWELLERY_SALES_LABELS.has(cat);
  const isSalesReturn = SALES_RETURN_LABELS.has(sub) || SALES_RETURN_LABELS.has(cat);
  const isReturnInvoice = inv.startsWith("RTN-") || inv.startsWith("RET-");

  const rmk = String(t?.remark || t?.remarks || "").toUpperCase();
  const expType = String(t?.expenseType || "").toLowerCase().trim();
  const isDirectOrIndirect =
    expType === "direct" ||
    expType === "indirect" ||
    rmk.includes("[DIRECT") ||
    rmk.includes("[INDIRECT") ||
    tp === "direct" ||
    tp === "indirect" ||
    tp === "direct expense" ||
    tp === "indirect expense";

  const isBankToCash =
    cat === "bank to cash" ||
    sub === "bank to cash" ||
    cat.includes("bank to cash") ||
    sub.includes("bank to cash") ||
    cat.includes("cash to branch") ||
    sub.includes("cash to branch");

  const isCashToBank =
    !isBankToCash &&
    (cat === "bulk amount transfer" ||
      cat === "cash to bank" ||
      sub === "bulk amount transfer" ||
      sub === "cash to bank" ||
      tp === "money transfer");

  const isSecurityRefund =
    cat.includes("security refund") ||
    sub.includes("security refund") ||
    (tp === "return" && !isSalesReturn && !isReturnInvoice);

  const isExpenseCategory =
    tp === "expense" ||
    isDirectOrIndirect ||
    Boolean(expenseCategories?.has(cat));

  const isActualExpense = isExpenseCategory || isReturnInvoice;

  const isNonSaleReturnOrRefund =
    isActualExpense ||
    isSalesReturn ||
    isReturnInvoice ||
    isBankToCash ||
    isCashToBank ||
    isSecurityRefund ||
    tp === "return" ||
    cat === "return" ||
    cat === "refund" ||
    cat === "cancel";

  // Jewellery sales include:
  // - POS sales invoices (INV- prefix, typically saved with type/category="income", subCategory="General")
  // - Online Bridesberry orders (INV- prefix, type="Sales", category="Sales", subCategory="Online")
  // - Explicit "jewellery sales" / "jewelry sales" entries
  const isSalesInvoice = inv.startsWith("INV-") && !isNonSaleReturnOrRefund;
  const isJewellerySale =
    !isShoeOrShirtSale &&
    !isNonSaleReturnOrRefund &&
    (isExplicitJewellerySale || isSalesInvoice || cat === "sales" || tp === "sales");

  if (t?.isAdminLevel && !userCanSeeAdminExpenses) {
    return null; // Skip every admin-only income or expense for store users
  }

  const normalizedCategory =
    isShoeOrShirtSale && isActualExpense
      ? "Sales Return"
      : isShoeOrShirtSale
        ? "Sales"
        : isJewellerySale
          ? "Jewellery Sales"
          : isSalesReturn
            ? "Sales Return"
            : isReturnInvoice
              ? "Return Invoice"
              : isBankToCash
                ? "Bank to Cash"
                : isCashToBank
                  ? "Cash to Bank"
                  : t?.category || "Uncategorized";

  let normalizedSubCategory =
    isShoeOrShirtSale && isActualExpense
      ? sub === "shoe sales" || cat === "shoe sales"
        ? "Shoe Sales Return"
        : sub === "shirt sales" || cat === "shirt sales"
          ? "Shirt Sales Return"
          : "Mixed Sales Return"
      : isShoeOrShirtSale
        ? t?.subCategory || t?.category || "Sales"
        : isJewellerySale
          ? normalizeJewellerySubCategory(t?.subCategory, t?.category)
          : isSalesReturn
            ? t?.subCategory || t?.category || "Sales Return"
            : isReturnInvoice
              ? GENERIC_SUBCATEGORIES.has(sub)
                ? "Sales Return"
                : t?.subCategory || "Sales Return"
              : isBankToCash
                ? "Bank to Cash"
                : isCashToBank
                  ? "Cash to Bank"
                  : t?.subCategory || t?.category || "";

  const originalSubCategory = normalizedSubCategory;

  if (isExpenseCategory && userCanSeeAdminExpenses && !isReturnInvoice) {
    normalizedSubCategory = t?.isAdminLevel ? "Admin Entry" : "Store Entry";
  }

  const row = {
    date: String(t?.date || "").split("T")[0],
    invoiceNo: t?.invoiceNo || t?.locCode || "",
    customerName: t?.customerName || "",
    category: normalizedCategory,
    originalCategory: t?.category || "",
    subCategory: normalizedSubCategory,
    originalSubCategory,
    remark: t?.remark || t?.remarks || "",
    cash: Number(t?.cash || 0),
    rbl: Number(t?.rbl || t?.rblRazorPay || 0),
    bank: Number(t?.bank || 0),
    upi: Number(t?.upi || 0),
    locCode: t?.locCode || fallbackLocCode,
    _id: t?._id,
    hasAttachment: Boolean(t?.hasAttachment),
    paymentMethod: t?.paymentMethod || "",
  };

  if (isBankToCash) {
    return { bucket: "bankToCash", row };
  }
  if (isCashToBank) {
    return { bucket: "cashToBank", row };
  }
  if (isSecurityRefund) {
    row.category = "Security Refund";
    row.subCategory = "Security Refund";
    return { bucket: "securityRefund", row };
  }
  if (isReturnInvoice || tp === "return" || isSalesReturn) {
    return { bucket: "expense", row };
  }
  if (isJewellerySale || isShoeOrShirtSale || tp === "income") {
    return { bucket: "income", row };
  }
  if (isExpenseCategory) {
    return { bucket: "expense", row };
  }

  return null;
}
