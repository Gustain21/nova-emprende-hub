// Cliente Paddle.js compartido: carga script, obtiene client token vía edge
// function, inicializa entorno (sandbox/live) y expone helpers de checkout.

import { supabase } from "@/integrations/supabase/client";
import { trackPurchase } from "@/lib/analytics/track";
import { parsePaddleCheckoutCompleted } from "@/lib/analytics/paddleCheckoutAmount";

const PADDLE_JS_SRC = "https://cdn.paddle.com/paddle/v2/paddle.js";

let paddleClientConfig: { token: string; environment: string } | null = null;
let paddleClientConfigPromise: Promise<{ token: string; environment: string }> | null = null;

export async function fetchPaddleClientConfig() {
  if (paddleClientConfig) return paddleClientConfig;
  if (paddleClientConfigPromise) return paddleClientConfigPromise;
  paddleClientConfigPromise = (async () => {
    const { data, error } = await supabase.functions.invoke("get-paddle-client-token", { body: {} });
    if (error) throw error;
    if (!data?.token) throw new Error(data?.detail || "No se pudo obtener el token de Paddle.");
    paddleClientConfig = { token: data.token, environment: data.environment || "sandbox" };
    return paddleClientConfig;
  })();
  return paddleClientConfigPromise;
}

let paddleLoaderPromise: Promise<any> | null = null;
export function loadPaddle(): Promise<any> {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  const w = window as any;
  if (w.Paddle) return Promise.resolve(w.Paddle);
  if (paddleLoaderPromise) return paddleLoaderPromise;
  paddleLoaderPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${PADDLE_JS_SRC}"]`) as HTMLScriptElement | null;
    const onReady = () =>
      w.Paddle ? resolve(w.Paddle) : reject(new Error("Paddle.js cargado pero objeto Paddle no disponible"));
    if (existing) {
      existing.addEventListener("load", onReady);
      existing.addEventListener("error", () => reject(new Error("No se pudo cargar Paddle.js")));
      if (w.Paddle) resolve(w.Paddle);
      return;
    }
    const s = document.createElement("script");
    s.src = PADDLE_JS_SRC;
    s.async = true;
    s.onload = onReady;
    s.onerror = () => reject(new Error("No se pudo cargar Paddle.js"));
    document.head.appendChild(s);
  });
  return paddleLoaderPromise;
}

/**
 * Callback oficial de Paddle Checkout.
 * Solo se usa para analítica: la fuente real de venta y acceso sigue siendo el
 * webhook + base de datos. En este evento del SDK los importes ya vienen en
 * unidad mayor (ver paddleCheckoutAmount.ts); si no son determinables se omiten.
 */
function handlePaddleEvent(event: any) {
  if (!event || event.name !== "checkout.completed") return;
  const purchase = parsePaddleCheckoutCompleted(event.data);
  if (!purchase) return;
  trackPurchase(purchase);
}


let paddleInitialized = false;
export async function initPaddle(): Promise<any> {
  const Paddle = await loadPaddle();
  if (paddleInitialized) return Paddle;
  const { token, environment } = await fetchPaddleClientConfig();
  if (!token) throw new Error("Falta el client-side token de Paddle.");
  // Sólo en sandbox. En Live NO se llama a Environment.set: Paddle.js usa producción por defecto.
  if (environment === "sandbox" && typeof Paddle.Environment?.set === "function") {
    Paddle.Environment.set("sandbox");
  }
  console.log("[paddle] init", { environment });
  Paddle.Initialize({ token, eventCallback: handlePaddleEvent });
  paddleInitialized = true;
  return Paddle;
}

export async function openPaddleCheckout(
  transactionId: string,
  options?: { customerEmail?: string; productSlug?: string }
) {
  // Construir desde cero: nunca arrastrar _ptxn, email, atribución o fragmentos.
  const successUrl = options?.productSlug
    ? new URL(`/pagar/${encodeURIComponent(options.productSlug)}?payment=success`, window.location.origin).href
    : undefined;
  const Paddle = await initPaddle();
  // Prefill del email del comprador en el checkout (documentado por Paddle:
  // customer.email convive con transactionId en Paddle.Checkout.open()).
  Paddle.Checkout.open({
    transactionId,
    ...(options?.customerEmail ? { customer: { email: options.customerEmail } } : {}),
    settings: {
      displayMode: "overlay", theme: "dark", locale: "es",
      ...(successUrl ? { successUrl } : {}),
    },
  });
}
