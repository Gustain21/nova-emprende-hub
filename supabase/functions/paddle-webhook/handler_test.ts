import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { handlePaddleEvent, type Deps } from "./handler.ts";

const mk = (over: Partial<Record<string, any>> = {}) => {
  const calls: { fn: string; args: any }[] = [];
  const deps: Deps = {
    rpc: async (fn, args) => {
      calls.push({ fn, args });
      if (over[fn]) return over[fn](args);
      if (fn === "record_paddle_payment")
        return { data: [{ purchase_id: "pur-1", purchase_status: "paid", purchase_user_id: "user-1", purchase_product_id: "prod-1", granted: true }], error: null };
      return { data: null, error: null };
    },
    findProductIdBySlug: async () => "prod-1",
  };
  return { deps, calls };
};

const paid = (type = "transaction.paid") => ({
  event_type: type,
  data: { id: "txn_1", currency_code: "USD", details: { totals: { total: "5599" } },
    custom_data: { product_slug: "pack-impulso", buyer_email: "A@B.com" } },
});

Deno.test("pago: email normalizado, importe convertido, atribución saneada, sin grant separado", async () => {
  const { deps, calls } = mk();
  const ev = paid();
  (ev.data.custom_data as any).origen = "diagnostico-big-bang";
  (ev.data.custom_data as any).utm_source = "a@b.com"; // PII => descartado
  const res = await handlePaddleEvent(ev, deps);
  const rec = calls.find((c) => c.fn === "record_paddle_payment")!;
  assertEquals(rec.args.p_amount, 55.99);
  assertEquals(rec.args.p_email, "a@b.com");
  assertEquals(rec.args.p_user_id, null); // el titular lo decide la BD por email
  assertEquals(rec.args.p_attribution, { origen: "diagnostico-big-bang" });
  assertEquals(calls.some((c) => c.fn === "grant_purchase_entitlements"), false);
  assertEquals(res.granted, true);
});

Deno.test("sin producto => dead-letter persistido (no se pierde)", async () => {
  const { deps, calls } = mk();
  deps.findProductIdBySlug = async () => null;
  const res = await handlePaddleEvent(paid(), deps);
  assertEquals(calls.some((c) => c.fn === "record_paddle_deadletter"), true);
  assertEquals(res.deadletter, "missing_product");
});

Deno.test("sin producto y fallo al guardar dead-letter => lanza (500)", async () => {
  const { deps } = mk({ record_paddle_deadletter: () => ({ data: null, error: { message: "x" } }) });
  deps.findProductIdBySlug = async () => null;
  await assertRejects(() => handlePaddleEvent(paid(), deps));
});

Deno.test("duplicado paid+completed usa el mismo registro idempotente", async () => {
  const { deps, calls } = mk();
  await handlePaddleEvent(paid(), deps);
  await handlePaddleEvent(paid("transaction.completed"), deps);
  const recs = calls.filter((c) => c.fn === "record_paddle_payment");
  assertEquals(recs.length, 2);
  assertEquals(recs[0].args.p_transaction_id, recs[1].args.p_transaction_id);
});

Deno.test("fallo BD en registro => lanza (500)", async () => {
  const { deps } = mk({ record_paddle_payment: () => ({ data: null, error: { message: "db down" } }) });
  await assertRejects(() => handlePaddleEvent(paid(), deps));
});

Deno.test("invitado sin cuenta: se registra sin conceder (reclamación al iniciar sesión)", async () => {
  const { deps, calls } = mk({ record_paddle_payment: () => ({ data: [{ purchase_id: "p", purchase_status: "paid", purchase_user_id: null, granted: false }], error: null }) });
  const res = await handlePaddleEvent(paid(), deps);
  assertEquals(calls.map((c) => c.fn), ["record_paddle_payment"]);
  assertEquals(res.granted, false);
});

Deno.test("reembolso parcial y total pasan tipo e importe", async () => {
  const { deps, calls } = mk();
  for (const type of ["partial", "full"]) {
    await handlePaddleEvent({ event_type: "adjustment.updated", data: { id: `adj_${type}`, action: "refund",
      status: "approved", type, transaction_id: "txn_1", currency_code: "EUR", totals: { total: "500" } } }, deps);
  }
  const r = calls.filter((c) => c.fn === "apply_paddle_refund");
  assertEquals(r.map((c) => c.args.p_adjustment_type), ["partial", "full"]);
  assertEquals(r[0].args.p_amount, 5);
});

