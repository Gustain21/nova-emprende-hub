import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

// Ejercita el endpoint real (firma incluida) con Deno.serve y fetch simulados: sin red.
const SECRET = "test_webhook_secret";
Deno.env.set("PADDLE_ENVIRONMENT", "live");
Deno.env.set("PADDLE_WEBHOOK_SECRET_LIVE", SECRET);
Deno.env.set("SUPABASE_URL", "http://mock.test");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "mock");

const calls: string[] = [];
let handler!: (r: Request) => Promise<Response>;
const realServe = Deno.serve, realFetch = globalThis.fetch;
(Deno as any).serve = (h: any) => { handler = h; };
globalThis.fetch = (async (input: any) => {
  const fn = new URL(typeof input === "string" ? input : input.url ?? input).pathname.split("/").pop()!;
  calls.push(fn);
  const body = fn === "record_paddle_payment" ? [{ purchase_id: "p1", purchase_status: "paid", granted: true }] : fn === "enqueue_sale_notification" ? "queued" : null;
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}) as any;
await import("./index.ts");
(Deno as any).serve = realServe;

const sign = async (body: string, secret: string, ts = Math.floor(Date.now() / 1000)) => {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const s = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`${ts}:${body}`));
  return `ts=${ts};h1=${[...new Uint8Array(s)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
};
const post = (body: string, sig?: string) =>
  handler(new Request("http://fn.test", { method: "POST", body, headers: sig ? { "paddle-signature": sig } : {} }));
const body = JSON.stringify({ event_id: "e", event_type: "transaction.completed", occurred_at: "2027-01-05T10:00:00Z",
  data: { id: "txn_1", currency_code: "EUR", details: { totals: { total: "1999" } }, custom_data: { product_id: "p", buyer_email: "a@x.test" } } });

Deno.test({ name: "firma ausente, falsa o caducada => 401 y ninguna escritura ni aviso", sanitizeResources: false, sanitizeOps: false, fn: async () => {
  calls.length = 0;
  for (const sig of [undefined, await sign(body, "otra_clave"), await sign(body, SECRET, 1)]) {
    const r = await post(body, sig); await r.text(); assertEquals(r.status, 401);
  }
  assertEquals(calls, []);
} });

Deno.test({ name: "completed live firmado => 200, compra y después aviso", sanitizeResources: false, sanitizeOps: false, fn: async () => {
  calls.length = 0;
  const r = await post(body, await sign(body, SECRET)); await r.text();
  assertEquals(r.status, 200);
  assertEquals(calls, ["record_paddle_payment", "enqueue_sale_notification"]);
  globalThis.fetch = realFetch;
} });
