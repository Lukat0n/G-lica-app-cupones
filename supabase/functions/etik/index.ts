// Lo que ETIK comparte entre todo el equipo. Header x-panel-key, igual que Llegadas. Todo por POST:
//   datos          { version }        -> prioridades, códigos de producto y etiquetas guardadas (sueltas y en espera por stock)
//   pdfs           { ids }            -> el PDF de esas etiquetas guardadas (hasta 20 por vez)
//   contenidos     { ordenes }        -> productos, fecha y si está cancelado cada pedido (hasta 40 por vez)
//   productos                         -> catálogo, con el nombre tal como figura en los pedidos
//   codigos        { codigos, solo_nuevos } -> guarda el código de cada producto (solo_nuevos: no pisa los que ya están)
//   prioridad      { numero, quitar, avisar } -> marca o desmarca un pedido como PRIORIDAD (avisar: si su etiqueta ya se
//                  imprimió, deja un aviso)
//   avisos                            -> pendientes y los hechos de los últimos 2 días
//   aviso          { numero, texto, prioridad } -> deja un aviso a logística (con número de pedido, con texto o con los dos)
//   aviso-hecho    { id, deshacer }
//   suelta         { pdf, contenido, referencia, order_number, prioridad, claves, espera, fecha } -> guarda una etiqueta
//                  (claves: códigos que la identifican; espera: no hay stock)
//   suelta-cambiar { id, prioridad } o { id, reponer: true } -> reponer: vuelve a salir en el próximo PDF
//   suelta-quitar  { id }
//   stock          { claves }         -> stock que queda y cuáles de esos rótulos ya salieron
//   stock-guardar  { producto, cantidad } -> cantidad null: sin límite
//   listo          { sueltas, en_pdf, ordenes, salidas } -> salieron en un PDF (sueltas: se agregaron; en_pdf: ya venían en el
//                  PDF del día; salidas: todos los rótulos, para descontar el stock)
import { db, TN } from "../_shared/tiendanube.ts";
import { CORS, datosPedido, json, pedidoPorNumero, rol, texto, tiendaId } from "../_shared/equipo.ts";
import { bajarPdf, BUCKET, leerPdf, subirPdf } from "../_shared/pdfs.ts";
import { avisoPrioridad, validarClaves, validarContenido } from "../_shared/etik-logic.ts";

const DIAS_IMPRESAS = 15; // las ya impresas se siguen mandando un tiempo: si aparecen en otro PDF, ETIK las reconoce
const VERSION_MINIMA = 3; // versión de ETIK (lib/servidor.js). Una pestaña vieja abierta duplicaría etiquetas
const ahora = () => new Date().toISOString();
const numero = (x: unknown) => Number(String(x ?? "").replace(/\D/g, "")) || null;

async function datos(storeId: number, b: any) {
  if (!(Number(b.version) >= VERSION_MINIMA)) return json({ error: "hay una versión nueva de ETIK: recargá la página con F5" }, 426);
  const s = db(), desde = new Date(Date.now() - DIAS_IMPRESAS * 864e5).toISOString();
  const [p, e, c] = await Promise.all([
    s.from("pedidos_prioridad").select("order_number,cliente_nombre,impresa_en").eq("store_id", storeId).order("creado_en", { ascending: false }).limit(1000),
    s.from("etiquetas_sueltas").select("*").eq("store_id", storeId).or(`impresa_en.is.null,impresa_en.gte.${desde}`)
      .order("impresa_en", { ascending: false, nullsFirst: true }).order("creado_en").limit(1000), // primero las que faltan imprimir
    s.from("etik_codigos").select("producto,codigo").eq("store_id", storeId),
  ]);
  if (p.error || e.error || c.error) throw p.error ?? e.error ?? c.error;
  return json({
    codigos: Object.fromEntries(c.data.map((x) => [x.producto, x.codigo])),
    prioridades: p.data,
    sueltas: e.data.map((x) => ({
      id: x.id, contenido: x.contenido, referencia: x.referencia, order_number: x.order_number, prioridad: x.prioridad, impresa_en: x.impresa_en,
      claves: x.claves, salio_sola: x.salio_sola, espera: x.espera, fecha: x.fecha ?? x.creado_en,
    })),
  });
}

async function pdfs(storeId: number, b: any) {
  const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).slice(0, 20);
  const { data, error } = await db().from("etiquetas_sueltas").select("id,etiqueta").eq("store_id", storeId).in("id", ids);
  if (error) throw error;
  return json({ pdfs: Object.fromEntries(await Promise.all(data.map(async (x) => [x.id, await bajarPdf(x.etiqueta)]))) });
}