Deno.test("ajuste pendiente de aprobación se ignora", async () => {
  const { deps, calls } = mk();
  await handlePaddleEvent({ event_type: "adjustment.created", data: { id: "a", action: "refund", status: "pending_approval" } }, deps);
  assertEquals(calls.length, 0);
});

Deno.test("reembolso con fallo BD => lanza (500)", async () => {
  const { deps } = mk({ apply_paddle_refund: () => ({ data: null, error: { message: "no purchase" } }) });
  await assertRejects(() => handlePaddleEvent({ event_type: "adjustment.updated", data: { id: "a", action: "refund",
    status: "approved", type: "full", transaction_id: "txn_x", currency_code: "EUR", totals: { total: "100" } } }, deps));
});

Deno.test("ajuste con tipo desconocido => dead-letter, no se aplica", async () => {
  const { deps, calls } = mk();
  const res = await handlePaddleEvent({ event_id: "e1", event_type: "adjustment.updated", data: { id: "a", action: "refund",
    status: "approved", type: "weird", transaction_id: "txn_1", currency_code: "EUR", totals: { total: "100" } } }, deps);
  assertEquals(calls.some((c) => c.fn === "apply_paddle_refund"), false);
  assertEquals(res.deadletter, "invalid_adjustment");
});

const completedLive = () => ({
  event_id: "evt_1", event_type: "transaction.completed", occurred_at: "2027-01-05T23:30:00.000Z",
  data: { id: "txn_1", currency_code: "EUR",
    details: {
      totals: { total: "1999", tax: "347", fee: "147", earnings: "1505", currency_code: "EUR" },
      payout_totals: { total: "2066", tax: "359", fee: "152", earnings: "1555", currency_code: "USD" },
    },
    custom_data: { product_id: "prod-1", buyer_email: " Compradora@X.test ", user_id: "otra-cuenta" } },
});

Deno.test("sesión ajena: custom.user_id se ignora y manda el email del formulario", async () => {
  const { deps, calls } = mk();
  await handlePaddleEvent(completedLive(), deps);
  const args = calls.find((c) => c.fn === "record_paddle_payment")!.args;
  assertEquals(args.p_user_id, null);
  assertEquals(args.p_email, "compradora@x.test");
  assertEquals(JSON.stringify(calls).includes("otra-cuenta"), false);
});

Deno.test("aviso de venta: solo completed en live, tras registrar, con importes de Paddle y sin datos del comprador", async () => {
  const { deps, calls } = mk();
  await handlePaddleEvent(completedLive(), { ...deps, live: true });
  assertEquals(calls.map((c) => c.fn), ["record_paddle_payment", "enqueue_sale_notification"]);
  assertEquals(calls[1].args, {
    p_transaction_id: "txn_1", p_purchase_id: "pur-1", p_occurred_at: "2027-01-05T23:30:00.000Z",
    p_totals: {
      sale: { currency: "EUR", total: "1999", tax: "347", fee: "147", earnings: "1505" },
      payout: { currency: "USD", total: "2066", tax: "359", fee: "152", earnings: "1555" },
    },
  });
});

Deno.test("sin aviso de venta: paid, sandbox, cancelación y producto discordante", async () => {
  const none = async (ev: any, live: boolean, over = {}) => {
    const { deps, calls } = mk(over);
    await handlePaddleEvent(ev, { ...deps, live });
    assertEquals(calls.some((c) => c.fn === "enqueue_sale_notification"), false);
    return calls;
  };
  await none({ ...completedLive(), event_type: "transaction.paid" }, true);
  await none(completedLive(), false);
  const canceled = await none({ ...completedLive(), event_type: "transaction.canceled" }, true);
  assertEquals(canceled.map((c) => c.fn), ["mark_paddle_payment_failed"]);
  await none(completedLive(), true, { record_paddle_payment: () => ({ data: [{ purchase_id: "p", purchase_status: "blocked_product_mismatch", granted: false }], error: null }) });
});

Deno.test("si no se puede encolar el aviso => lanza (500) después de registrar la compra", async () => {
  const { deps, calls } = mk({ enqueue_sale_notification: () => ({ data: null, error: { message: "db" } }) });
  await assertRejects(() => handlePaddleEvent(completedLive(), { ...deps, live: true }));
  assertEquals(calls[0].fn, "record_paddle_payment");
});

Deno.test("sin email del comprador: pago registrado y enviado a reconciliación", async () => {
  const { deps, calls } = mk();
  const ev = completedLive(); (ev.data.custom_data as any).buyer_email = "";
  await handlePaddleEvent(ev, deps);
  assertEquals(calls[1].args.p_reason, "missing_buyer_email");
});
