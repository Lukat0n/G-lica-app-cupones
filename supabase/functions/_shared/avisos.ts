// Mail (cuenta de Google de hola@gelica.com.ar) + WhatsApp (webhook del bot de tu amigo)
import { db, env, TN } from "./tiendanube.ts";
import { diasEntre, fechaCorta, fechaLarga, hoyAR, pesos } from "./logic.ts";
import type { Config } from "./cupones.ts";
import { type BloqueMail, plantilla, textosEfectivos } from "./textos.ts";
import { catalogo, elegirRecomendacion, type Producto, productosComprados } from "./recomendar.ts";
import { firmar } from "./firma.ts";
import { PLANTILLAS, waConfigurado, waPlantilla } from "./whatsapp.ts";

export type Cupon = {
  id: string; codigo: string; monto_cupon: number; compra_minima: number | null; vence_el: string;
  cliente_nombre: string | null; cliente_email: string | null; cliente_telefono: string | null;
  order_number: number | null;
  productos_comprados?: (string | number)[] | null;
};

export type Reco = { producto: Producto; precio_con_saldo: number; link: string; checkout?: boolean } | null;

/** Link que arma el checkout con el producto, el saldo y los datos de su última compra. */
export async function linkComprar(codigo: string, productoId: string): Promise<string> {
  const s = await firmar(`${codigo}:${productoId}`);
  return `${env("SUPABASE_URL")}/functions/v1/app/comprar?c=${encodeURIComponent(codigo)}&p=${productoId}&s=${s}`;
}

/** Producto de un solo talle: al carrito con el saldo aplicado (usa el envío gratis de la tienda).
 *  Con talles: a la página del producto con el saldo aplicado, para que elija. */
export function linkSaldo(base: string, codigo: string, p: Producto): string {
  const destino = p.variant_id ? `/cart-link/${p.variant_id}-1` : `/productos/${p.handle}/`;
  return `${base}/discount/${codigo}?redirect_to=${encodeURIComponent(destino)}`;
}

export type Tipo = "inicial" | `recordatorio_${number}`;

const LOGO_BLANCO = "https://d1a9qnv764bsoo.cloudfront.net/stores/005/002/067/rte/logo-gelica-blanco.png";