async function contenidos(storeId: number, b: any) {
  const ordenes = [...new Set<number>((Array.isArray(b.ordenes) ? b.ordenes : []).map(Number).filter(Number.isInteger))].slice(0, 40);
  const tn = await TN.para(storeId), pedidos: Record<string, unknown> = {}, fechas: Record<string, string> = {}, cancelados: number[] = [];
  for (let i = 0; i < ordenes.length; i += 5) {
    await Promise.all(ordenes.slice(i, i + 5).map(async (n) => {
      const r: any[] = await tn.req("GET", `/orders?q=${n}&per_page=50&fields=id,number,status,created_at,products`)
        .catch((e) => { if (String(e).includes("-> 404")) return []; throw e; });
      const o = r.find((x) => Number(x.number) === n);
      if (!o) return;
      pedidos[n] = (o.products ?? []).map((p: any) => ({ name: p.name, variant_values: p.variant_values, quantity: Number(p.quantity) || 1 }));
      fechas[n] = new Date(o.created_at).toISOString(); // Tiendanube la manda con +0000, que Safari no entiende
      if (o.status === "cancelled") cancelados.push(n);
    }));
  }
  return json({ pedidos, fechas, cancelados });
}

async function stock(storeId: number, b: any) {
  const s = db(), claves = (Array.isArray(b.claves) ? b.claves : []).map(String).slice(0, 3000), salieron: string[] = [];
  const { data, error } = await s.from("etik_stock").select("producto,cantidad").eq("store_id", storeId);
  if (error) throw error;
  for (let i = 0; i < claves.length; i += 200) {
    const r = await s.from("etik_salidas").select("clave").eq("store_id", storeId).in("clave", claves.slice(i, i + 200));
    if (r.error) throw r.error;
    salieron.push(...r.data.map((x) => x.clave));
  }
  return json({ stock: Object.fromEntries(data.map((x) => [x.producto, x.cantidad])), salieron });
}

async function stockGuardar(storeId: number, b: any) {
  const producto = texto(b.producto, 120), cantidad = Number(b.cantidad);
  if (!producto) return json({ error: "Falta el producto" }, 400);
  if (b.cantidad === null) {
    const { error } = await db().from("etik_stock").delete().eq("store_id", storeId).eq("producto", producto);
    if (error) throw error;
    return json({ ok: true });
  }
  if (!Number.isInteger(cantidad) || cantidad < 0 || cantidad > 1_000_000) return json({ error: "Revisá la cantidad" }, 400);
  const { error } = await db().from("etik_stock").upsert({ store_id: storeId, producto, cantidad, actualizado_en: ahora() }, { onConflict: "store_id,producto" });
  if (error) throw error;
  return json({ ok: true });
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
  const o = await buscarPedido(storeId, n);
  if (!o) return json({ error: `No encontré el pedido #${n} en Tiendanube` }, 404);
  // Si la etiqueta ya se imprimió, no va a decir PRIORIDAD: se avisa aparte y no queda como pendiente de imprimir
  const avisado = !!b.avisar && o.impresa && !o.aviso;
  await marcarPrioridad(storeId, o, avisado);
  if (avisado) await guardarAviso(storeId, o, null, true);
  return json({ order_number: n, cliente_nombre: o.cliente_nombre, aviso: o.aviso, avisado, empaquetado: !o.aviso && !avisado && o.empaquetado });
}

type Pedido = { order_number: number; cliente_nombre: string | null; productos: string | null; aviso: string | null; empaquetado: boolean; impresa: boolean };

async function buscarPedido(storeId: number, n: number): Promise<Pedido | null> {
  const tn = await TN.para(storeId), p = await pedidoPorNumero(tn, n);
  if (!p) return null;
  const [o, salio] = await Promise.all([
    tn.req("GET", `/orders/${p.id}?fields=id,status,shipping_status`),
    db().from("etik_salidas").select("clave").eq("store_id", storeId).eq("order_number", n).limit(1),
  ]);
  if (salio.error) throw salio.error;
  const { cliente_nombre, productos } = datosPedido(p);
  // "unshipped" es empaquetado y sin despachar. Se marca al sacar el código, así que no asegura que esté impresa.
  return { order_number: n, cliente_nombre, productos, aviso: avisoPrioridad(o), empaquetado: o.shipping_status === "unshipped", impresa: salio.data.length > 0 };
}

async function marcarPrioridad(storeId: number, o: Pedido, impresa: boolean) {
  const { error } = await db().from("pedidos_prioridad").upsert(
    { store_id: storeId, order_number: o.order_number, cliente_nombre: o.cliente_nombre, impresa_en: impresa ? ahora() : null }, { onConflict: "store_id,order_number" });
  if (error) throw error;
}

