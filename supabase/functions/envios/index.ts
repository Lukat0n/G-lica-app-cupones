// Avisos de envío de Correo Argentino. Dos rutas, las dos solo con la clave del cron:
//   POST /functions/v1/envios/revisar  <- cada hora: actualiza los envíos y manda el WhatsApp que toque
//   POST /functions/v1/envios/resumen  <- cada mañana hábil: mail al equipo con lo que está en sucursal
import { db, env, TN } from "../_shared/tiendanube.ts";
import { cargarConfig, datosCliente } from "../_shared/cupones.ts";
import { mandarMail, marcoMail } from "../_shared/avisos.ts";
import { PLANTILLAS_ENVIO, waConfigurado, waPlantilla } from "../_shared/whatsapp.ts";
import { diasEntre, fechaLarga, sumarDias } from "../_shared/logic.ts";
import {
  ahoraAR, avisoQueToca, esHabil, horarioPermitido, parametros, type Situacion, situacion, sucursalTxt, sumarHabiles, textoManual,
} from "../_shared/envios-logic.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const DIAS_ATRAS = 45;
const esCorreo = (f: any) => /correo argentino/i.test(String(f?.shipping?.option?.name ?? ""));

async function enTandas<T>(items: T[], tamano: number, fn: (x: T) => Promise<void>) {
  const cola = [...items];
  await Promise.all(Array.from({ length: tamano }, async () => {
    for (let x = cola.shift(); x !== undefined; x = cola.shift()) await fn(x);
  }));
}

