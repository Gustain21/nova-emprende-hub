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

export interface PurchasedItem { name: string; kind: string }
export interface PurchaseAccessData {
  productName: string; slug?: string | null; kind?: string | null; items?: PurchasedItem[];
  /** Referencia de Paddle (txn_…), para que soporte localice la compra. */
  reference?: string | null;
  /** Solo true con permiso expreso guardado para esta misma transacción y correo. */
  promo?: boolean;
}

export const CATALOG_URL = "https://editorialnovaemprende.com/#ecosistema";
const OPT_OUT_URL = `mailto:${REPLY_TO}?subject=${encodeURIComponent("No quiero invitaciones")}`;

const THANKS: Record<string, string> = {
  "el-big-bang-de-los-negocios": "Ojalá te ayude a ordenar tu idea y a convertir tus primeras decisiones en un plan de empresa.",
  "bitacora-del-capitan": "Ojalá te acompañe, paso a paso, a llevar el método del libro a tu propio proyecto.",
  "guia-de-prompts": "Ojalá te ayude a usar la inteligencia artificial como apoyo para crear, planificar y mejorar tu proyecto.",
  "dashboard-financiero": "Ojalá te ayude a ver con claridad las ventas, los gastos y los márgenes de tu proyecto.",
  "planner-ejecucion-90-dias": "Ojalá te ayude a convertir tus objetivos en acciones concretas durante los próximos 90 días.",
  "plan-financiero-infoproducto": "Ojalá te ayude a poner en orden los números de tu infoproducto.",
  "plan-financiero-ecommerce": "Ojalá te ayude a poner en orden los costes, los márgenes y la inversión de tu tienda.",
  "pack-base": "Ojalá sea un buen punto de partida para comprender el método y empezar a aplicarlo.",
  "pack-impulso": "Ojalá te ayude a avanzar con más claridad: método, acción, inteligencia artificial y control financiero.",
  "pack-dominio": "Ojalá te acompañe en todo el camino: método, ejecución, planificación, inteligencia artificial y control financiero.",
};

// Botones y secciones tal y como aparecen en el área de clientes (ProductoPrivado.tsx).
const HOW: Record<string, string> = {
  ebook: "pulsa «Descargar» para guardar el PDF",
  excel: "pulsa «Descargar» para guardar el archivo de Excel",
  app: "pulsa «Abrir herramienta»; se usa en el navegador, sin instalar nada",
};
const HOW_ANY = "pulsa «Descargar» si es un archivo o «Abrir herramienta» si es una herramienta web";

