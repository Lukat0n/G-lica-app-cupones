// Lo que ETIK comparte entre todo el equipo. Header x-panel-key, igual que Llegadas. Todo por POST:
//   datos         { con_pdf, version }          -> prioridades, códigos de producto y etiquetas sueltas (con_pdf: trae el PDF de las que faltan imprimir o no tienen claves)
//   contenidos    { ordenes }          -> productos de cada pedido (hasta 40 por vez), así ETIK no necesita el token de la tienda
//   productos                          -> catálogo, con el nombre tal como figura en los pedidos
//   codigos       { codigos, solo_nuevos } -> guarda el código de cada producto (solo_nuevos: no pisa los que ya están)
//   prioridad     { numero, quitar }   -> marca o desmarca un pedido como PRIORIDAD
//   suelta        { pdf, contenido, referencia, order_number, prioridad, claves } -> guarda una etiqueta suelta (claves: códigos que la identifican)
//   suelta-cambiar { id, prioridad } o { id, reponer: true } -> reponer: vuelve a salir en el próximo PDF
//   suelta-quitar { id }
//   listo         { sueltas, en_pdf, ordenes } -> salieron en un PDF (sueltas: se agregaron; en_pdf: ya venían en el PDF del día)
import { db, TN } from "../_shared/tiendanube.ts";
import { CORS, datosPedido, json, pedidoPorNumero, rol, texto, tiendaId } from "../_shared/equipo.ts";
import { bajarPdf, BUCKET, leerPdf, subirPdf } from "../_shared/pdfs.ts";
import { avisoPrioridad, validarClaves, validarContenido } from "../_shared/etik-logic.ts";

const DIAS_IMPRESAS = 15; // las ya impresas se siguen mandando un tiempo: si aparecen en otro PDF, ETIK las reconoce
const VERSION_MINIMA = 2; // versión de ETIK (lib/servidor.js). Una pestaña vieja abierta duplicaría etiquetas
const ahora = () => new Date().toISOString();
const numero = (x: unknown) => Number(String(x ?? "").replace(/\D/g, "")) || null;

async function datos(storeId: number, b: any) {
  if (!(Number(b.version) >= VERSION_MINIMA)) return json({ error: "hay una versión nueva de ETIK: recargá la página con F5" }, 426);
  const s = db(), desde = new Date(Date.now() - DIAS_IMPRESAS * 864e5).toISOString();
  const [p, e, c] = await Promise.all([
    s.from("pedidos_prioridad").select("order_number,cliente_nombre,impresa_en").eq("store_id", storeId).order("creado_en", { ascending: false }).limit(1000),
    s.from("etiquetas_sueltas").select("*").eq("store_id", storeId).or(`impresa_en.is.null,impresa_en.gte.${desde}`).order("creado_en").limit(1000),
    s.from("etik_codigos").select("producto,codigo").eq("store_id", storeId),
  ]);
  if (p.error || e.error || c.error) throw p.error ?? e.error ?? c.error;
  return json({
    codigos: Object.fromEntries(c.data.map((x) => [x.producto, x.codigo])),
    prioridades: p.data,
    sueltas: await Promise.all(e.data.map(async (x) => ({
      id: x.id, contenido: x.contenido, referencia: x.referencia, order_number: x.order_number, prioridad: x.prioridad, impresa_en: x.impresa_en,
      claves: x.claves, salio_sola: x.salio_sola,
      ...(b.con_pdf && (!x.impresa_en || !x.claves) ? { pdf: await bajarPdf(x.etiqueta) } : {}),
    }))),
  });
}

async function contenidos(storeId: number, b: any) {
  const ordenes = [...new Set<number>((Array.isArray(b.ordenes) ? b.ordenes : []).map(Number).filter(Number.isInteger))].slice(0, 40);
  const tn = await TN.para(storeId), pedidos: Record<string, unknown> = {};
  for (let i = 0; i < ordenes.length; i += 5) {
    await Promise.all(ordenes.slice(i, i + 5).map(async (n) => {
      const o = await pedidoPorNumero(tn, n);
      if (o) pedidos[n] = (o.products ?? []).map((p: any) => ({ name: p.name, variant_values: p.variant_values, quantity: Number(p.quantity) || 1 }));
    }));
  }
  return json({ pedidos });
}

async function productos(storeId: number) {
  const ps: any[] = await (await TN.para(storeId)).req("GET", "/products?published=true&per_page=200&fields=id,name,variants");
  const es = (x: any) => String(x?.es ?? Object.values(x ?? {})[0] ?? "");
  return json({
    productos: ps.flatMap((p) => (p.variants ?? []).map((v: any) => {
      const valores = (v.values ?? []).map(es).filter(Boolean);
      return { nombre: es(p.name) + (valores.length ? ` (${valores.join(", ")})` : ""), valores };
    })),
  });
}