/** Un solo aviso pendiente por pedido: si ya había uno, se actualiza. */
async function guardarAviso(storeId: number, o: Pedido | null, mensaje: string | null, prioridad: boolean) {
  const s = db(), datos = { cliente_nombre: o?.cliente_nombre ?? null, productos: o?.productos ?? null, texto: mensaje, prioridad, creado_en: ahora() };
  if (o) {
    const { data, error } = await s.from("etik_avisos").update(datos).eq("store_id", storeId).eq("order_number", o.order_number).is("hecho_en", null).select("id");
    if (error) throw error;
    if (data.length) return;
  }
  const { error } = await s.from("etik_avisos").insert({ store_id: storeId, order_number: o?.order_number ?? null, ...datos });
  if (error && error.code !== "23505") throw error; // 23505: lo acaba de crear otra compu
}

async function aviso(storeId: number, b: any) {
  const n = numero(b.numero), mensaje = texto(b.texto, 300);
  if (!n && !mensaje) return json({ error: "Poné un número de pedido o un mensaje" }, 400);
  const o = n ? await buscarPedido(storeId, n) : null;
  if (n && !o) return json({ error: `No encontré el pedido #${n} en Tiendanube` }, 404);
  const prioridad = !!o && b.prioridad !== false;
  // Si todavía no se imprimió, además sale primero en el PDF con PRIORIDAD escrito
  if (prioridad && o) await marcarPrioridad(storeId, o, o.impresa || o.empaquetado);
  await guardarAviso(storeId, o, mensaje, prioridad);
  return json({ ok: true, aviso: o?.aviso ?? null });
}

async function avisos(storeId: number) {
  const desde = new Date(Date.now() - 2 * 864e5).toISOString();
  const { data, error } = await db().from("etik_avisos").select("id,order_number,cliente_nombre,productos,texto,prioridad,creado_en,hecho_en")
    .eq("store_id", storeId).or(`hecho_en.is.null,hecho_en.gte.${desde}`).order("creado_en").limit(500);
  if (error) throw error;
  return json({ avisos: data });
}

async function avisoHecho(storeId: number, b: any) {
  const { data, error } = await db().from("etik_avisos").update({ hecho_en: b.deshacer ? null : ahora() }).eq("store_id", storeId).eq("id", String(b.id)).select("id").maybeSingle();
  if (error?.code === "23505") return json({ error: "Ese pedido ya tiene otro aviso pendiente" }, 409);
  if (error) throw error;
  return data ? json({ ok: true }) : json({ error: "Ese aviso ya no está" }, 404);
}

async function suelta(storeId: number, b: any) {
  const pdf = leerPdf(b.pdf);
  if (!pdf) return json({ error: "Ese archivo no es un PDF válido o pesa más de 5 MB" }, 400);
  const v = validarContenido(b.contenido);
  if (!v.contenido) return json({ error: v.error }, 400);
  const claves = validarClaves(b.claves);
  if (b.espera && claves?.flat().length) { // ya quedó en espera desde otra compu: no se guarda dos veces
    const { data } = await db().from("etiquetas_sueltas").select("id").eq("store_id", storeId).eq("claves", JSON.stringify(claves)).is("impresa_en", null).limit(1).maybeSingle();
    if (data) return json({ id: data.id });
  }
  const id = crypto.randomUUID(), etiqueta = `${storeId}/suelta-${id}.pdf`;
  await subirPdf(etiqueta, pdf);
  const { error } = await db().from("etiquetas_sueltas").insert({
    id, store_id: storeId, contenido: v.contenido, referencia: texto(b.referencia, 80), order_number: numero(b.order_number), prioridad: !!b.prioridad, etiqueta,
    claves, espera: !!b.espera, fecha: Number.isNaN(Date.parse(b.fecha)) ? null : new Date(b.fecha).toISOString(),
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
  const salidas = lista(b.salidas).flatMap((x: any) => {
    const clave = texto(x?.clave, 80), { contenido } = validarContenido(x?.contenido);
    return clave && contenido ? [{ clave, contenido, orden: numero(x?.orden) }] : [];
  });
  if (salidas.length) {
    const { error } = await db().rpc("etik_registrar_salidas", { p_store: storeId, p_salidas: salidas });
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
      case "POST datos": return await datos(storeId, b);
      case "POST pdfs": return await pdfs(storeId, b);
      case "POST stock": return await stock(storeId, b);
      case "POST stock-guardar": return await stockGuardar(storeId, b);
      case "POST contenidos": return await contenidos(storeId, b);
      case "POST productos": return await productos(storeId);
      case "POST codigos": return await codigos(storeId, b);
      case "POST prioridad": return await prioridad(storeId, b);
      case "POST avisos": return await avisos(storeId);
      case "POST aviso": return await aviso(storeId, b);
      case "POST aviso-hecho": return await avisoHecho(storeId, b);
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