/** Supabase devuelve como mucho 1000 filas por consulta: las trae todas. */
async function todas(consulta: () => any): Promise<any[]> {
  const out: any[] = [];
  for (let i = 0;; i += 1000) {
    const { data, error } = await consulta().order("order_id").order("fulfillment_id").range(i, i + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

async function leerFeriados(): Promise<Set<string>> {
  const { data, error } = await db().from("feriados").select("fecha");
  if (error) throw error;
  return new Set((data ?? []).map((f) => String(f.fecha)));
}

/** Trae de Tiendanube el estado de cada envío de Correo Argentino que sigue abierto. */
async function sincronizar(storeId: number) {
  const s = db();
  const tn = await TN.para(storeId);
  const desde = new Date(Date.now() - DIAS_ATRAS * 86_400_000).toISOString();

  const guardados = await todas(() => s.from("envios").select("order_id,cerrado").eq("store_id", storeId));
  const cerrados = new Set(guardados.filter((g) => g.cerrado).map((g) => Number(g.order_id)));
  // Los que teníamos abiertos se vuelven a mirar aunque ya no estén en la lista de "enviados" (se entregaron)
  const ids = new Set(guardados.filter((g) => !g.cerrado).map((g) => Number(g.order_id)));

  for (let page = 1; page <= 30; page++) {
    const lista: any[] = await tn.req("GET",
      `/orders?shipping_status=fulfilled&aggregates=fulfillment_orders&fields=id,fulfillments&per_page=100&page=${page}` +
      `&created_at_min=${encodeURIComponent(desde)}`)
      .catch((e) => { if (page > 1 && String(e).includes("-> 404")) return []; throw e; });
    for (const o of lista) {
      if ((o.fulfillments ?? []).some(esCorreo) && !cerrados.has(Number(o.id))) ids.add(Number(o.id));
    }
    if (lista.length < 100) break;
  }

  const filas: Record<string, unknown>[] = [];
  let fallaron = 0;
  await enTandas([...ids], 8, async (id) => {
    try {
      const o = await tn.req("GET", `/orders/${id}?aggregates=fulfillment_orders` +
        `&fields=id,number,status,contact_name,contact_email,contact_phone,customer,billing_name,billing_phone,shipping_address,fulfillments`);
      const c = datosCliente(o);
      for (const f of (o.fulfillments ?? []).filter(esCorreo)) {
        const aDomicilio = f.shipping?.type !== "pickup";
        const sit = situacion(f.tracking_events ?? [], String(f.status ?? ""), aDomicilio);
        filas.push({
          store_id: storeId, order_id: Number(o.id), fulfillment_id: String(f.id), order_number: Number(o.number),
          cliente_nombre: c.cliente_nombre, cliente_telefono: c.cliente_telefono,
          opcion: f.shipping?.option?.name ?? null, a_domicilio: aDomicilio,
          sucursal: sucursalTxt(f.shipping?.pickup_details) || null,
          codigo: f.tracking_info?.code ?? null, url: f.tracking_info?.url ?? null,
          ...sit, cerrado: ["entregado", "devuelto"].includes(sit.estado) || o.status === "cancelled",
          revisado_en: new Date().toISOString(),
        });
      }
    } catch (e) {
      fallaron++;
      console.error("envío de la orden", id, String(e).slice(0, 300));
    }
  });
  for (let i = 0; i < filas.length; i += 200) {
    const { error } = await s.from("envios").upsert(filas.slice(i, i + 200));
    if (error) throw error;
  }
  // No guardamos datos de clientes más de lo necesario: los cerrados se borran cuando ya no pueden reaparecer en la lista
  await s.from("envios").delete().eq("store_id", storeId).eq("cerrado", true)
    .lt("revisado_en", new Date(Date.now() - (DIAS_ATRAS + 5) * 86_400_000).toISOString());
  return { revisados: ids.size, guardados: filas.length, fallaron };
}

const sitDe = (e: any): Situacion => ({
  estado: e.estado,
  fallido_en: e.fallido_en?.slice(0, 16) ?? null,
  en_sucursal_desde: e.en_sucursal_desde?.slice(0, 16) ?? null,
  devuelto_en: e.devuelto_en?.slice(0, 16) ?? null,
});

const abiertos = (storeId: number) =>
  todas(() => db().from("envios").select("*").eq("store_id", storeId).eq("cerrado", false).in("estado", ["visita_fallida", "en_sucursal"]));

async function mandarWhatsapps(storeId: number, cfg: any, feriados: Set<string>) {
  const ahora = ahoraAR();
  if (!cfg.envios_whatsapp) return "apagado";
  if (!waConfigurado()) return "falta conectar Meta";
  if (!horarioPermitido(ahora)) return "fuera de horario";
  const s = db();
  const lista = await abiertos(storeId);
  const previos = await todas(() => s.from("avisos_envio").select("*").eq("store_id", storeId)
    .gte("creado_en", new Date(Date.now() - 60 * 86_400_000).toISOString()).order("tipo"));

  let enviados = 0, errores = 0;
  await enTandas(lista, 4, async (e) => {
    const mios = previos.filter((p) => p.order_id === e.order_id && p.fulfillment_id === e.fulfillment_id);
    // "enviando" también cuenta: si se cortó a la mitad, mejor no arriesgar un mensaje repetido
    const hechos = new Map(mios.filter((p) => p.estado !== "error" || p.intentos >= 3)
      .map((p) => [p.tipo as string, ahoraAR(new Date(p.creado_en)).slice(0, 10)]));
    const a = avisoQueToca(sitDe(e), ahora, feriados, hechos, cfg.envios_dias_sucursal);
    if (!a || !e.codigo || !/^549\d{10}$/.test(e.cliente_telefono ?? "")) return;

    // Reservar antes de mandar, así dos corridas a la vez no mandan dos veces
    const clave = { store_id: storeId, order_id: e.order_id, fulfillment_id: e.fulfillment_id, tipo: a.tipo };
    const previo = mios.find((p) => p.tipo === a.tipo);
    const reserva = previo
      ? await s.from("avisos_envio").update({ estado: "enviando", intentos: previo.intentos + 1 })
        .eq("id", previo.id).eq("estado", "error").eq("intentos", previo.intentos).select("id").maybeSingle()
      : await s.from("avisos_envio").insert(clave).select("id").maybeSingle();
    if (reserva.error || !reserva.data) return;
    try {
      await waPlantilla(e.cliente_telefono, PLANTILLAS_ENVIO[a.tipo],
        parametros(a, { nombre: e.cliente_nombre, pedido: e.order_number, sucursal: e.sucursal ?? "", codigo: e.codigo }), e.codigo);
      await s.from("avisos_envio").update({ estado: "enviado", detalle: null }).eq("id", reserva.data.id);
      enviados++;
    } catch (err) {
      errores++;
      await s.from("avisos_envio").update({ estado: "error", detalle: String(err).slice(0, 500) }).eq("id", reserva.data.id);
      console.error("whatsapp envío", e.order_number, a.tipo, err);
    }
  });
  return { enviados, errores };
}

// ---------- Mail de cada mañana ----------

const esc = (x: unknown) =>
  String(x ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function armarMail(lista: any[], devueltos: any[], hoy: string, feriados: Set<string>, dias: number, fallaron: number) {
  const enSucursal = lista.filter((e) => e.estado === "en_sucursal")
    .map((e) => ({ ...e, vence: sumarHabiles(e.en_sucursal_desde.slice(0, 10), dias, feriados) }))
    .sort((a, b) => a.vence.localeCompare(b.vence) || a.order_number - b.order_number);
  const hoyVence = enSucursal.filter((e) => e.vence === hoy);
  const esperan = enSucursal.filter((e) => e.vence > hoy);
  const pasados = enSucursal.filter((e) => e.vence < hoy);
  const fallidos = lista.filter((e) => e.estado === "visita_fallida" && diasEntre(e.fallido_en.slice(0, 10), hoy) <= 5);

  const fila = (e: any, detalle: string, conBoton = true) => {
    const d = { nombre: e.cliente_nombre, pedido: e.order_number, sucursal: e.sucursal ?? "", codigo: e.codigo ?? "", url: e.url ?? "" };
    const tel = /^549\d{10}$/.test(e.cliente_telefono ?? "") ? e.cliente_telefono : null;
    const wa = tel ? `https://wa.me/${tel}?text=${encodeURIComponent(textoManual(sitDe(e), d, e.vence ?? null, hoy))}` : null;
    const links = [
      conBoton && wa ? `<a href="${esc(wa)}" style="color:#3BB3DB;font-weight:600">Escribirle por WhatsApp</a>` : "",
      conBoton && !wa ? `Teléfono para revisar: ${esc(e.cliente_telefono || "no cargó")}` : "",
      e.url ? `<a href="${esc(e.url)}" style="color:#5B7C8D">Ver seguimiento</a>` : "",
    ].filter(Boolean).join(" &nbsp;·&nbsp; ");
    return `<b style="color:#1D2730">#${e.order_number}</b> ${esc(e.cliente_nombre)}<br>${detalle}<br>${links}`;
  };
  const suc = (e: any) => esc(e.sucursal || "Sucursal: ver en el seguimiento (era envío a domicilio)");
  const seccion = (titulo: string, filas: string[]) => filas.length
    ? [`<b style="font-family:'Lexend',Arial,sans-serif;font-size:18px;color:#1D2730">${titulo} (${filas.length})</b>`, ...filas] : [];

  const parrafos = [
    ...seccion("Hoy es el último día", hoyVence.map((e) => fila(e, suc(e)))),
    ...seccion("Esperan en sucursal", esperan.map((e) => fila(e, `${suc(e)}<br>Hasta el ${fechaLarga(e.vence)}`))),
    ...seccion("Visita fallida, todavía sin sucursal", fallidos.map((e) => fila(e, `Visita del ${fechaLarga(e.fallido_en.slice(0, 10))}`))),
    ...seccion("Se pasó el plazo y no figuran devueltos", pasados.map((e) => fila(e, `${suc(e)}<br>Venció el ${fechaLarga(e.vence)}`))),
    ...seccion("Volvieron al remitente", devueltos.map((e) => fila(e, `Devuelto el ${fechaLarga(e.devuelto_en.slice(0, 10))}`, false))),
  ];
  if (!parrafos.length) parrafos.push("No hay paquetes de Correo Argentino esperando en sucursal ni visitas fallidas.");
  if (fallaron) parrafos.push(`No se pudieron revisar ${fallaron} envíos en Tiendanube. Puede faltar alguno en esta lista.`);

  const titulo = `${hoyVence.length} ${hoyVence.length === 1 ? "vence" : "vencen"} hoy, ${esperan.length} ${esperan.length === 1 ? "espera" : "esperan"} en sucursal`;
  return {
    asunto: `Envíos Correo Argentino: ${titulo}`, titulo, parrafos,
    cuentas: { vencen_hoy: hoyVence.length, esperan: esperan.length, fallidos: fallidos.length, pasados: pasados.length, devueltos: devueltos.length },
  };
}

async function resumen(storeId: number, forzar: boolean) {
  const { cfg } = await cargarConfig(storeId) as { cfg: any };
  const feriados = await leerFeriados();
  const hoy = ahoraAR().slice(0, 10);
  if (!cfg.envios_mail_diario) return "mail apagado";
  if (!forzar && (!esHabil(hoy, feriados) || cfg.envios_ultimo_mail === hoy)) return "hoy no toca";

  const sync = await sincronizar(storeId);
  // Devueltos desde el día hábil anterior
  let desde = sumarDias(hoy, -1);
  while (!esHabil(desde, feriados)) desde = sumarDias(desde, -1);
  const { data: devueltos, error } = await db().from("envios").select("*").eq("store_id", storeId).eq("estado", "devuelto")
    .gte("devuelto_en", desde).order("devuelto_en");
  if (error) throw error;
  const m = armarMail(await abiertos(storeId), devueltos ?? [], hoy, feriados, cfg.envios_dias_sucursal, sync.fallaron);

  const web = String(cfg.url_tienda).replace(/^https?:\/\//, "").replace(/\/$/, "");
  await mandarMail(cfg.envios_mail_a || env("CONTACT_EMAIL"), m.asunto, marcoMail("ENVÍOS", m.titulo, m.parrafos, web),
    m.parrafos.map((p) => p.replace(/<br>/g, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ")).join("\n\n"));
  await db().from("configuracion").update({ envios_ultimo_mail: hoy }).eq("store_id", storeId);
  return { ...sync, ...m.cuentas };
}

async function revisar(storeId: number) {
  const { cfg } = await cargarConfig(storeId);
  const sync = await sincronizar(storeId);
  return { ...sync, whatsapp: await mandarWhatsapps(storeId, cfg, await leerFeriados()) };
}

Deno.serve(async (req) => {
  const { data } = await db().from("secretos_internos").select("valor").eq("nombre", "cron").single();
  if (!data?.valor || req.headers.get("x-cron-secret") !== data.valor) return new Response("no", { status: 401 });
  const url = new URL(req.url);
  const ruta = url.pathname.split("/").filter(Boolean).pop();
  if (ruta !== "revisar" && ruta !== "resumen") return new Response("not found", { status: 404 });

  const tarea = (async () => {
    const { data: tiendas, error } = await db().from("tiendas").select("store_id").is("desinstalada_en", null);
    if (error) throw error;
    const out: Record<string, unknown> = {};
    for (const t of tiendas ?? []) {
      out[t.store_id] = ruta === "revisar" ? await revisar(Number(t.store_id)) : await resumen(Number(t.store_id), url.searchParams.has("forzar"));
    }
    console.log(`envios/${ruta}`, JSON.stringify(out));
    return out;
  })();
  EdgeRuntime.waitUntil(tarea.catch(() => {}));
  try {
    return Response.json(await tarea);
  } catch (e) {
    console.error(`envios/${ruta}`, e);
    return new Response("error", { status: 500 });
  }
});