async function codigos(storeId: number, b: any) {
  const filas = Object.entries(b.codigos && typeof b.codigos === "object" ? b.codigos : {}).slice(0, 200)
    .map(([k, v]) => ({ store_id: storeId, producto: k.trim().slice(0, 200), codigo: String(v ?? "").trim().slice(0, 40) })).filter((x) => x.producto);
  if (filas.length) {
    const { error } = await db().from("etik_codigos").upsert(filas, { onConflict: "store_id,producto", ignoreDuplicates: !!b.solo_nuevos });
    if (error) throw error;
  }
  return json({ ok: true });
}

async function prioridad(storeId: number, b: any) {
  const n = numero(b.numero);
  if (!n) return json({ error: "Poné el número de pedido" }, 400);
  if (/[a-z]/i.test(String(b.numero))) return json({ error: "Ese número es de un envío cargado a mano, no de un pedido. Cargalo como etiqueta suelta con PRIORIDAD." }, 400);
  if (b.quitar) {
    const { error } = await db().from("pedidos_prioridad").delete().eq("store_id", storeId).eq("order_number", n);
    if (error) throw error;
    return json({ ok: true });
  }
  const tn = await TN.para(storeId), p = await pedidoPorNumero(tn, n);
  if (!p) return json({ error: `No encontré el pedido #${n} en Tiendanube` }, 404);
  const { cliente_nombre } = datosPedido(p);
  const { error } = await db().from("pedidos_prioridad")
    .upsert({ store_id: storeId, order_number: n, cliente_nombre, impresa_en: null }, { onConflict: "store_id,order_number" });
  if (error) throw error;
  return json({ order_number: n, cliente_nombre, aviso: avisoPrioridad(await tn.req("GET", `/orders/${p.id}?fields=id,status,shipping_status`)) });
}

async function suelta(storeId: number, b: any) {
  const pdf = leerPdf(b.pdf);
  if (!pdf) return json({ error: "Ese archivo no es un PDF válido o pesa más de 5 MB" }, 400);
  const v = validarContenido(b.contenido);
  if (!v.contenido) return json({ error: v.error }, 400);
  const id = crypto.randomUUID(), etiqueta = `${storeId}/suelta-${id}.pdf`;
  await subirPdf(etiqueta, pdf);
  const { error } = await db().from("etiquetas_sueltas").insert({
    id, store_id: storeId, contenido: v.contenido, referencia: texto(b.referencia, 80), order_number: numero(b.order_number), prioridad: !!b.prioridad, etiqueta,
    claves: validarClaves(b.claves),
  });
  if (error) {
    await db().storage.from(BUCKET).remove([etiqueta]).catch(() => {});
    throw error;
  }
  return json({ id });
}

async function cambiar(storeId: number, b: any) {
  const cambio = b.reponer ? { impresa_en: null, salio_sola: null } : { prioridad: !!b.prioridad };
  const { data, error } = await db().from("etiquetas_sueltas").update(cambio).eq("store_id", storeId).eq("id", String(b.id)).select("id").maybeSingle();
  if (error) throw error;
  return data ? json({ ok: true }) : json({ error: "Esa etiqueta ya no está" }, 404);
}

async function quitar(storeId: number, b: any) {
  const { data, error } = await db().from("etiquetas_sueltas").delete().eq("store_id", storeId).eq("id", String(b.id)).select("etiqueta").maybeSingle();
  if (error) throw error;
  if (data) await db().storage.from(BUCKET).remove([data.etiqueta]).catch(() => {});
  return json({ ok: true });
}

async function listo(storeId: number, b: any) {
  const lista = (x: unknown) => (Array.isArray(x) ? x : []).slice(0, 2000);
  const sueltas = lista(b.sueltas).map(String), enPdf = lista(b.en_pdf).map(String), ordenes = lista(b.ordenes).map(Number).filter(Number.isInteger);
  const rs = await Promise.all([
    sueltas.length ? db().from("etiquetas_sueltas").update({ impresa_en: ahora(), salio_sola: true }).eq("store_id", storeId).in("id", sueltas) : null,
    enPdf.length ? db().from("etiquetas_sueltas").update({ impresa_en: ahora(), salio_sola: false }).eq("store_id", storeId).in("id", enPdf) : null,
    ordenes.length ? db().from("pedidos_prioridad").update({ impresa_en: ahora() }).eq("store_id", storeId).in("order_number", ordenes) : null,
  ]);
  for (const r of rs) if (r?.error) throw r.error;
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
      case "POST datos": return await datos(storeId, b);
      case "POST contenidos": return await contenidos(storeId, b);
      case "POST productos": return await productos(storeId);
      case "POST codigos": return await codigos(storeId, b);
      case "POST prioridad": return await prioridad(storeId, b);
      case "POST suelta": return await suelta(storeId, b);
      case "POST suelta-cambiar": return await cambiar(storeId, b);
      case "POST suelta-quitar": return await quitar(storeId, b);
      case "POST listo": return await listo(storeId, b);
    }
    return json({ error: "No existe" }, 404);
  } catch (e) {
    console.error("etik", ruta, e);
    return json({ error: "Algo falló. Probá de nuevo." }, 500);
  }
});
