import { Decimal } from "decimal.js";

const CURRENCY_DECIMALS: Record<string, number> = {
  INR: 2,
  USD: 2,
  EUR: 2,
  GBP: 2,
  AED: 2,
  SGD: 2,
  JPY: 0,
};

/**
 * Converts a decimal currency amount to integer minor units (e.g. paise for INR).
 */
export function toMinorUnits(amount: string | number, currency: string): bigint {
  if (typeof currency !== "string" || currency.trim() === "") {
    throw new Error("Currency code must be a non-empty string");
  }
  const normalizedCurrency = currency.trim().toUpperCase();
  const decimals = CURRENCY_DECIMALS[normalizedCurrency];

  if (decimals === undefined) {
    throw new Error(`Unsupported currency code: ${currency}`);
  }

  if (typeof amount === "number") {
    if (!Number.isFinite(amount)) {
      throw new Error(`Invalid numeric amount: ${String(amount)}`);
    }
  } else if (typeof amount === "string") {
    if (amount.trim() === "") {
      throw new Error("Amount string must not be empty");
    }
  } else {
    throw new Error("Amount must be a string or number");
  }

  let decimalValue: Decimal;
  try {
    decimalValue = new Decimal(amount);
  } catch {
    throw new Error(`Invalid decimal amount: ${String(amount)}`);
  }

  if (!decimalValue.isFinite()) {
    throw new Error(`Amount must be finite: ${String(amount)}`);
  }

  if (decimalValue.decimalPlaces() > decimals) {
    throw new Error(
      `Amount ${String(amount)} exceeds ${decimals} decimal places allowed for ${normalizedCurrency}`,
    );
  }

  const scaled = decimalValue.times(new Decimal(10).pow(decimals));
  if (!scaled.isInteger()) {
    throw new Error(`Scaled amount is not an integer for ${normalizedCurrency}`);
  }

  return BigInt(scaled.toFixed(0));
}
