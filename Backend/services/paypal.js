import { getPayPalConfig, PAYMENT_CURRENCY } from "../config/payments.js";

// Talks to the PayPal REST API (Orders v2 and Payments v2). This is the only
// module that does, and the client secret never leaves the server.
// https://developer.paypal.com/docs/api/orders/v2/

const TIMEOUT_MS = 20_000;

// `status` is the HTTP status our API should answer with; `issue` is PayPal's
// error code (e.g. INSTRUMENT_DECLINED) when it sent one.
export class PaymentError extends Error {
    constructor(message, status, { issue = null, cause } = {}) {
        super(message, { cause });
        this.name = "PaymentError";
        this.status = status;
        this.issue = issue;
    }
}

let cachedToken = null; // { value, expiresAt, key }

async function accessToken() {
    const { clientId, secret, apiBase, enabled } = getPayPalConfig();
    if (!enabled) throw new PaymentError("PayPal payments are not configured on the server", 503);
    const key = `${apiBase}|${clientId}`;
    if (cachedToken?.key === key && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;

    let res;
    let body;
    try {
        res = await fetch(`${apiBase}/v1/oauth2/token`, {
            method: "POST",
            headers: {
                Authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString("base64")}`,
                "Content-Type": "application/x-www-form-urlencoded",
            },
            body: "grant_type=client_credentials",
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        body = await res.json();
    } catch (error) {
        throw new PaymentError("Could not reach PayPal. Please try again.", 502, { cause: error });
    }
    if (!res.ok || typeof body?.access_token !== "string") {
        throw new PaymentError("PayPal refused the server's credentials. Check PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET.", 502, {
            cause: new Error(`PayPal OAuth HTTP ${res.status}: ${body?.error ?? "unknown"}`),
        });
    }
    cachedToken = { value: body.access_token, expiresAt: Date.now() + (Number(body.expires_in) || 300) * 1000, key };
    return cachedToken.value;
}

// One authenticated JSON request. `requestId` makes POSTs idempotent: PayPal
// returns the original result if the same request is sent twice.
async function call(method, path, { body, requestId } = {}) {
    const { apiBase } = getPayPalConfig();
    const token = await accessToken();
    let res;
    let data;
    try {
        res = await fetch(`${apiBase}${path}`, {
            method,
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
                Prefer: "return=representation",
                ...(requestId && { "PayPal-Request-Id": requestId }),
            },
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const text = await res.text();
        data = text ? JSON.parse(text) : {};
    } catch (error) {
        throw new PaymentError("Could not reach PayPal. Please try again.", 502, { cause: error });
    }
    if (!res.ok) {
        const issue = data?.details?.[0]?.issue ?? data?.name ?? null;
        throw new PaymentError(data?.details?.[0]?.description ?? data?.message ?? "PayPal could not complete the request", res.status === 422 ? 422 : 502, {
            issue,
            cause: new Error(`PayPal ${method} ${path} HTTP ${res.status} ${issue ?? ""}`),
        });
    }
    return data;
}

// Creates a PayPal order the buyer then approves in PayPal's window.
export function createPayPalOrder({ referenceId, amountUsd, description }) {
    return call("POST", "/v2/checkout/orders", {
        requestId: `create-${referenceId}`,
        body: {
            intent: "CAPTURE",
            purchase_units: [
                {
                    reference_id: referenceId,
                    custom_id: referenceId,
                    description: description.slice(0, 127),
                    amount: { currency_code: PAYMENT_CURRENCY, value: amountUsd },
                },
            ],
            payment_source: {
                paypal: {
                    experience_context: {
                        brand_name: "Parts Market",
                        shipping_preference: "NO_SHIPPING",
                        user_action: "PAY_NOW",
                    },
                },
            },
        },
    });
}

export const getPayPalOrder = (paypalOrderId) => call("GET", `/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}`);

// Takes the money the buyer approved.
export const capturePayPalOrder = (paypalOrderId, requestId) =>
    call("POST", `/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}/capture`, { requestId, body: {} });

// Returns `amountUsd` of a capture to the buyer.
export const refundPayPalCapture = (captureId, amountUsd, requestId) =>
    call("POST", `/v2/payments/captures/${encodeURIComponent(captureId)}/refund`, {
        requestId,
        body: { amount: { currency_code: PAYMENT_CURRENCY, value: amountUsd } },
    });

// The completed capture inside a capture/GET response, or null.
export function completedCapture(paypalOrder) {
    const capture = paypalOrder?.purchase_units?.[0]?.payments?.captures?.[0];
    return paypalOrder?.status === "COMPLETED" && capture?.status === "COMPLETED" ? capture : null;
}
