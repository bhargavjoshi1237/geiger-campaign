// The tables a sync or export can send, with each column's kind (pure, client- and server-safe).
// Kinds: text, int, number, time, json (an object or a list of objects), list (a list of texts).

export const SOURCE_TABLES = {
  contacts: {
    table: "contacts",
    columns: {
      id: "text", email: "text", phone: "text", first_name: "text", last_name: "text", status: "text", source: "text", tags: "list", attributes: "json",
      lead_score: "int", timezone: "text", locale: "text", company_id: "text", last_activity_at: "time", unsubscribed_at: "time",
      created_at: "time", updated_at: "time", deleted_at: "time",
    },
  },
  events: {
    table: "tracked_events",
    columns: {
      id: "text", name: "text", contact_id: "text", anonymous_id: "text", source: "text", campaign_id: "text", delivery_id: "text", revenue: "number", currency: "text",
      url: "text", referrer: "text", utm: "json", properties: "json", occurred_at: "time", created_at: "time", updated_at: "time", deleted_at: "time",
    },
  },
  deliveries: {
    table: "deliveries",
    columns: {
      id: "text", channel: "text", status: "text", contact_id: "text", to_address: "text", source_type: "text", source_id: "text", campaign_id: "text", variant: "text",
      subject: "text", provider: "text", error: "text", cost: "number", currency: "text", open_count: "int", click_count: "int",
      sent_at: "time", delivered_at: "time", opened_at: "time", clicked_at: "time", bounced_at: "time", unsubscribed_at: "time",
      created_at: "time", updated_at: "time", deleted_at: "time",
    },
  },
  orders: {
    table: "orders",
    columns: {
      id: "text", store_id: "text", contact_id: "text", cart_id: "text", external_id: "text", number: "text", customer_email: "text", customer_name: "text",
      subtotal: "number", discount: "number", shipping: "number", tax: "number", total: "number", refunded_amount: "number", currency: "text", items: "json",
      status: "text", coupon_code: "text", placed_at: "time", attributed_campaign_id: "text", attribution: "json",
      created_at: "time", updated_at: "time", deleted_at: "time",
    },
  },
};

export const sourceColumns = (source) => Object.keys(SOURCE_TABLES[source]?.columns || {});

// One row as a warehouse takes it: only known columns, and none that are empty (a missing key reads as NULL).
export function compactRow(source, row) {
  const out = {};
  for (const [key, kind] of Object.entries(SOURCE_TABLES[source].columns)) {
    const value = row[key];
    if (value === null || value === undefined) continue;
    out[key] = kind === "list" ? (Array.isArray(value) ? value : [value]).filter((v) => v !== null && v !== undefined).map(String) : value;
  }
  return out;
}
