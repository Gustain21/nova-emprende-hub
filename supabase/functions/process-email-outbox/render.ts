// Plantillas HTML de app emails. Todo dato dinámico pasa por esc(). Sin enlaces de descarga:
// el acceso al comprador siempre va al área de clientes autenticada.
export const FROM = "NOVA EMPRENDE <noreply@notify.editorialnovaemprende.com>";
export const REPLY_TO = "hola@editorialnovaemprende.com";
export const CONTACT_INBOX = "hola@editorialnovaemprende.com";
export const CUSTOMER_AREA_URL = "https://editorialnovaemprende.com/login";

export function esc(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const shell = (title: string, inner: string) => `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(title)}</title></head>
<body style="margin:0;background:#ffffff;font-family:Montserrat,Arial,sans-serif;color:#1a1a1a">
<div style="max-width:560px;margin:0 auto;padding:32px 24px">
<p style="font-family:'Playfair Display',Georgia,serif;font-size:20px;color:#E8733C;margin:0 0 24px">NOVA EMPRENDE</p>
${inner}
<p style="font-size:12px;color:#777;margin-top:32px">Editorial Nova Emprende · ${esc(REPLY_TO)}</p>
</div></body></html>`;

export interface ContactData { name: string; email: string; subject: string; message: string; createdAt?: string }

export function renderContact(d: ContactData) {
  const subject = `Nuevo mensaje de contacto: ${d.subject}`.slice(0, 180).replace(/[\r\n]+/g, " ");
  const html = shell(subject, `
<h1 style="font-size:18px;margin:0 0 16px">Nuevo mensaje desde el formulario de contacto</h1>
<p style="margin:4px 0"><strong>Nombre:</strong> ${esc(d.name)}</p>
<p style="margin:4px 0"><strong>Email:</strong> ${esc(d.email)}</p>
<p style="margin:4px 0"><strong>Asunto:</strong> ${esc(d.subject)}</p>
${d.createdAt ? `<p style="margin:4px 0"><strong>Recibido:</strong> ${esc(d.createdAt)}</p>` : ""}
<div style="margin-top:16px;padding:16px;background:#f6f2ee;border-radius:8px;white-space:pre-wrap">${esc(d.message)}</div>`);
  const text = `Nuevo mensaje de contacto\nNombre: ${d.name}\nEmail: ${d.email}\nAsunto: ${d.subject}\n\n${d.message}`;
  return { subject, html, text };
}

export function renderPurchaseAccess(d: { productName: string }) {
  const product = d.productName || "tu compra";
  const subject = `Tu acceso a ${product} está listo`.slice(0, 180).replace(/[\r\n]+/g, " ");
  const html = shell(subject, `
<h1 style="font-size:20px;margin:0 0 16px">¡Gracias por tu compra!</h1>
<p style="line-height:1.6">Hemos recibido tu compra de <strong>${esc(product)}</strong>. El acceso está asociado al correo que indicaste al comprar, al que hemos enviado este mensaje.</p>
<ol style="padding-left:24px;line-height:1.6">
<li>Entra en Acceso clientes con ese mismo correo. Si aún no tienes cuenta, pulsa «Crear cuenta», regístrate con el correo usado al comprar y verifica tu cuenta desde el mensaje de confirmación antes de entrar.</li>
<li>En tu área de clientes, abre «Mis productos» y selecciona el producto comprado.</li>
<li>Para obtener el PDF del ebook u otros archivos incluidos, abre «Descargas» y pulsa «Descargar». Las herramientas web se abren desde el producto.</li>
</ol>
<p style="margin:28px 0"><a href="${CUSTOMER_AREA_URL}" style="background:#E8733C;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:999px;display:inline-block">Ir a Acceso clientes</a></p>
<p style="font-size:13px;color:#555">Si no llega el mensaje de confirmación, revisa spam y promociones. Si tu producto no aparece o necesitas ayuda, responde a este correo o escribe a ${esc(REPLY_TO)} indicando la referencia de compra. No vuelvas a pagar.</p>`);
  const text = `¡Gracias por tu compra!\nHemos recibido tu compra de ${product}. El acceso está asociado al correo usado al comprar, al que hemos enviado este mensaje.\n1. Entra en Acceso clientes: ${CUSTOMER_AREA_URL} con ese mismo correo. Si aún no tienes cuenta, pulsa «Crear cuenta», regístrate con el correo usado al comprar y verifica tu cuenta desde el mensaje de confirmación antes de entrar.\n2. Abre «Mis productos» y selecciona el producto comprado.\n3. Para obtener el PDF del ebook u otros archivos incluidos, abre «Descargas» y pulsa «Descargar». Las herramientas web se abren desde el producto.\nSi no llega el mensaje de confirmación, revisa spam y promociones. Si tu producto no aparece o necesitas ayuda, responde a este correo o escribe a ${REPLY_TO} indicando la referencia de compra. No vuelvas a pagar.`;
  return { subject, html, text };
}

export interface SaleTotals { currency: string | null; total: string | null; tax: string | null; fee: string | null; earnings: string | null }
export interface SaleData {
  productName: string; reference: string; date: string; access: string;
  sale?: SaleTotals | null; payout?: SaleTotals | null;
}

const ACCESS_LABEL: Record<string, string> = {
  active: "Activo",
  pending_claim: "Pendiente: se activará cuando el comprador entre con su correo verificado",
  incomplete: "Incompleto: requiere revisión",
  refunded: "Retirado: compra reembolsada",
};

/** Importes de Paddle en unidad mínima (EUR/USD, 2 decimales). Lo que falta no se inventa. */
const money = (minor: string | null | undefined, currency: string | null | undefined) =>
  minor == null || !currency ? "No disponible" : `${(Number(minor) / 100).toFixed(2).replace(".", ",")} ${currency}`;

/** Aviso interno de venta. Sin datos del comprador ni enlaces. */
export function renderSale(d: SaleData) {
  const product = d.productName || "Producto";
  const date = new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", dateStyle: "long", timeStyle: "short" })
    .format(new Date(d.date));
  const block = (t?: SaleTotals | null): [string, string][] => [
    ["Importe", money(t?.total, t?.currency)], ["Impuestos", money(t?.tax, t?.currency)],
    ["Comisión de Paddle", money(t?.fee, t?.currency)], ["Neto", money(t?.earnings, t?.currency)],
  ];
  const rows: [string, string][] = [
    ["Producto", product], ["Fecha (Madrid)", date], ["Referencia", d.reference], ...block(d.sale),
    ...(d.payout && d.payout.currency !== d.sale?.currency
      ? block(d.payout).map(([k, v]): [string, string] => [`${k} (liquidación)`, v]) : []),
    ["Acceso del comprador", ACCESS_LABEL[d.access] ?? "No disponible"],
  ];
  const subject = `Venta confirmada: ${product}`.slice(0, 180).replace(/[\r\n]+/g, " ");
  const html = shell(subject, `
<h1 style="font-size:20px;margin:0 0 16px">Venta confirmada</h1>
${rows.map(([k, v]) => `<p style="margin:6px 0"><strong>${esc(k)}:</strong> ${esc(v)}</p>`).join("\n")}`);
  return { subject, html, text: `Venta confirmada\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}` };
}
