import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { classifyMongoTransaction } from "../../utils/incomeExpenseClassification.js";

const SAMPLE_EXPENSES = new Set([
  "rent",
  "dry cleaning",
  "shoe sales return",
  "shirt sales return",
  "jewellery sales return",
  "jewelry sales return",
]);

describe("classifyMongoTransaction (Income & Expenses Report)", () => {
  it("classifies POS jewellery sales invoice (INV- with category=income, subCategory=General) into income under Jewellery Sales", () => {
    const result = classifyMongoTransaction(
      {
        date: "2026-12-06T00:00:00.000Z",
        locCode: "155",
        invoiceNo: "INV-009197",
        customerName: "Aisha",
        type: "income",
        category: "income",
        subCategory: "General",
        cash: "3000",
        bank: "0",
        upi: "0",
        rbl: "0",
        paymentMethod: "Cash",
        isAdminLevel: false,
      },
      { expenseCategories: SAMPLE_EXPENSES, userCanSeeAdminExpenses: false, fallbackLocCode: "155" }
    );

    assert.ok(result);
    assert.equal(result.bucket, "income");
    assert.equal(result.row.category, "Jewellery Sales");
    assert.equal(result.row.subCategory, "Jewellery Sales");
    assert.equal(result.row.cash, 3000);
    assert.equal(result.row.invoiceNo, "INV-009197");
    assert.equal(result.row.customerName, "Aisha");
  });

  it("classifies online Bridesberry storefront order (INV- with type=Sales, category=Sales, subCategory=Online) into income under Jewellery Sales", () => {
    const result = classifyMongoTransaction(
      {
        date: "2026-12-20T10:15:00.000Z",
        locCode: "155",
        invoiceNo: "INV-009210",
        customerName: "Meera",
        type: "Sales",
        category: "Sales",
        subCategory: "Online",
        cash: 0,
        bank: 0,
        upi: 2450,
        rbl: 0,
        paymentMethod: "UPI",
      },
      { expenseCategories: SAMPLE_EXPENSES, userCanSeeAdminExpenses: false, fallbackLocCode: "155" }
    );

    assert.ok(result);
    assert.equal(result.bucket, "income");
    assert.equal(result.row.category, "Jewellery Sales");
    assert.equal(result.row.subCategory, "Online Jewellery Sales");
    assert.equal(result.row.upi, 2450);
  });

  it("classifies split-payment jewellery invoice across cash, bank, upi, and razorpay", () => {
    const result = classifyMongoTransaction(
      {
        date: "2026-12-21T00:00:00.000Z",
        locCode: "155",
        invoiceNo: "INV-009211",
        type: "Receivable",
        category: "Sales",
        subCategory: "",
        cash: "500",
        bank: "700",
        upi: "800",
        rbl: "200",
      },
      { expenseCategories: SAMPLE_EXPENSES, userCanSeeAdminExpenses: false, fallbackLocCode: "155" }
    );

    assert.ok(result);
    assert.equal(result.bucket, "income");
    assert.equal(result.row.category, "Jewellery Sales");
    assert.equal(result.row.cash, 500);
    assert.equal(result.row.bank, 700);
    assert.equal(result.row.upi, 800);
    assert.equal(result.row.rbl, 200);
  });

  it("classifies manual jewellery sales entry without INV- prefix into income under Jewellery Sales", () => {
    const result = classifyMongoTransaction(
      {
        date: "2026-12-22T00:00:00.000Z",
        locCode: "155",
        invoiceNo: "155-12",
        type: "income",
        category: "jewellery sales",
        subCategory: "",
        cash: "1500",
      },
      { expenseCategories: SAMPLE_EXPENSES, userCanSeeAdminExpenses: false, fallbackLocCode: "155" }
    );

    assert.ok(result);
    assert.equal(result.bucket, "income");
    assert.equal(result.row.category, "Jewellery Sales");
    assert.equal(result.row.subCategory, "Jewellery Sales");
  });

  it("keeps legacy shoe/shirt sales under Sales category", () => {
    const result = classifyMongoTransaction(
      {
        date: "2026-12-10T00:00:00.000Z",
        locCode: "155",
        invoiceNo: "INV-009200",
        type: "income",
        category: "income",
        subCategory: "shoe sales",
        cash: "1200",
      },
      { expenseCategories: SAMPLE_EXPENSES, userCanSeeAdminExpenses: false, fallbackLocCode: "155" }
    );

    assert.ok(result);
    assert.equal(result.bucket, "income");
    assert.equal(result.row.category, "Sales");
    assert.equal(result.row.subCategory, "shoe sales");
  });

  it("keeps RTN- return invoices under expense with clean Sales Return subcategory", () => {
    const result = classifyMongoTransaction(
      {
        date: "2026-12-06T00:00:00.000Z",
        locCode: "155",
        invoiceNo: "RTN-000002",
        type: "Return",
        category: "Return",
        subCategory: "General",
        cash: "-1000",
      },
      { expenseCategories: SAMPLE_EXPENSES, userCanSeeAdminExpenses: false, fallbackLocCode: "155" }
    );

    assert.ok(result);
    assert.equal(result.bucket, "expense");
    assert.equal(result.row.category, "Return Invoice");
    assert.equal(result.row.subCategory, "Sales Return");
    assert.equal(result.row.cash, -1000);
  });

  it("keeps regular expenses and admin visibility filtering intact", () => {
    const hiddenAdmin = classifyMongoTransaction(
      {
        date: "2026-12-12T00:00:00.000Z",
        locCode: "155",
        invoiceNo: "INV-009299",
        type: "income",
        category: "income",
        subCategory: "General",
        cash: "5000",
        isAdminLevel: true,
      },
      { expenseCategories: SAMPLE_EXPENSES, userCanSeeAdminExpenses: false, fallbackLocCode: "155" }
    );
    assert.equal(hiddenAdmin, null);

    const rentExpense = classifyMongoTransaction(
      {
        date: "2026-12-12T00:00:00.000Z",
        locCode: "155",
        invoiceNo: "155-2",
        type: "expense",
        category: "rent",
        cash: "-4000",
      },
      { expenseCategories: SAMPLE_EXPENSES, userCanSeeAdminExpenses: false, fallbackLocCode: "155" }
    );
    assert.ok(rentExpense);
    assert.equal(rentExpense.bucket, "expense");
    assert.equal(rentExpense.row.category, "rent");
  });
});
