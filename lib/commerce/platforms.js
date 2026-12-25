// What each store platform sends and how it signs it (isomorphic, pure). The ingest route verifies and
// maps these; the Stores screen shows the same list as setup instructions, so the two never drift.

export const SHOPIFY_TOPICS = [
  "products/create",
  "products/update",
  "products/delete",
  "checkouts/create",
  "checkouts/update",
  "orders/create",
  "orders/updated",
  "orders/paid",
  "orders/fulfilled",
  "orders/cancelled",
  "refunds/create",
];

export const WOOCOMMERCE_TOPICS = ["product.created", "product.updated", "product.deleted", "order.created", "order.updated"];

// Geiger's own event types for custom storefronts (and extra events from any platform's backend).
export const CUSTOM_EVENT_TYPES = [
  { type: "product.upsert", description: "Create or update a catalogue product." },
  { type: "product.deleted", description: "Remove a product from the catalogue." },
  { type: "product.viewed", description: "A known shopper viewed a product page." },
  { type: "cart.updated", description: "A cart changed; idle carts are marked abandoned." },
  { type: "checkout.started", description: "A shopper reached checkout." },
  { type: "order.placed", description: "An order was placed; closes the cart and redeems coupons." },
  { type: "order.updated", description: "Order status changed (paid, fulfilled, cancelled)." },
  { type: "order.refunded", description: "Money was refunded on an order." },
];

export const PLATFORMS = {
  shopify: {
    key: "shopify",
    label: "Shopify",
    // Shopify generates the signing secret; the merchant pastes it into Geiger.
    secretSource: "store",
    signatureHeader: "X-Shopify-Hmac-Sha256",
    topics: SHOPIFY_TOPICS,
    setup: "In Shopify admin open Settings → Notifications → Webhooks, create a JSON webhook for each topic below pointing at the ingest URL, then paste the signing secret Shopify shows under the webhook list.",
  },
  woocommerce: {
    key: "woocommerce",
    label: "WooCommerce",
    secretSource: "geiger",
    signatureHeader: "X-WC-Webhook-Signature",
    topics: WOOCOMMERCE_TOPICS,
    setup: "In WordPress open WooCommerce → Settings → Advanced → Webhooks and add a webhook per topic below with the ingest URL as delivery URL and the signing secret as Secret. WooCommerce has no abandoned-checkout webhook, so send cart.updated events from your theme or backend.",
  },
  custom: {
    key: "custom",
    label: "Custom",
    secretSource: "geiger",
    signatureHeader: "X-Geiger-Signature",
    topics: CUSTOM_EVENT_TYPES.map((e) => e.type),
    setup: "POST JSON events from your backend to the ingest URL. Sign the raw body with HMAC-SHA256 using the signing secret and send it as X-Geiger-Signature: sha256=<hex>.",
  },
};

// What the customer creates on their side so Geiger can set up webhooks and read the store's history. Each way
// lists the steps and the fields to paste; field keys match readCredentials() in connection.js.
export const API_SETUP = {
  shopify: [
    {
      method: "app",
      label: "New app",
      steps: [
        "Open dev.shopify.com with the account that owns the store and create an app.",
        "In the app's version settings, add these Admin API scopes and release the version: read_products, read_orders, read_customers. Add write_discounts if Geiger should create coupon codes.",
        "In the app's Settings → Access requests, open Protected customer data access, choose customer data with name, email, phone and address, and request it. Shopify allows it right away.",
        "Install the app on your store.",
        "Copy the client ID and client secret from the app's settings.",
      ],
      fields: [
        { key: "address", label: "Store address", placeholder: "acme.myshopify.com", hint: "The one ending in .myshopify.com." },
        { key: "clientId", label: "Client ID", placeholder: "Paste the client ID", mono: true },
        { key: "clientSecret", label: "Client secret", placeholder: "Paste the client secret", secret: true },
      ],
      note: "Shopify shares the last 60 days of orders. For older ones, add the read_all_orders scope too. Shopify only shares customers' names and emails when the store is on the Grow plan or higher.",
    },
    {
      method: "token",
      label: "Older custom app",
      steps: [
        "For an app made in the Shopify admin before 2026: open Settings → Apps → Develop apps and pick it.",
        "Check that it has read_products, read_orders and read_customers. Add write_discounts if Geiger should create coupon codes.",
        "Copy the Admin API access token and the API secret key.",
      ],
      fields: [
        { key: "address", label: "Store address", placeholder: "acme.myshopify.com", hint: "The one ending in .myshopify.com." },
        { key: "accessToken", label: "Admin API access token", placeholder: "shpat_…", secret: true },
        { key: "apiSecret", label: "API secret key", placeholder: "Paste the API secret key", secret: true },
      ],
      note: "Shopify shares the last 60 days of orders. Older ones need the read_all_orders scope. Shopify only shares customers' names and emails when the store is on the Grow plan or higher.",
    },
  ],
  woocommerce: [
    {
      method: "keys",
      label: "REST API key",
      steps: [
        "In WordPress open WooCommerce → Settings → Advanced → REST API and choose Add key.",
        "Pick an administrator as the user and Read/Write as the permission, then generate the key.",
        "Copy both values. WooCommerce shows the secret once.",
      ],
      fields: [
        { key: "address", label: "Store address", placeholder: "shop.example.com", hint: "Must work over https. Add the folder if WordPress lives in one." },
        { key: "consumerKey", label: "Consumer key", placeholder: "ck_…", mono: true },
        { key: "consumerSecret", label: "Consumer secret", placeholder: "cs_…", secret: true },
      ],
      note: "WooCommerce has no webhook for open carts, so abandoned carts need cart.updated events from your theme or backend.",
    },
  ],
};

export const PLATFORM_KEYS = Object.keys(PLATFORMS);

export function platformInfo(key) {
  return PLATFORMS[key] || PLATFORMS.custom;
}

// The example body shown next to the custom setup instructions.
export const CUSTOM_EVENT_EXAMPLE = {
  type: "order.placed",
  data: {
    id: "1042",
    number: "#1042",
    customer: { email: "shopper@example.com", first_name: "Ana", last_name: "Lima", accepts_marketing: true },
    items: [{ product_id: "sku-881", title: "Ceramic dripper", quantity: 1, price: 32 }],
    subtotal: 32,
    discount: 0,
    total: 32,
    currency: "USD",
    coupon_code: null,
    cart_id: "cart_7f3a",
    placed_at: "2026-10-27T10:15:00Z",
  },
};
