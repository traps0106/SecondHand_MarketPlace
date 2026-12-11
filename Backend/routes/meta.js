import { Router } from "express";
import {
    CURRENCY,
    LISTING_CATEGORIES,
    LISTING_CONDITIONS,
    LISTING_LIMITS,
    LISTING_STATUS_LABELS,
} from "../config/referenceData.js";
import {
    getBhdToUsdRate,
    getPaymentHoldMs,
    getPayPalConfig,
    getSellerCommissionRate,
    getServiceFeeRate,
    PAYMENT_CURRENCY,
} from "../config/payments.js";

// Read-only reference data the UI uses to build forms and filters.
const router = Router();

router.get("/", (req, res) => {
    res.set("Cache-Control", "public, max-age=300");
    // The PayPal client id is public by design (the browser needs it to show
    // PayPal's buttons); the secret stays on the server.
    const paypal = getPayPalConfig();
    res.json({
        categories: LISTING_CATEGORIES,
        conditions: LISTING_CONDITIONS,
        statuses: Object.entries(LISTING_STATUS_LABELS).map(([value, label]) => ({ value, label })),
        currency: CURRENCY,
        limits: { ...LISTING_LIMITS, maxYear: new Date().getFullYear() + 1 },
        // Shown at checkout and to sellers; the server calculates the actual amounts.
        serviceFeeRate: getServiceFeeRate(),
        sellerCommissionRate: getSellerCommissionRate(),
        payments: paypal.enabled
            ? {
                  provider: "paypal",
                  environment: paypal.env,
                  clientId: paypal.clientId,
                  currency: PAYMENT_CURRENCY,
                  bhdToUsdRate: getBhdToUsdRate(),
                  holdMinutes: getPaymentHoldMs() / 60000,
              }
            : null,
    });
});

export default router;
