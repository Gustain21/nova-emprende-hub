import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

// Ejercita el endpoint real con Paddle y la base de datos simulados: sin red ni transacciones.
for (const [k, v] of Object.entries({ PADDLE_ENVIRONMENT: "live", PADDLE_API_KEY_LIVE: "mock", SUPABASE_URL: "http://mock.test",
  SUPABASE_SERVICE_ROLE_KEY: "mock", SUPABASE_ANON_KEY: "mock" })) Deno.env.set(k, v);

let handler!: (r: Request) => Promise<Response>;
let paddle: any, consent: any, promo: any, promoFails = false;
const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const session = (email: string) => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "cuenta-sesion", email, exp: 9999999999 })}.c2ln`;

const realServe = Deno.serve, realFetch = globalThis.fetch;
(Deno as any).serve = (h: any) => { handler = h; };
globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = String(typeof input === "string" ? input : input.url ?? input);
  let out: unknown = {};
  if (url.includes("paddle.com")) { paddle = JSON.parse(init.body); out = { data: { id: "txn_mock", checkout: { url: "http://x" } } }; }
  else if (url.includes("/auth/v1/user")) out = { id: "cuenta-sesion" };
  else if (url.includes("/products")) out = { id: "p1", slug: "pack-impulso", active: true, paddle_price_id_eur: "pri_e", paddle_price_id_usd: "pri_u" };
  else if (url.includes("/legal_consents")) consent = JSON.parse(init.body);
  else if (url.includes("/purchase_promo_consents")) {
    if (promoFails) throw new Error("caída");
    promo = JSON.parse(init.body);
  }
  else throw new Error(`petición inesperada: ${url}`);
  return new Response(JSON.stringify(out), { status: 200, headers: { "Content-Type": "application/json" } });
}) as any;
await import("./index.ts");
(Deno as any).serve = realServe;

const buy = async (email: string, sessionEmail?: string, promo_invitation?: unknown) => {
  paddle = consent = promo = undefined;
  const r = await handler(new Request("http://fn.test", { method: "POST",
    headers: sessionEmail ? { Authorization: `Bearer ${session(sessionEmail)}` } : {},
    body: JSON.stringify({ slug: "pack-impulso", email, country: "ES", user_id: "inyectado", promo_invitation, consent: { accept_terms: true, accept_immediate_access: true } }) }));
  return { status: r.status, body: await r.text() };
};

Deno.test({ name: "el comprador es el email del formulario; la sesión nunca viaja a Paddle", sanitizeResources: false, sanitizeOps: false, fn: async () => {
  const other = await buy(" Nueva@X.test ", "otra@x.test");
  assertEquals(other.status, 200);
  assertEquals(paddle.customer.email, "nueva@x.test");
  assertEquals(paddle.custom_data.buyer_email, "nueva@x.test");
  assertEquals("user_id" in paddle.custom_data, false);
  assertEquals(consent.user_id, null);

  const same = await buy("nueva@x.test", "nueva@x.test");
  assertEquals(consent.user_id, "cuenta-sesion");
  const guest = await buy("nueva@x.test");
  assertEquals(consent.user_id, null);
  // Misma respuesta en los tres casos: no revela si existe una cuenta.
  assertEquals(other.body, same.body); assertEquals(same.body, guest.body);

  // Invitación: solo con true explícito; ligada a transacción y correo; no viaja a Paddle.
  for (const v of [undefined, false, "true", 1]) { await buy("nueva@x.test", undefined, v); assertEquals(promo, undefined); }
  const yes = await buy("Nueva@x.test", undefined, true);
  assertEquals([promo.transaction_id, promo.email], ["txn_mock", "nueva@x.test"]);
  assertEquals(JSON.stringify(paddle).includes("promo"), false);
  promoFails = true;
  const failed = await buy("nueva@x.test", undefined, true);
  assertEquals([failed.status, failed.body], [200, yes.body]); assertEquals(yes.body, guest.body);
  globalThis.fetch = realFetch;
} });