/** Variables para las plantillas de texto. */
export function variables(c: Cupon, cfg: Config, hoy = hoyAR()): Record<string, string> {
  const quedan = diasEntre(hoy, c.vence_el);
  const base = cfg.url_tienda.replace(/\/$/, "");
  const nombre = c.cliente_nombre ?? "";
  return {
    nombre,
    nombre_coma: nombre ? `${nombre}, ` : "",
    monto: pesos(Number(c.monto_cupon)),
    vence: fechaLarga(c.vence_el),
    vence_corto: fechaCorta(c.vence_el),
    dias: String(quedan),
    dias_txt: quedan === 1 ? "1 día" : `${quedan} días`,
    codigo: c.codigo,
    link: `${base}/discount/${c.codigo}`,
    web: base.replace(/^https?:\/\//, ""),
    promos_txt: cfg.combina_con_promos ? "Se suma a todas las promos" : "",
    minimo_txt: c.compra_minima ? `Válido en compras desde ${pesos(Number(c.compra_minima))}` : "Sin mínimo de compra",
  };
}

export function textos(c: Cupon, cfg: Config, tipo: Tipo, reco: Reco = null) {
  const v = variables(c, cfg);
  const T = textosEfectivos((cfg as any).textos);
  const quedan = Number(v.dias);
  const urgente = tipo !== "inicial" && quedan <= 3;
  const bloque: BloqueMail = tipo === "inicial" ? T.mail_inicial : urgente ? T.mail_recordatorio_urgente : T.mail_recordatorio;
  const r = (s: string) => plantilla(s, v);
  const msjAmigo = `Te paso ${v.monto} para gastar en GELICA. Entrá acá y se descuentan solos: ${v.link} (vale hasta el ${v.vence_corto})`;
  return {
    v, urgente,
    asunto: r(bloque.asunto),
    etiqueta: r(bloque.etiqueta),
    titulo: r(bloque.titulo),
    bajada: r(bloque.bajada),
    caja_label: r(bloque.caja_label),
    caja_vence: r(bloque.caja_vence),
    boton: r(bloque.boton),
    nota: r(bloque.nota),
    beneficios: bloque.beneficios.map(r).filter(Boolean),
    codigo_linea: r(bloque.codigo_linea),
    usos: {
      titulo: r(T.usos.titulo),
      item1: r(T.usos.item1),
      item2: reco
        ? plantilla(T.usos.item2, {
          ...v, producto: reco.producto.nombre,
          queda_en: reco.precio_con_saldo > 0 ? `te queda en ${pesos(reco.precio_con_saldo)}` : "te sale gratis",
        })
        : r(T.usos.item2_sin_producto),
      item3: r(T.usos.item3),
    },
    linkCompartir: `https://wa.me/?text=${encodeURIComponent(msjAmigo)}`,
    whatsapp: r(tipo === "inicial" ? T.whatsapp_inicial : T.whatsapp_recordatorio),
  };
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** **negrita** -> <b> (después de escapar) */
const md = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b style=\"color:#1D2730\">$1</b>");

function bloqueUsos(t: ReturnType<typeof textos>, reco: Reco): string {
  const u = t.usos;
  if (!u.titulo && !u.item1 && !u.item2 && !u.item3) return "";
  const item = (txt: string, extra = "") => !txt ? "" : `
        <tr><td style="padding:10px 0;border-top:1px solid #E6EBEF;font-size:15px;line-height:1.5;color:${GRIS}">${md(txt)}${extra}</td></tr>`;
  const card = reco ? `
          <table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:10px;background:#FFFFFF;border:1px solid #E6EBEF;border-radius:12px;width:100%">
            <tr>
              ${reco.producto.imagen ? `<td width="84" style="padding:10px"><a href="${esc(reco.link)}"><img src="${esc(reco.producto.imagen)}" width="72" height="72" alt="" style="display:block;width:72px;height:72px;object-fit:cover;border-radius:10px;border:0"></a></td>` : ""}
              <td style="padding:10px 12px 10px ${reco.producto.imagen ? "0" : "12px"}">
                <a href="${esc(reco.link)}" style="font-family:${LEXEND};font-weight:600;font-size:14px;color:${TINTA};text-decoration:none">${esc(reco.producto.nombre)}</a>
                <div style="font-size:13px;margin-top:3px;color:${GRIS}"><span style="text-decoration:line-through">${esc(pesos(reco.producto.precio))}</span>
                  &nbsp;<b style="font-family:${LEXEND};font-size:16px;color:${CELESTE}">${reco.precio_con_saldo > 0 ? esc(pesos(reco.precio_con_saldo)) : "Gratis"}</b> <span style="font-size:12px">con tu saldo</span></div>
                <a href="${esc(reco.link)}" style="display:inline-block;margin-top:8px;font-family:${LEXEND};font-weight:600;font-size:13px;color:${CELESTE};text-decoration:none">${reco.checkout ? "Comprarla con mi saldo &rarr;" : "Ver producto &rarr;"}</a>
              </td>
            </tr>
          </table>` : "";
  return `<tr><td style="padding:22px 40px 4px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${NEUTRO};border-radius:16px">
      <tr><td style="padding:18px 20px 8px">
        <div style="font-family:${LEXEND};font-weight:700;font-size:12px;letter-spacing:1.5px;color:${CELESTE};margin-bottom:4px">${esc(u.titulo)}</div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${item(u.item1)}${item(u.item2, card)}${item(u.item3)}
        </table>
      </td></tr>
    </table>
  </td></tr>`;
}

/** Busca qué producto recomendar a este cliente. Nunca frena el envío si algo falla. */
export async function recomendacionPara(c: Cupon, cfg: Config): Promise<Reco> {
  try {
    const rc = ((cfg as any).recomendaciones ?? {}) as any;
    const tn = await TN.para(Number(cfg.store_id));
    const enOrden = (c.productos_comprados ?? []).map(String);
    const [cat, comprados] = await Promise.all([
      catalogo(tn, rc),
      productosComprados(tn, c.cliente_email, enOrden),
    ]);
    const p = elegirRecomendacion(cat, comprados, rc, enOrden);
    if (!p) return null;
    const base = cfg.url_tienda.replace(/\/$/, "");
    // Talle único -> al carrito con el saldo. Con talles -> página del producto con el saldo cargado.
    const checkout = !!p.variant_id;
    return {
      producto: p,
      precio_con_saldo: Math.max(0, Math.round(p.precio - Number(c.monto_cupon))),
      link: linkSaldo(base, c.codigo, p),
      checkout,
    };
  } catch (e) {
    console.error("recomendacion", c.codigo, e);
    return null;
  }
}

// Paleta GELICA
const CELESTE = "#3BB3DB", GRIS = "#5B7C8D", NEUTRO = "#F5F7F9", HIELO = "#EAF7FC", TINTA = "#1D2730";
const LEXEND = "'Lexend',Arial,Helvetica,sans-serif";
const ZALANDO = "'Zalando Sans',Arial,Helvetica,sans-serif";

export function htmlMail(c: Cupon, cfg: Config, tipo: Tipo, reco: Reco = null): string {
  const t = textos(c, cfg, tipo, reco);
  const acento = t.urgente ? GRIS : CELESTE; // celeste = buena noticia; gris = lo que se está por perder
  const beneficios = t.beneficios.map((b) => `
        <tr><td style="padding:3px 0;font-size:15px;color:${TINTA}"><span style="color:${CELESTE};font-weight:700;margin-right:8px">&#10003;</span>${esc(b)}</td></tr>`).join("");
  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link href="https://fonts.googleapis.com/css2?family=Lexend:wght@600;700;800&family=Zalando+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<title>${esc(t.asunto)}</title></head>
<body style="margin:0;padding:0;background:${NEUTRO};font-family:${ZALANDO};color:${TINTA}">
<span style="display:none;max-height:0;overflow:hidden">${esc(t.bajada)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${NEUTRO};padding:24px 12px"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#FFFFFF;border-radius:16px;overflow:hidden">

  <tr><td align="center" style="background:${CELESTE};padding:28px 24px 22px">
    <img src="${LOGO_BLANCO}" alt="GELICA" width="190" style="display:block;color:#FFFFFF;font-family:Arial,sans-serif;font-size:28px;font-weight:bold;width:190px;max-width:60%;height:auto;border:0">
    <div style="font-family:${ZALANDO};color:#FFFFFF;font-size:14px;margin-top:8px">Alivio cuando más lo necesitás</div>
  </td></tr>

  <tr><td style="padding:32px 40px 4px">
    <span style="display:inline-block;background:${HIELO};color:${acento};font-family:${LEXEND};font-weight:700;font-size:12px;letter-spacing:1.5px;padding:7px 14px;border-radius:999px">${esc(t.etiqueta)}</span>
    <h1 style="font-family:${LEXEND};font-weight:700;font-size:30px;line-height:1.2;color:${TINTA};margin:18px 0 10px">${esc(t.titulo)}</h1>
    <p style="font-size:17px;line-height:1.55;color:${GRIS};margin:0">${esc(t.bajada)}</p>
  </td></tr>

  <tr><td style="padding:24px 40px 8px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${HIELO};border:2px solid ${acento};border-radius:16px">
      <tr><td align="center" style="padding:24px 16px">
        <div style="font-family:${LEXEND};font-weight:700;font-size:13px;letter-spacing:2px;color:${GRIS}">${esc(t.caja_label)}</div>
        <div style="font-family:${LEXEND};font-weight:800;font-size:46px;line-height:1.1;color:${TINTA};margin:6px 0">${esc(t.v.monto)}</div>
        <div style="font-size:16px;color:${acento};font-weight:600">${esc(t.caja_vence)}</div>
      </td></tr>
    </table>
  </td></tr>

  <tr><td align="center" style="padding:22px 40px 6px">
    <a href="${esc(t.v.link)}" style="display:inline-block;background:${CELESTE};color:#FFFFFF;text-decoration:none;font-family:${LEXEND};font-weight:600;font-size:17px;padding:16px 38px;border-radius:999px">${esc(t.boton)}</a>
  </td></tr>
  <tr><td align="center" style="padding:12px 48px 4px;font-size:14px;line-height:1.5;color:${GRIS}">${esc(t.nota)}</td></tr>

  ${beneficios ? `<tr><td style="padding:16px 40px 4px"><table role="presentation" cellpadding="0" cellspacing="0" align="center">${beneficios}
  </table></td></tr>` : ""}

  ${bloqueUsos(t, reco)}

  <tr><td align="center" style="padding:16px 40px 6px;font-size:13px;color:${GRIS}">${esc(t.codigo_linea)}</td></tr>
  <tr><td align="center" style="padding:4px 40px 24px">
    <a href="${esc(t.linkCompartir)}" style="color:${GRIS};font-size:13px;text-decoration:underline">¿No los vas a usar? Pasáselos a alguien por WhatsApp</a>
  </td></tr>

  <tr><td align="center" style="border-top:1px solid #E6EBEF;padding:20px 24px 26px;font-size:13px;line-height:1.7;color:${GRIS}">
    <a href="mailto:hola@gelica.com.ar" style="color:${GRIS};text-decoration:none">hola@gelica.com.ar</a> · <a href="${esc(cfg.url_tienda)}" style="color:${GRIS};text-decoration:none">${esc(t.v.web)}</a> · <a href="https://www.instagram.com/gelica.ar" style="color:${GRIS};text-decoration:none">@gelica.ar</a>${c.order_number ? `<br>Por tu pedido #${c.order_number}` : ""}
  </td></tr>

</table></td></tr></table></body></html>`;
}

// ---------- Envío ----------

export async function enviarMail(c: Cupon, cfg: Config, tipo: Tipo) {
  if (!c.cliente_email) throw new Error("sin email");
  const reco = await recomendacionPara(c, cfg);
  const t = textos(c, cfg, tipo, reco);
  const html = htmlMail(c, cfg, tipo, reco);
  await mandarMail(c.cliente_email, t.asunto, html,
    `${t.titulo}\n\n${t.bajada}\n\n${t.caja_label}: ${t.v.monto}\n${t.caja_vence}\n\n${t.boton}: ${t.v.link}\n\n${t.codigo_linea}`);
}

/** Manda un mail desde hola@gelica.com.ar (Gmail) o Resend si está configurado. */
export async function mandarMail(to: string, asunto: string, html: string, texto: string) {
  if (env("RESEND_API_KEY", true)) {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env("EMAIL_FROM"), to: [to], reply_to: env("EMAIL_REPLY_TO", true) || undefined, subject: asunto, html,
      }),
    });
    if (!r.ok) throw new Error(`Resend ${r.status}: ${await r.text()}`);
    return;
  }
  const { default: nodemailer } = await import("npm:nodemailer@6.9.16");
  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com", port: 465, secure: true,
    auth: { user: env("GMAIL_USER"), pass: env("GMAIL_APP_PASSWORD").replace(/\s/g, "") },
  });
  await transporter.sendMail({ from: env("EMAIL_FROM"), to, subject: asunto, html, text: texto });
}

/** Mail simple con la estética de la marca (para avisos que no son de saldo). */
export function marcoMail(etiqueta: string, titulo: string, parrafos: string[], web: string): string {
  const ps = parrafos.map((p) => `<p style="font-size:16px;line-height:1.55;color:${GRIS};margin:0 0 14px">${p}</p>`).join("");
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link href="https://fonts.googleapis.com/css2?family=Lexend:wght@600;700&family=Zalando+Sans:wght@400;600&display=swap" rel="stylesheet"></head>
<body style="margin:0;padding:0;background:${NEUTRO};font-family:${ZALANDO};color:${TINTA}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${NEUTRO};padding:24px 12px"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#FFFFFF;border-radius:16px;overflow:hidden">
  <tr><td align="center" style="background:${CELESTE};padding:28px 24px 22px">
    <img src="${LOGO_BLANCO}" alt="GELICA" width="190" style="display:block;width:190px;max-width:60%;height:auto;border:0;color:#FFFFFF;font-family:Arial,sans-serif;font-size:28px;font-weight:bold">
    <div style="font-family:${ZALANDO};color:#FFFFFF;font-size:14px;margin-top:8px">Alivio cuando más lo necesitás</div>
  </td></tr>
  <tr><td style="padding:32px 40px 18px">
    <span style="display:inline-block;background:${HIELO};color:${CELESTE};font-family:${LEXEND};font-weight:700;font-size:12px;letter-spacing:1.5px;padding:7px 14px;border-radius:999px">${etiqueta}</span>
    <h1 style="font-family:${LEXEND};font-weight:700;font-size:26px;line-height:1.25;color:${TINTA};margin:18px 0 14px">${titulo}</h1>
    ${ps}
  </td></tr>
  <tr><td align="center" style="border-top:1px solid #E6EBEF;padding:20px 24px 26px;font-size:13px;line-height:1.7;color:${GRIS}">
    <a href="mailto:hola@gelica.com.ar" style="color:${GRIS};text-decoration:none">hola@gelica.com.ar</a> · ${web} · <a href="https://www.instagram.com/gelica.ar" style="color:${GRIS};text-decoration:none">@gelica.ar</a>
  </td></tr>
</table></td></tr></table></body></html>`;
}

async function enviarWhatsapp(c: Cupon, cfg: Config, tipo: Tipo) {
  if (!c.cliente_telefono) throw new Error("sin teléfono");
  const t = textos(c, cfg, tipo);
  if (waConfigurado()) {
    // WhatsApp propio (API oficial de Meta, con plantillas aprobadas)
    const nombre = c.cliente_nombre || "";
    if (tipo === "inicial") {
      await waPlantilla(c.cliente_telefono, PLANTILLAS.saldo(), [nombre || "de nuevo", t.v.monto, t.v.vence, t.v.link]);
    } else {
      await waPlantilla(c.cliente_telefono, PLANTILLAS.recordatorio(), [nombre || "de nuevo", t.v.dias_txt, t.v.monto, t.v.link]);
    }
    return;
  }
  const url = env("WHATSAPP_WEBHOOK_URL", true);
  if (!url) throw new Error("WhatsApp no configurado");
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env("WHATSAPP_WEBHOOK_SECRET", true)}` },
    body: JSON.stringify({
      evento: tipo === "inicial" ? "cupon_creado" : "cupon_por_vencer", tipo, telefono: c.cliente_telefono,
      nombre: c.cliente_nombre, codigo: c.codigo, monto: c.monto_cupon, monto_texto: t.v.monto, vence_el: c.vence_el,
      vence_texto: t.v.vence, dias_restantes: Number(t.v.dias), link: t.v.link, mensaje: t.whatsapp, id_unico: `${c.id}:${tipo}`,
    }),
  });
  if (!r.ok) throw new Error(`Bot WhatsApp ${r.status}: ${await r.text()}`);
}

export async function avisar(c: Cupon, cfg: Config, tipo: Tipo, canal: "email" | "whatsapp") {
  // Canal todavía no configurado: no registramos nada
  if (canal === "email" && !env("RESEND_API_KEY", true) && !env("GMAIL_APP_PASSWORD", true)) return;
  if (canal === "whatsapp" && !waConfigurado() && !env("WHATSAPP_WEBHOOK_URL", true)) return;
  const s = db();
  // reservamos el registro primero: si ya existe, ya se mandó (o se está mandando)
  const ins = await s.from("avisos").insert({ cupon_id: c.id, tipo, canal }).select("id").single();
  if (ins.error) return; // duplicado
  try {
    if (canal === "email") await enviarMail(c, cfg, tipo);
    else await enviarWhatsapp(c, cfg, tipo);
  } catch (e) {
    await s.from("avisos").update({ estado: "error", detalle: String(e).slice(0, 500) }).eq("id", ins.data.id);
    console.error(`aviso ${tipo}/${canal} cupón ${c.codigo}:`, e);
  }
}

export async function avisoInicial(c: Cupon, cfg: Config) {
  const tareas: Promise<void>[] = [];
  if (cfg.aviso_inicial_email) tareas.push(avisar(c, cfg, "inicial", "email"));
  if (cfg.aviso_inicial_whatsapp) tareas.push(avisar(c, cfg, "inicial", "whatsapp"));
  await Promise.all(tareas);
}
