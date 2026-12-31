// Entregas programadas. Mismo header x-panel-key que Llegadas.
//   GET  /programados/lista    -> los que faltan entregar
//   POST /programados/agregar  -> { numero, fecha, nota, por } (si ya estaba, cambia el día)
//   POST /programados/quitar   -> { id } (si ETIK ya guardó el rótulo, lo pasa a hoy)
// Para ETIK:
//   POST /programados/cruzar   -> { ordenes } -> qué rótulos posponer, cuáles sumar hoy (con su PDF) y cuáles quedan para otros días
//   POST /programados/guardar  -> { order_number, pdf } -> guarda el rótulo pospuesto
//   POST /programados/listo    -> { ids } -> salieron en el PDF de hoy
import { db, TN } from "../_shared/tiendanube.ts";
import { CAMPOS, CORS, datosPedido, json, pedidoPorNumero, rol, texto, tiendaId } from "../_shared/equipo.ts";
import { hoyAR, sumarDias } from "../_shared/logic.ts";
import { errorFecha, motivoNoProgramable, type Programado, repartir, textoProgramado } from "../_shared/programados-logic.ts";

const BUCKET = "etiquetas";
const diaDe = (iso: string) => hoyAR(new Date(iso));

/** Lo pendiente: futuro, de hoy, o atrasado sin imprimir (hasta 30 días). */
async function activos(storeId: number): Promise<any[]> {
  const { data, error } = await db().from("programados").select("*").eq("store_id", storeId)
    .gte("fecha", sumarDias(hoyAR(), -30)).order("fecha").order("order_number").limit(1000);
  if (error) throw error;
  const hoy = hoyAR();
  return (data ?? []).filter((p) => p.fecha >= hoy || !p.impresa_en);
}

const resumen = (p: any) => ({
  id: p.id, order_number: p.order_number, cliente_nombre: p.cliente_nombre, productos: p.productos, fecha: p.fecha, nota: p.nota, guardada: !!p.etiqueta,
});

async function agregar(storeId: number, b: any) {
  const fecha = String(b.fecha ?? ""), mal = errorFecha(fecha, hoyAR());
  if (mal) return json({ error: mal }, 400);
  const tn = await TN.para(storeId), n = Number(String(b.numero ?? "").replace(/\D/g, ""));
  const encontrado = n ? await pedidoPorNumero(tn, n) : null;
  if (!encontrado) return json({ error: "No encontré ese pedido en Tiendanube" }, 404);
  const o = await tn.req("GET", `/orders/${encontrado.id}?aggregates=fulfillment_orders&fields=${CAMPOS},status,payment_status,fulfillments`);
  const no = motivoNoProgramable(o, o.fulfillments ?? []);
  if (no) return json({ error: no }, 409);
  // Si ya estaba programado, cambia el día y conserva el rótulo guardado
  const { data, error } = await db().from("programados").upsert({
    store_id: storeId, ...datosPedido(o), fecha, nota: texto(b.nota, 300), por: texto(b.por, 40), impresa_en: null,
  }, { onConflict: "store_id,order_id" }).select("*").single();
  if (error) throw error;
  return json(resumen(data));
}

async function quitar(storeId: number, b: any) {
  const s = db(), hoy = hoyAR();
  // Si ETIK ya guardó el rótulo, no se pierde: pasa a hoy y sale en el próximo PDF
  const { data: pasado, error } = await s.from("programados").update({ fecha: hoy }).eq("store_id", storeId).eq("id", String(b.id))
    .gt("fecha", hoy).not("etiqueta", "is", null).select("id").maybeSingle();
  if (error) throw error;
  if (pasado) return json({ sale_hoy: true });
  const { data, error: e2 } = await s.from("programados").delete().eq("store_id", storeId).eq("id", String(b.id)).select("etiqueta").maybeSingle();
  if (e2) throw e2;
  if (!data) return json({ error: "Ya no estaba programado" }, 404);
  if (data.etiqueta) await s.storage.from(BUCKET).remove([data.etiqueta]).catch(() => {});
  return json({ sale_hoy: false });
}

