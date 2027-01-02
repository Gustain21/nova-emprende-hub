import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { backoffSeconds, classify, processBatch, type Deps, type OutboxRow, type Payload } from "./worker.ts";
import { esc, renderContact, renderPurchaseAccess, renderSale } from "./render.ts";

function mkDeps(rows: OutboxRow[], over: Partial<Deps> = {}) {
  const finished: any[] = []; const sent: any[] = []; const saved: Record<string, Payload> = {};
  const deps: Deps = {
    claim: async () => rows,
    savePayload: async (id, _t, p) => (saved[id] ??= p),
    finish: async (id, t, o, e, p, r) => { finished.push({ id, t, o, e, p, r }); return o; },
    getContact: async () => ({ name: "Ana", email: "ana@x.test", subject: "Hola", message: "<script>x</script>", created_at: "t" }),
    getPurchase: async () => ({ status: "paid", email: "buyer@x.test", product_name: "Ebook" }),
    hasPromoConsent: async () => false,
    getSale: async () => ({ product_name: "Pack Impulso", purchased_at: "2027-01-05T23:30:00Z", access: "active" }),
    send: async (m, k) => { sent.push({ m, k }); return { ok: true, status: 200, id: "re_1" }; },
    log: () => {},
    ...over,
  };
  return { deps, finished, sent, saved };
}
const contactRow = (): OutboxRow => ({ id: "1", kind: "contact_notification", idempotency_key: "contact-notify-a", recipient: "hola@editorialnovaemprende.com", template_data: { contact_message_id: "a" }, attempts: 1, claim_token: "tok1", payload: null });
const purchaseRow = (): OutboxRow => ({ id: "2", kind: "purchase_access", idempotency_key: "purchase-access-b", recipient: "buyer@x.test", template_data: { purchase_id: "b" }, attempts: 1, claim_token: "tok2", payload: null });

Deno.test("contacto: clave estable, remitente, reply-to, token de reserva en el cierre", async () => {
  const { deps, sent, finished } = mkDeps([contactRow()]);
  const s = await processBatch(deps);
  assertEquals(sent[0].k, "contact-notify-a");
  assertEquals(sent[0].m.from, "NOVA EMPRENDE <noreply@notify.editorialnovaemprende.com>");
  assertEquals(sent[0].m.reply_to, "hola@editorialnovaemprende.com");
  assert(!sent[0].m.html.includes("<script>"));
  assertEquals(finished[0].t, "tok1"); assertEquals(s.sent, 1);
});

Deno.test("reintento reutiliza el snapshot aunque cambien los datos", async () => {
  let name = "Ebook";
  const { deps, sent, saved } = mkDeps([], { getPurchase: async () => ({ status: "paid", email: "buyer@x.test", product_name: name }) });
  deps.claim = async () => [purchaseRow()];
  deps.send = async (m, k) => { sent.push({ m, k }); return { ok: false, status: 503 }; };
  await processBatch(deps);
  name = "Producto renombrado";
  deps.claim = async () => [{ ...purchaseRow(), attempts: 2, claim_token: "tok3", payload: saved["2"] }];
  await processBatch(deps);
  assertEquals(sent.length, 2);
  assertEquals(sent[0].m, sent[1].m); assertEquals(sent[0].k, sent[1].k);
  assert(!sent[1].m.html.includes("renombrado"));
});

Deno.test("snapshot existente pero compra reembolsada: no se envía", async () => {
  const snap = { from: "f", to: "buyer@x.test", reply_to: "r", subject: "s", html: "h", text: "t" };
  const { deps, sent, finished } = mkDeps([{ ...purchaseRow(), payload: snap }], { getPurchase: async () => ({ status: "refunded", email: "buyer@x.test", product_name: "E" }) });
  await processBatch(deps);
  assertEquals(sent.length, 0); assertEquals(finished[0].o, "skipped");
});

Deno.test("compra pagada: enlace al área de clientes, sin descargas", async () => {
  const { deps, sent } = mkDeps([purchaseRow()]);
  await processBatch(deps);
  assertStringIncludes(sent[0].m.html, "https://editorialnovaemprende.com/login");
  assertEquals([...sent[0].m.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]), ["https://editorialnovaemprende.com/login"]);
  assert(!/download|storage|token=/i.test(sent[0].m.html));
});

Deno.test("email de compra distinto o contacto a otro destinatario: no se envía", async () => {
  const a = mkDeps([purchaseRow()], { getPurchase: async () => ({ status: "paid", email: "otro@x.test", product_name: "E" }) });
  await processBatch(a.deps); assertEquals(a.sent.length, 0);
  const b = mkDeps([{ ...contactRow(), recipient: "evil@x.test" }]);
  await processBatch(b.deps); assertEquals(b.sent.length, 0);
});

