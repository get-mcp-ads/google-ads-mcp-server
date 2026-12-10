/** Copyright 2026 GetMCPAds. SPDX-License-Identifier: Apache-2.0 */
/**
 * Converts amounts into the unit each platform expects.
 *
 * An assistant composing a call thinks in currency units. The four platforms
 * expect four different units, and a wrong unit does not raise an error:
 * Google accepts a budget of 12 micros, which is 0.000012 of a unit, or of
 * 12,000,000,000 micros if the factor is applied twice. The call succeeds and
 * the advertiser's account pays for it.
 *
 * Hence named, tested functions instead of inline multiplications in each tool.
 */

/** An amount the platform can receive: positive, finite, reasonable. */
function guard(amount: number, currency: string): number {
  if (!Number.isFinite(amount)) throw new Error(`Amount must be a finite number, received ${amount}.`);
  if (amount <= 0) throw new Error(`Amount must be greater than zero, received ${amount}.`);
  // A million currency units a day is not a budget, it is a typo or a
  // double conversion.
  if (amount > 1_000_000) {
    throw new Error(
      `Amount ${amount} ${currency} is above the safety ceiling of 1,000,000. ` +
        "If this is intentional, make the change in the platform's own interface.",
    );
  }
  return amount;
}

/** Google Ads: micro units of the account currency. */
export function toMicros(amount: number): number {
  return Math.round(guard(amount, "units") * 1_000_000);
}

/**
 * Pinterest: micro units of the account currency, like Google Ads.
 *
 * The fields are named `*_in_micro_currency` and `daily_spend_cap` uses the
 * same scale. Converting to thousandths instead would send a 50 EUR cap as
 * 0.05 EUR: the campaign stops at once while the call still reports success.
 */
export function toMicroCurrency(amount: number): number {
  return Math.round(guard(amount, "units") * 1_000_000);
}

/**
 * Meta: minor unit of the account currency, as an integer.
 *
 * The factor depends on the currency. The yen and the won have no minor unit,
 * so sending 1250 for 12.50 would multiply the spend by a hundred.
 */
const ZERO_DECIMAL = new Set(["JPY", "KRW", "CLP", "ISK", "VND", "UGX", "PYG", "RWF", "XOF", "XAF", "XPF", "BIF", "DJF", "GNF", "KMF", "MGA", "VUV"]);

export function toMinorUnits(amount: number, currency: string): number {
  const code = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) throw new Error(`Expected a three letter currency code, received "${currency}".`);
  const factor = ZERO_DECIMAL.has(code) ? 1 : 100;
  return Math.round(guard(amount, code) * factor);
}

/** TikTok takes the amount as is, in the account currency. */
export function toPlainAmount(amount: number): number {
  return Number(guard(amount, "units").toFixed(2));
}
