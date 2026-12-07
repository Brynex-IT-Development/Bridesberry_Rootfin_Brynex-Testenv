// Unique 10-digit product codes (SKUs) for barcode tags.
// Codes come from the server in blocks, so every computer draws from one shared counter and no two
// computers can be given the same code. Each browser keeps its unused codes (the "lease") in
// localStorage and tops it up in the background, so getting a code is instant.
import baseUrl from "../api/api";

const LEASE_KEY = "brynex_product_code_lease_v1";
// Old per-browser counter. Sent to the server once so codes it already gave out are never reused.
const LEGACY_COUNTER_KEY = "brynex_last_unique_code_seq";
const MAX_CODES_PER_REQUEST = 1000;

export const createProductCodeLease = ({ storage, requestBlock, blockSize = 200, lowWater = 50 }) => {
  let memoryLease = null; // used only when localStorage is not available
  let inflight = null;

  const readRanges = () => {
    try {
      const raw = storage ? storage.getItem(LEASE_KEY) : memoryLease;
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (r) => Array.isArray(r) && Number.isSafeInteger(r[0]) && Number.isSafeInteger(r[1]) && r[0] <= r[1]
      );
    } catch {
      return [];
    }
  };

  const writeRanges = (ranges) => {
    const raw = JSON.stringify(ranges);
    if (storage) storage.setItem(LEASE_KEY, raw);
    else memoryLease = raw;
  };

  const available = () => readRanges().reduce((sum, [first, last]) => sum + (last - first + 1), 0);

  const fetchBlock = async (needed) => {
    const count = Math.min(MAX_CODES_PER_REQUEST, Math.max(blockSize, needed));
    const legacyFloor = storage?.getItem(LEGACY_COUNTER_KEY) || undefined;
    const result = await requestBlock(count, legacyFloor);
    const first = Number(result?.first);
    const last = Number(result?.last);
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last < first) {
      throw new Error("Invalid product code block from server");
    }
    writeRanges([...readRanges(), [first, last]]);
    if (legacyFloor) storage.removeItem(LEGACY_COUNTER_KEY);
  };

  // Make sure at least `minAvailable` codes are on hand. Resolves true when they are, false if the
  // server could not be reached.
  const ensure = async (minAvailable = lowWater) => {
    while (available() < minAvailable) {
      if (!inflight) {
        inflight = fetchBlock(minAvailable - available() + lowWater).finally(() => {
          inflight = null;
        });
      }
      try {
        await inflight;
      } catch (err) {
        console.warn("Could not get product codes from the server:", err);
        return false;
      }
    }
    return true;
  };

  // Take up to `count` codes right away. Returns fewer (or none) if the lease is running empty;
  // a background top-up is started whenever the lease gets low.
  const take = (count) => {
    const ranges = readRanges();
    const codes = [];
    while (codes.length < count && ranges.length > 0) {
      const range = ranges[0];
      codes.push(String(range[0]));
      if (range[0] === range[1]) ranges.shift();
      else range[0] += 1;
    }
    writeRanges(ranges);
    if (available() < lowWater) ensure(lowWater);
    return codes;
  };

  // One code, or "" if none are on hand yet (the caller treats "" as "waiting for a code")
  const next = () => take(1)[0] || "";

  return { next, take, ensure, available };
};

const API_URL = baseUrl?.baseUrl?.replace(/\/$/, "") || "http://localhost:7000";

const defaultLease = createProductCodeLease({
  storage: typeof window !== "undefined" && window.localStorage ? window.localStorage : null,
  requestBlock: async (count, floor) => {
    const response = await fetch(`${API_URL}/api/product-codes/reserve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ count, floor }),
    });
    if (!response.ok) throw new Error(`Server returned ${response.status}`);
    return response.json();
  },
});

export const getNextUniqueProductCode = defaultLease.next;
export const takeProductCodes = defaultLease.take;
export const ensureProductCodes = defaultLease.ensure;