Deno.test("trabajador viejo: lease perdido antes de enviar => no envía ni cierra", async () => {
  const { deps, sent, finished } = mkDeps([contactRow()], { savePayload: async () => null });
  const s = await processBatch(deps);
  assertEquals(sent.length, 0); assertEquals(finished.length, 0); assertEquals(s.not_leased, 1);
});

Deno.test("trabajador viejo: cierre rechazado (not_leased) no cuenta como enviado", async () => {
  const { deps } = mkDeps([contactRow()], { finish: async () => "not_leased" });
  const s = await processBatch(deps);
  assertEquals(s.sent, 0); assertEquals(s.not_leased, 1);
});

Deno.test("Resend aceptó pero finish falla: no cuenta como enviado, sigue el lote", async () => {
  let n = 0;
  const { deps, sent } = mkDeps([contactRow(), purchaseRow()], {
    finish: async (_i, _t, o) => { if (n++ === 0) throw new Error("db caída"); return o; },
  });
  const s = await processBatch(deps);
  assertEquals(sent.length, 2); assertEquals(s.finish_error, 1); assertEquals(s.sent, 1);
});

Deno.test("clasificación: 409 concurrente => retry; 409 cuerpo distinto => failed", () => {
  assertEquals(classify({ ok: false, status: 409, error: '{"name":"concurrent_idempotent_requests"}' }), "retry");
  assertEquals(classify({ ok: false, status: 409, error: '{"name":"invalid_idempotent_request"}' }), "failed");
  assertEquals(classify({ ok: false, status: 429 }), "retry");
  assertEquals(classify({ ok: false, status: 503 }), "retry");
  assertEquals(classify({ ok: false, status: 0 }), "retry");
  assertEquals(classify({ ok: false, status: 422 }), "failed");
  assertEquals(backoffSeconds(1), 60); assertEquals(backoffSeconds(4), 480);
});

Deno.test("excepción en lectura => retry sin romper el lote", async () => {
  const { deps, finished } = mkDeps([contactRow(), purchaseRow()], { getContact: async () => { throw new Error("db"); } });
  await processBatch(deps);
  assertEquals(finished[0].o, "retry"); assertEquals(finished[1].o, "sent");
});