export function renderPurchaseAccess(d: PurchaseAccessData) {
  const product = d.productName || "tu compra";
  const subject = `Gracias por tu compra en Nova Emprende · Cómo acceder a ${product}`.slice(0, 180).replace(/[\r\n]+/g, " ");
  const thanks = `Gracias por confiar en Nova Emprende y elegir ${product}. ${THANKS[d.slug ?? ""] ?? "Ojalá te ayude a dar el siguiente paso en tu proyecto."}`;
  const items = d.items ?? [];
  const isPack = d.kind === "bundle";
  const hasFiles = isPack ? !items.length || items.some((i) => i.kind !== "app") : d.kind !== "app";

  const account = [
    ["Si ya tienes cuenta", "Pulsa «Acceder a mi compra» y entra con este mismo correo. Si no recuerdas la contraseña, usa «¿Olvidaste tu contraseña?»."],
    ["Si es tu primera vez", "En esa misma página pulsa «Crear cuenta» y regístrate con este mismo correo. Te llegará otro mensaje, «Confirma tu correo — Nova Emprende»: pulsa «Confirmar correo» y después entra. Si no lo ves, revisa spam y promociones."],
  ];
  const where = isPack
    ? "Abre «Mis productos» en el menú del área de clientes. El pack no aparece con su nombre: verás cada producto incluido por separado. Abre el que quieras y " + (items.length ? "sigue esta guía:" : HOW_ANY + ".")
    : `Abre «Mis productos» en el menú del área de clientes, entra en ${product} y ${HOW[d.kind ?? ""] ?? HOW_ANY}.`;
  const itemLines: [string, string][] = isPack ? items.map((i) => [i.name, HOW[i.kind] ?? HOW_ANY]) : [];
  const filesNote = hasFiles ? "También tienes todos tus archivos reunidos en «Descargas»." : "";
  const ref = d.reference ? `Referencia de tu compra: ${d.reference}` : "";
  const support = `Si tu compra no aparece o algo no funciona, no vuelvas a pagar: responde a este correo o escribe a ${REPLY_TO}${d.reference ? " indicando la referencia" : ""} y lo resolvemos contigo.`;
  const promoWhy = "Ves esta invitación porque la pediste al comprar. Vale solo para este correo: no te hemos suscrito a ninguna lista.";

  const P = "margin:0 0 16px;font-size:16px;line-height:1.6";
  const H2 = "font-size:17px;line-height:1.4;margin:28px 0 8px";
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title>
<style>@media (max-width:480px){.pad{padding:24px 18px!important}.btn{display:block!important;text-align:center!important}}</style></head>
<body style="margin:0;padding:0;background:#ffffff;font-family:Montserrat,Arial,sans-serif;color:#1a1a1a">
<div style="display:none;max-height:0;overflow:hidden">Entra con este mismo correo y encuentra tu compra en «Mis productos».</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px"><tr><td class="pad" style="padding:32px 24px;text-align:left;word-break:break-word">
<p style="font-family:'Playfair Display',Georgia,serif;font-size:20px;color:#E8733C;margin:0 0 24px">NOVA EMPRENDE</p>
<h1 style="font-family:'Playfair Display',Georgia,serif;font-size:26px;line-height:1.3;margin:0 0 16px">Gracias por tu compra</h1>
<p style="${P}">${esc(thanks)}</p>
<p style="margin:24px 0"><a class="btn" href="${CUSTOMER_AREA_URL}" style="background:#E8733C;color:#1a1a1a;font-size:16px;font-weight:bold;text-decoration:none;padding:14px 26px;border-radius:999px;display:inline-block">Acceder a mi compra</a></p>
${account.map(([t, b]) => `<h2 style="${H2}">${esc(t)}</h2>\n<p style="${P}">${esc(b)}</p>`).join("\n")}
<h2 style="${H2}">Dónde está tu compra</h2>
<p style="${P}">${esc(where)}</p>
${itemLines.length ? `<ul style="margin:0 0 16px;padding-left:22px;font-size:16px;line-height:1.6">${itemLines.map(([n, h]) => `<li style="margin-bottom:6px"><strong>${esc(n)}</strong>: ${esc(h)}.</li>`).join("")}</ul>` : ""}
${filesNote ? `<p style="${P}">${esc(filesNote)}</p>` : ""}
<div style="margin-top:28px;padding:16px;background:#f6f2ee;border-radius:8px;font-size:14px;line-height:1.6">
<strong>¿Necesitas ayuda?</strong><br>${esc(support)}${ref ? `<br><span style="color:#555555">${esc(ref)}</span>` : ""}</div>
${d.promo ? `<div style="margin-top:28px;padding-top:20px;border-top:1px solid #e6dfda;font-size:14px;line-height:1.6">
<a href="${CATALOG_URL}" style="color:#1a1a1a">Descubre otros libros y herramientas para tu proyecto</a>
<p style="margin:8px 0 0;font-size:12px;color:#666666">${esc(promoWhy)} Si no quieres más invitaciones, <a href="${OPT_OUT_URL}" style="color:#666666">dínoslo por correo</a>.</p></div>` : ""}
<p style="font-size:12px;color:#666666;margin:28px 0 0">Editorial Nova Emprende · ${esc(REPLY_TO)}</p>
</td></tr></table></td></tr></table></body></html>`;

  const text = [
    "Gracias por tu compra", thanks, `Acceder a mi compra: ${CUSTOMER_AREA_URL}`,
    ...account.map(([t, b]) => `${t.toUpperCase()}\n${b}`),
    ["DÓNDE ESTÁ TU COMPRA", where, ...itemLines.map(([n, h]) => `- ${n}: ${h}.`), filesNote].filter(Boolean).join("\n"),
    ["¿NECESITAS AYUDA?", support, ref].filter(Boolean).join("\n"),
    ...(d.promo ? [`Descubre otros libros y herramientas para tu proyecto: ${CATALOG_URL}\n${promoWhy} Si no quieres más invitaciones, escribe a ${REPLY_TO} con el asunto «No quiero invitaciones».`] : []),
    `Editorial Nova Emprende · ${REPLY_TO}`,
  ].join("\n\n");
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
