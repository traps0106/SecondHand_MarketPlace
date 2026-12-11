// Payment settings. PayPal runs in SANDBOX mode unless PAYPAL_ENV=live is set
// on purpose: sandbox uses PayPal's test system with test accounts and fake
// money, which is what this project's demo uses.

const API_BASE = {
    sandbox: "https://api-m.sandbox.paypal.com",
    live: "https://api-m.paypal.com",
};

export function getPayPalConfig() {
    const env = process.env.PAYPAL_ENV === "live" ? "live" : "sandbox";
    const clientId = process.env.PAYPAL_CLIENT_ID?.trim() || "";
    const secret = process.env.PAYPAL_CLIENT_SECRET?.trim() || "";
    return { env, clientId, secret, apiBase: API_BASE[env], enabled: Boolean(clientId && secret) };
}

// PayPal does not support the Bahraini dinar, so payments are charged in US
// dollars. The dinar is pegged to the dollar (1 USD = 0.376 BHD), so the rate
// is fixed; override with PAYPAL_BHD_USD_RATE if needed.
export const PAYMENT_CURRENCY = "USD";
export const getBhdToUsdRate = () => Number(process.env.PAYPAL_BHD_USD_RATE) || 1 / 0.376;

// BHD amount (number with up to 3 decimals) -> USD cents (integer).
export const bhdToUsdCents = (bhd) => Math.round(bhd * getBhdToUsdRate() * 100);
export const centsToUsd = (cents) => (cents / 100).toFixed(2);

// How long stock stays reserved while the buyer is paying at PayPal.
export const getPaymentHoldMs = () => (Number(process.env.PAYMENT_HOLD_MINUTES) || 15) * 60 * 1000;

// The marketplace's income comes from both sides of each sale, applied per
// seller order and rounded to the fils:
//   - the BUYER pays a service fee on top of the item prices (SERVICE_FEE_RATE, default 5%);
//   - the SELLER pays a commission out of the item prices (SELLER_COMMISSION_RATE, default 5%).
// Rates are fractions from 0 to 0.3; anything else falls back to the default.
const rateFrom = (name, fallback) => {
    const rate = Number(process.env[name]);
    return process.env[name] !== undefined && Number.isFinite(rate) && rate >= 0 && rate <= 0.3 ? rate : fallback;
};
export const getServiceFeeRate = () => rateFrom("SERVICE_FEE_RATE", 0.05);
export const getSellerCommissionRate = () => rateFrom("SELLER_COMMISSION_RATE", 0.05);