async function cruzar(storeId: number, b: any) {
  const ordenes = (Array.isArray(b.ordenes) ? b.ordenes : []).map(Number).filter(Number.isInteger).slice(0, 2000);
  const hoy = hoyAR(), ps = await activos(storeId);
  const r = repartir(ps as Programado[], ordenes, hoy, diaDe);
  const conPdf = await Promise.all(r.hoy.map(async (p) => {
    let pdf: string | null = null;
    if (p.etiqueta && b.con_pdf) {
      const { data } = await db().storage.from(BUCKET).download(p.etiqueta);
      if (data) {
        const bytes = new Uint8Array(await data.arrayBuffer());
        let bin = "";
        for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
        pdf = btoa(bin);
      }
    }
    return { ...resumen(p), pdf };
  }));
  return json({ hoy, posponer: r.posponer.map(resumen), para_hoy: conPdf, en_pdf: r.enPdf.map(resumen), otros: r.otros.map(resumen) });
}

async function guardar(storeId: number, b: any) {
  const s = db(), bytes = Uint8Array.from(atob(String(b.pdf ?? "")), (c) => c.charCodeAt(0));
  if (bytes.length < 100 || bytes.length > 5_000_000 || String.fromCharCode(...bytes.subarray(0, 4)) !== "%PDF") return json({ error: "Rótulo inválido" }, 400);
  const { data: p, error } = await s.from("programados").select("id,etiqueta").eq("store_id", storeId).eq("order_number", Number(b.order_number))
    .gt("fecha", hoyAR()).maybeSingle();
  if (error) throw error;
  if (!p) return json({ error: "Ese pedido ya no está programado" }, 404);
  const path = `${storeId}/${p.id}.pdf`;
  const { error: e1 } = await s.storage.from(BUCKET).upload(path, bytes, { contentType: "application/pdf", upsert: true });
  if (e1) throw e1;
  const { error: e2 } = await s.from("programados").update({ etiqueta: path, etiqueta_en: new Date().toISOString() }).eq("id", p.id);
  if (e2) throw e2;
  return json({ ok: true });
}

async function listo(storeId: number, b: any) {
  const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).slice(0, 500);
  if (ids.length) {
    const { error } = await db().from("programados").update({ impresa_en: new Date().toISOString() }).eq("store_id", storeId).in("id", ids).lte("fecha", hoyAR());
    if (error) throw error;
  }
  return json({ ok: true });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const ruta = `${req.method} ${new URL(req.url).pathname.split("/").filter(Boolean).pop()}`;
  try {
    if (!(await rol(req))) return json({ error: "Clave incorrecta" }, 401);
    const b = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    const storeId = await tiendaId();
    switch (ruta) {
      case "GET lista": {
        const hoy = hoyAR();
        return json({
          hoy, programados: (await activos(storeId)).map((p) => ({
            ...resumen(p), por: p.por, impresa: !!p.impresa_en,
            whatsapp: /^549\d{10}$/.test(p.cliente_telefono ?? "")
              ? `https://wa.me/${p.cliente_telefono}?text=${encodeURIComponent(textoProgramado(p.cliente_nombre, p.order_number, p.fecha))}` : null,
          })),
        });
      }
      case "POST agregar": return await agregar(storeId, b);
      case "POST quitar": return await quitar(storeId, b);
      case "POST cruzar": return await cruzar(storeId, b);
      case "POST guardar": return await guardar(storeId, b);
      case "POST listo": return await listo(storeId, b);
    }
    return json({ error: "No existe" }, 404);
  } catch (e) {
    console.error("programados", ruta, e);
    return json({ error: "Algo falló. Probá de nuevo." }, 500);
  }
});