Deno.test("escape HTML y asunto sin saltos", () => {
  assertEquals(esc(`<a href="x">'&`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
  const c = renderContact({ name: "<b>", email: "e", subject: "a\r\nBcc: x", message: "m" });
  assert(!c.subject.includes("\n")); assert(!c.html.includes("<b>"));
  assert(!renderPurchaseAccess({ productName: "<img src=x>" }).html.includes("<img"));
});

const totals = {
  sale: { currency: "EUR", total: "1999", tax: "347", fee: "147", earnings: "1505" },
  payout: { currency: "USD", total: "2066", tax: "359", fee: "152", earnings: "1555" },
};
const saleRow = (): OutboxRow => ({ id: "3", kind: "sale_notification", idempotency_key: "sale-notify-txn_1", recipient: "hola@editorialnovaemprende.com", template_data: { purchase_id: "b", transaction_id: "txn_1", occurred_at: "2027-01-05T23:30:00Z", totals }, attempts: 1, claim_token: "tok3", payload: null });

Deno.test("aviso de venta: fecha de Madrid, monedas de Paddle, acceso y sin datos personales ni enlaces", async () => {
  const { deps, sent } = mkDeps([saleRow()]);
  await processBatch(deps);
  assertEquals(sent[0].k, "sale-notify-txn_1");
  assertEquals(sent[0].m.to, "hola@editorialnovaemprende.com");
  const t = sent[0].m.text;
  for (const x of ["Producto: Pack Impulso", "6 de enero de 2027", "0:30", "Referencia: txn_1", "Importe: 19,99 EUR", "Impuestos: 3,47 EUR",
    "Comisión de Paddle: 1,47 EUR", "Neto: 15,05 EUR", "Neto (liquidación): 15,55 USD", "Acceso del comprador: Activo"]) assertStringIncludes(t, x);
  assert(!/href|https?:|buyer@x\.test/i.test(sent[0].m.html + t));
});

Deno.test("aviso de venta: importes ausentes => No disponible; acceso pendiente se dice", () => {
  const t = renderSale({ productName: "E", reference: "r", date: "2027-01-05T10:00:00Z", access: "pending_claim", sale: { ...totals.sale, fee: null, earnings: null }, payout: null }).text;
  assertStringIncludes(t, "Comisión de Paddle: No disponible"); assertStringIncludes(t, "Neto: No disponible");
  assertStringIncludes(t, "Acceso del comprador: Pendiente"); assert(!t.includes("liquidación"));
});

Deno.test("fallo del aviso de venta no afecta al comprador, que va primero; el reintento repite cuerpo y clave", async () => {
  const { deps, sent, finished, saved } = mkDeps([saleRow(), purchaseRow()]);
  deps.send = async (m, k) => { sent.push({ m, k }); return k.startsWith("sale-") ? { ok: false, status: 503 } : { ok: true, status: 200 }; };
  await processBatch(deps);
  assertEquals(sent.map((s) => s.k), ["purchase-access-b", "sale-notify-txn_1"]);
  assertEquals(finished.map((f) => f.o), ["sent", "retry"]);
  deps.claim = async () => [{ ...saleRow(), attempts: 2, claim_token: "tok4", payload: saved["3"] }];
  deps.getSale = async () => { throw new Error("no debe releer"); };
  await processBatch(deps);
  assertEquals(sent[2], sent[1]);
});

Deno.test("aviso de venta nunca sale a otro destinatario", async () => {
  const { deps, sent } = mkDeps([{ ...saleRow(), recipient: "otro@x.test" }]);
  await processBatch(deps); assertEquals(sent.length, 0);
});

const pack = { status: "paid", email: "buyer@x.test", product_name: "Pack Impulso", slug: "pack-impulso", kind: "bundle", reference: "txn_9",
  items: [{ name: "El Big Bang de los Negocios", kind: "ebook" }, { name: "La Guía de Prompts", kind: "app" }, { name: "Plan Financiero", kind: "excel" }] };
const INVITE = "Descubre otros libros y herramientas para tu proyecto";

Deno.test("correo de compra: asunto, botón, cuenta nueva/existente, soporte con referencia", () => {
  const r = renderPurchaseAccess({ productName: "Dashboard Financiero", slug: "dashboard-financiero", kind: "app", reference: "txn_9" });
  assertEquals(r.subject, "Gracias por tu compra en Nova Emprende · Cómo acceder a Dashboard Financiero");
  assertStringIncludes(r.html, ">Acceder a mi compra</a>");
  for (const body of [r.html, r.text]) for (const x of ["https://editorialnovaemprende.com/login", "«Crear cuenta»", "este mismo correo", "spam", "«Mis productos»",
    "«Abrir herramienta»", "hola@editorialnovaemprende.com", "txn_9", "no vuelvas a pagar"]) assertStringIncludes(body, x);
  assert(!/Descargar|Descargas/.test(r.text)); // una app no ofrece descargas
});

Deno.test("instrucciones según lo comprado: PDF, Excel y cada producto del pack", () => {
  assertStringIncludes(renderPurchaseAccess({ productName: "E", kind: "ebook" }).text, "guardar el PDF");
  assertStringIncludes(renderPurchaseAccess({ productName: "X", kind: "excel" }).text, "archivo de Excel");
  const t = renderPurchaseAccess({ productName: "Pack", kind: "bundle", items: pack.items }).text;
  assertStringIncludes(t, "El pack no aparece con su nombre");
  assertStringIncludes(t, "- El Big Bang de los Negocios: pulsa «Descargar» para guardar el PDF");
  assertStringIncludes(t, "- La Guía de Prompts: pulsa «Abrir herramienta»");
});

Deno.test("invitación: solo con permiso de esa transacción y ese correo", async () => {
  const asked: string[][] = [];
  const yes = mkDeps([purchaseRow()], { getPurchase: async () => pack, hasPromoConsent: async (t, e) => { asked.push([t, e]); return true; } });
  await processBatch(yes.deps);
  assertEquals(asked, [["txn_9", "buyer@x.test"]]);
  for (const b of [yes.sent[0].m.html, yes.sent[0].m.text]) { assertStringIncludes(b, INVITE); assertStringIncludes(b, "https://editorialnovaemprende.com/#ecosistema"); assertStringIncludes(b, "No quiero invitaciones".replace(/ /g, b.startsWith("<") ? "%20" : " ")); }
  const no = mkDeps([purchaseRow()], { getPurchase: async () => pack });
  await processBatch(no.deps);
  assert(!(no.sent[0].m.html + no.sent[0].m.text).includes(INVITE)); assert(!/invitaci/i.test(no.sent[0].m.text));
});

Deno.test("permiso ilegible: el acceso se envía igualmente, sin invitación", async () => {
  const { deps, sent, finished } = mkDeps([purchaseRow()], { getPurchase: async () => pack, hasPromoConsent: async () => { throw new Error("db"); } });
  await processBatch(deps);
  assertEquals(finished[0].o, "sent"); assert(!sent[0].m.html.includes(INVITE));
});

Deno.test("reintento con permiso: mismo cuerpo y clave, sin volver a consultar el permiso", async () => {
  let asked = 0;
  const { deps, sent, saved } = mkDeps([purchaseRow()], { getPurchase: async () => pack, hasPromoConsent: async () => { asked++; return true; } });
  deps.send = async (m, k) => { sent.push({ m, k }); return { ok: false, status: 503 }; };
  await processBatch(deps);
  deps.claim = async () => [{ ...purchaseRow(), attempts: 2, claim_token: "tok9", payload: saved["2"] }];
  await processBatch(deps);
  assertEquals(sent[0], sent[1]); assertEquals(asked, 1);
});
