// Envíos juntos: si un cliente hace otra compra a la MISMA dirección y la anterior todavía no se armó,
// se marcan para salir en un solo paquete, se avisa a quien arma (WhatsApp + mail) y al cliente.
import { db, env, TN } from "./tiendanube.ts";
import { cargarConfig, datosCliente } from "./cupones.ts";
import { mandarMail, marcoMail } from "./avisos.ts";
import { PLANTILLAS, waConfigurado, waPlantilla } from "./whatsapp.ts";
import { telefonoAR } from "./logic.ts";

const norm = (s: unknown) =>
  String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

export function claveDireccion(o: any): string | null {
  const d = o?.shipping_address;
  if (!d || !d.address || !d.zipcode) return null;
  return [d.address, d.number, d.floor, d.zipcode].map(norm).join("|");
}

const esRetiro = (o: any) => o?.shipping_pickup_type === "pickup";
const sinArmar = (o: any) => o?.shipping_status === "unpacked";
const mailDe = (o: any) => String(o?.contact_email ?? o?.customer?.email ?? "").trim().toLowerCase();

export function productosTxt(ordenes: any[]): string {
  return ordenes.flatMap((o) => (o.products ?? []).map((p: any) => `${p.quantity}x ${p.name}`)).join(", ");
}

/** ¿Estas dos órdenes pueden ir juntas? (función pura, testeable) */
export function vanJuntas(a: any, b: any): boolean {
  if (!a || !b || a.id === b.id) return false;
  if (mailDe(a) === "" || mailDe(a) !== mailDe(b)) return false;
  for (const o of [a, b]) {
    if (o.status === "cancelled" || o.payment_status !== "paid" || esRetiro(o) || !sinArmar(o)) return false;
  }
  const ka = claveDireccion(a);
  return !!ka && ka === claveDireccion(b);
}

async function agregarNota(tn: TN, o: any, texto: string) {
  const actual = String(o.owner_note ?? "");
  if (actual.includes(texto)) return;
  await tn.req("PUT", `/orders/${o.id}`, { owner_note: actual ? `${actual}\n${texto}` : texto })
    .catch((e) => console.error("nota orden", o.id, e));
}

export async function agruparSiCorresponde(storeId: number, order: any) {
  const { cfg } = await cargarConfig(storeId);
  if (!(cfg as any).agrupar_activo) return;
  if (!claveDireccion(order) || !sinArmar(order) || esRetiro(order) || order.payment_status !== "paid") return;
  const mail = mailDe(order);
  if (!mail) return;

  const tn = await TN.para(storeId);
  const desde = new Date(Date.now() - 45 * 86_400_000).toISOString();
  const lista: any[] = await tn.req("GET",
    `/orders?q=${encodeURIComponent(mail)}&per_page=50&created_at_min=${encodeURIComponent(desde)}`).catch(() => []);
  const candidatas = lista.filter((o) => vanJuntas(order, o));
  if (!candidatas.length) return;

  const grupo = [order, ...candidatas].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const principal = grupo[0];
  const resto = grupo.slice(1);
  const s = db();
  const nuevas: any[] = [];
  for (const o of resto) {
    const ins = await s.from("agrupaciones").insert({
      store_id: storeId, principal_id: principal.id, principal_number: principal.number,
      secundaria_id: o.id, secundaria_number: o.number,
      cliente_nombre: order.contact_name ?? null, cliente_email: mail,
    }).select("id").maybeSingle();
    if (!ins.error) nuevas.push(o);
  }
  if (!nuevas.length) return; // ya estaban agrupadas: no avisar de nuevo

  const nums = grupo.map((o) => `#${o.number}`);
  const numsTxt = nums.join(" + ");
  const prods = productosTxt(grupo);
  const nombreCompleto = String(order.contact_name ?? "").trim() || mail;

  // 1) Notas internas en Tiendanube
  await agregarNota(tn, principal,
    `📦 ENVÍO JUNTO: esta venta sale en el MISMO paquete que ${nums.slice(1).join(", ")}. Generar UNA sola etiqueta: la de esta venta (#${principal.number}).`);
  for (const o of resto) {
    await agregarNota(tn, o,
      `📦 ENVÍO JUNTO con #${principal.number}: NO generar etiqueta para esta venta. Meter estos productos en el paquete de #${principal.number}.`);
  }

  const web = cfg.url_tienda.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const errores: string[] = [];

  // 2) Aviso a quien arma los paquetes
  const armador = telefonoAR((cfg as any).agrupar_whatsapp);
  if (armador && waConfigurado()) {
    await waPlantilla(armador, PLANTILLAS.juntosArmado(), [numsTxt, nombreCompleto, prods, `#${principal.number}`])
      .catch((e) => errores.push(`WhatsApp armador: ${e}`));
  }
  const mailTienda = env("CONTACT_EMAIL", true) || env("GMAIL_USER", true);
  if (mailTienda) {
    await mandarMail(mailTienda, `📦 Juntar ${numsTxt} en un solo paquete`,
      marcoMail("ENVÍO JUNTO", `Juntar ${numsTxt} en un solo paquete`, [
        `<b>Cliente:</b> ${nombreCompleto} (${mail})`,
        `<b>Productos:</b> ${prods}`,
        `<b>Etiqueta:</b> generá una sola, la de la venta <b>#${principal.number}</b>. A ${nums.slice(1).join(", ")} no les generes etiqueta.`,
        errores.length ? `<i>Aviso: ${errores.join(" · ")}</i>` : "",
      ].filter(Boolean), web),
      `Juntar ${numsTxt} (${nombreCompleto}). Productos: ${prods}. Una sola etiqueta: #${principal.number}.`)
      .catch((e) => console.error("mail armador", e));
  }

  // 3) Aviso al cliente (que entienda que NO se canceló nada)
  if ((cfg as any).agrupar_aviso_cliente !== false) {
    const nombre = datosCliente(order).cliente_nombre || "";
    await mandarMail(mail, `${nombre ? nombre + ", t" : "T"}e mandamos tus compras juntas`,
      marcoMail("TUS COMPRAS VIAJAN JUNTAS", "Te mandamos todo en un solo paquete", [
        `Hola${nombre ? " " + nombre : ""}, vimos que hiciste más de una compra (${numsTxt}) para la misma dirección.`,
        `Para que te llegue todo junto y sea más cómodo, <b>las vamos a mandar en un solo paquete</b>.`,
        `<b>No se canceló nada:</b> vas a recibir todos tus productos (${prods}).`,
        `El seguimiento del envío te llega con el pedido <b>#${principal.number}</b>.`,
      ], web),
      `Hola ${nombre}, juntamos tus compras ${numsTxt} en un solo paquete. No se canceló nada: vas a recibir todo (${prods}). El seguimiento te llega con el pedido #${principal.number}.`)
      .catch((e) => console.error("mail cliente agrupado", e));

    const tel = datosCliente(order).cliente_telefono;
    if (tel && waConfigurado()) {
      await waPlantilla(tel, PLANTILLAS.juntosCliente(), [nombre || "de nuevo", numsTxt, prods, `#${principal.number}`])
        .catch((e) => console.error("whatsapp cliente agrupado", e));
    }
  }
  console.log("agrupadas", numsTxt, mail);
}
