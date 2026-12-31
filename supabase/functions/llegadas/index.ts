// Llegadas: paquetes que vuelven al depósito. La usa la página panel/llegadas.html
// Todas las rutas piden el header x-panel-key con la clave del equipo (o la del panel de cupones).
//   POST /llegadas/clave       -> crea o cambia la clave del equipo (solo con la clave del panel de cupones)
//   GET  /llegadas/lista       -> ?estado=pendiente|resuelta&q=
//   GET  /llegadas/por-llegar  -> los cambios y devoluciones esperados + lo que el correo marcó como devuelto
//   POST /llegadas/esperar     -> { numero, motivo, nota, codigo, avisar_a, por } -> añade un cambio o devolución por llegar
//   GET  /llegadas/productos   -> productos y talles para elegir qué enviar
//   POST /llegadas/pedido      -> { numero } -> cliente y dirección del pedido original
//   POST /llegadas/venta       -> { id } -> crea la venta de $0 con lo que hay que enviar
//   POST /llegadas/quitar      -> { id } -> saca un esperado
//   POST /llegadas/buscar      -> { texto, barras, numero } -> pedidos posibles
//   POST /llegadas/guardar     -> { foto, order_id, por }   -> registra la llegada (o suma la foto si ya estaba)
//   POST /llegadas/editar      -> { id, motivo, nota, estado, resolucion, order_id, por }
import { db, env, TN } from "../_shared/tiendanube.ts";
import { telefonoAR } from "../_shared/logic.ts";
import { mandarMail, marcoMail } from "../_shared/mail.ts";
import { nombreCorto } from "../_shared/recomendar.ts";
import {
  apareceCodigo, cuerpoVenta, direccionDe, type Envio, limpiarCodigo, type Motivo, motivoDe, MOTIVOS, pistas, resumenEnvio, RESOLUCIONES,
  textoWhatsapp, validarEnvio,
} from "../_shared/llegadas-logic.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, x-panel-key",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const BUCKET = "llegadas";
const texto = (x: unknown, max: number) => String(x ?? "").trim().slice(0, max) || null;

async function rol(req: Request): Promise<"equipo" | "admin" | null> {
  const clave = req.headers.get("x-panel-key") ?? "";
  if (clave.length >= 6) {
    const { data } = await db().from("secretos_internos").select("nombre,valor").in("nombre", ["panel", "llegadas"]);
    const hit = (data ?? []).filter((x) => x.valor === clave).map((x) => x.nombre);
    if (hit.includes("panel")) return "admin";
    if (hit.includes("llegadas")) return "equipo";
  }
  await new Promise((ok) => setTimeout(ok, 500)); // frena a quien prueba claves
  return null;
}

async function tiendaId(): Promise<number> {
  const { data } = await db().from("tiendas").select("store_id").is("desinstalada_en", null).limit(1).single();
  if (!data) throw new Error("No hay tienda instalada");
  return Number(data.store_id);
}

const CAMPOS = "id,number,created_at,contact_name,contact_phone,customer,billing_name,billing_phone,shipping_address,products";

function datosPedido(o: any) {
  const tel = o.contact_phone || o.customer?.phone || o.shipping_address?.phone || o.billing_phone || null;
  return {
    order_id: Number(o.id),
    order_number: Number(o.number),
    cliente_nombre: texto(o.contact_name || o.customer?.name || o.billing_name, 120),
    cliente_telefono: telefonoAR(tel) ?? texto(tel, 40),
    productos: texto((o.products ?? []).map((p: any) => `${p.quantity} x ${String(p.name ?? "").split("|")[0].trim()}`).join(", "), 500),
  };
}

async function pedidoPorNumero(tn: TN, n: number): Promise<any | null> {
  const r: any[] = await tn.req("GET", `/orders?q=${n}&per_page=50&fields=${CAMPOS}`)
    .catch((e) => { if (String(e).includes("-> 404")) return []; throw e; });
  return r.find((o) => Number(o.number) === n) ?? null;
}

const envioDe = async (storeId: number, orderId: number) =>
  (await db().from("envios").select("estado,en_sucursal_desde").eq("store_id", storeId).eq("order_id", orderId)
    .order("devuelto_en", { ascending: false, nullsFirst: false }).limit(1).maybeSingle()).data;

/** Pedidos posibles para lo que se leyó. `segura` = se puede guardar sin preguntar. */
async function buscar(storeId: number, b: any) {
  const s = db(), tn = await TN.para(storeId);
  const manual = Number(String(b.numero ?? "").replace(/\D/g, ""));
  if (manual) {
    const o = await pedidoPorNumero(tn, manual);
    return o ? [{ ...datosPedido(o), segura: true }] : [];
  }
  const { data: ult } = await s.from("cupones").select("order_number").eq("store_id", storeId)
    .order("order_number", { ascending: false }).limit(1).maybeSingle();
  const barras = (Array.isArray(b.barras) ? b.barras : []).map((x: unknown) => String(x).slice(0, 200)).slice(0, 10);
  const leido = String(b.texto ?? "").slice(0, 8000);
  const p = pistas(leido, barras, Number(ult?.order_number ?? 40000));
  const porId = (ids: number[]) => Promise.all(ids.map(async (id) =>
    ({ ...datosPedido(await tn.req("GET", `/orders/${id}?fields=${CAMPOS}`)), segura: true })));

  const { data: esperadas, error } = await s.from("llegadas").select("order_id,order_number,codigo")
    .eq("store_id", storeId).eq("estado", "esperada").limit(1000);
  if (error) throw error;
  const porEtiqueta = (esperadas ?? []).filter((e) => apareceCodigo(e.codigo, leido, barras)).map((e) => Number(e.order_id));
  if (porEtiqueta.length) return await porId(porEtiqueta);

  if (p.codigos.length) {
    const { data } = await s.from("envios").select("order_id").eq("store_id", storeId).in("codigo", p.codigos);
    const ids = [...new Set((data ?? []).map((e) => Number(e.order_id)))];
    if (ids.length) return await porId(ids);
  }
  if (!p.numeros.length) return [];
  // Un número suelto que coincide con algo que esperamos o que el correo está devolviendo también es seguro
  const { data: dev } = await s.from("envios").select("order_number").eq("store_id", storeId).eq("estado", "devuelto")
    .in("order_number", p.numeros.map((x) => x.n));
  const enCamino = new Set([...(dev ?? []), ...(esperadas ?? [])].map((e) => Number(e.order_number)));
  const out: any[] = [];
  for (const x of p.numeros) {
    const o = await pedidoPorNumero(tn, x.n);
    if (o) out.push({ ...datosPedido(o), segura: x.segura || enCamino.has(x.n) });
  }
  return out;
}

/** Productos publicados, una entrada por talle. */
async function variantes(tn: TN): Promise<{ id: number; nombre: string }[]> {
  const ps: any[] = await tn.req("GET", "/products?published=true&per_page=200&fields=id,name,variants");
  return ps.flatMap((p) => (p.variants ?? []).map((v: any) => ({
    id: Number(v.id),
    nombre: [nombreCorto(String(p.name?.es ?? Object.values(p.name ?? {})[0] ?? "")),
      ...(v.values ?? []).map((x: any) => x?.es ?? Object.values(x ?? {})[0])].filter(Boolean).join(", "),
  }))).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

/** Crea en Tiendanube la venta de $0 con lo que hay que enviar. Nunca crea dos para la misma llegada. */
async function crearVenta(storeId: number, id: string): Promise<{ numero?: number; error?: string }> {
  const s = db();
  const { data: l, error } = await s.from("llegadas").update({ venta_estado: "creando", venta_detalle: null })
    .eq("store_id", storeId).eq("id", id).eq("estado", "pendiente").in("venta_estado", ["pendiente", "error"]).select("*").maybeSingle();
  if (error) throw error;
  if (!l) return { error: "Esta venta ya se creó o se está creando" };
  const tn = await TN.para(storeId);
  let borrador: number | null = null, confirmando = false;
  try {
    const o = await tn.req("GET", `/orders/${l.order_id}?fields=id,contact_name,contact_email,contact_phone,customer`);
    const email = o.contact_email || o.customer?.email;
    if (!email) throw new Error("El pedido original no tiene mail");
    const d = await tn.req("POST", "/draft_orders", cuerpoVenta(l.envio as Envio, l.order_number, {
      nombre: o.contact_name || o.customer?.name || l.cliente_nombre || "", email, telefono: o.contact_phone || o.customer?.phone || null,
    }));
    borrador = Number(d.id);
    if (Number(d.total) !== 0) throw new Error(`Tiendanube la calculó en $${d.total} en vez de $0`);
    confirmando = true;
    const v = await tn.req("POST", `/draft_orders/${borrador}/confirm`);
    await s.from("llegadas").update({ venta_estado: "creada", venta_id: Number(v.id), venta_numero: Number(v.number) || null }).eq("id", l.id);
    return { numero: Number(v.number) || undefined };
  } catch (e) {
    console.error("venta de cambio", l.order_number, e);
    if (borrador && !confirmando) await tn.req("DELETE", `/draft_orders/${borrador}`).catch(() => {});
    const detalle = confirmando
      ? "Tiendanube no confirmó la venta. Fijate en Ventas si quedó creada antes de reintentar."
      : `No se pudo crear la venta: ${String((e as Error).message).slice(0, 200)}`;
    await s.from("llegadas").update({ venta_estado: "error", venta_detalle: detalle }).eq("id", l.id);
    return { error: detalle };
  }
}

const esc = (x: unknown) => String(x ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const linkWa = (l: any, esperada = false) => /^549\d{10}$/.test(l.cliente_telefono ?? "")
  ? `https://wa.me/${l.cliente_telefono}?text=${encodeURIComponent(textoWhatsapp(l.motivo as Motivo, l.cliente_nombre, l.order_number, esperada))}` : null;

/** Mail a quien estaba esperando el paquete. Devuelve si se pudo mandar. */
async function avisar(l: any): Promise<boolean> {
  if (!l.avisar_a) return false;
  const que = l.motivo === "devolucion" ? "la devolución" : "el cambio";
  const wa = linkWa(l), app = env("LLEGADAS_URL", true) || "https://gelicaappcupones.vercel.app/llegadas.html";
  const link = (href: string, t: string) => `<a href="${esc(href)}" style="color:#14708F;font-weight:600">${t}</a>`;
  const parrafos = [
    `<b style="color:#1D2730">${esc(l.cliente_nombre)}</b><br>${esc(l.productos)}`,
    ...(l.envio ? [`<b style="color:#1D2730">Para enviarle:</b> ${esc(resumenEnvio(l.envio))}<br>${
      l.venta_estado === "creada" ? `Venta #${esc(l.venta_numero)} creada por $0. Falta comprar la etiqueta en Envío Nube.`
      : l.venta_estado === "error" ? esc(l.venta_detalle) : "Creá la venta de $0 desde Llegadas."}`] : []),
    ...(l.nota ? [`<b style="color:#1D2730">Anotaste:</b> ${esc(l.nota)}`] : []),
    `Lo recibió ${esc(l.cargado_por || "el depósito")}.`,
    [wa ? link(wa, "Escribirle por WhatsApp") : "", link(app, "Ver la foto en Llegadas")].filter(Boolean).join(" &nbsp;·&nbsp; "),
  ];
  try {
    await mandarMail(l.avisar_a, `Llegó ${que} del pedido #${l.order_number}`,
      marcoMail("LLEGADAS", `Llegó ${que} del #${l.order_number}`, parrafos, "www.gelica.com.ar"),
      parrafos.map((p) => p.replace(/<br>/g, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ")).join("\n\n"));
    await db().from("llegadas").update({ avisado_en: new Date().toISOString() }).eq("id", l.id);
    return true;
  } catch (e) {
    console.error("aviso de llegada", l.order_number, e);
    return false;
  }
}

/** Si el pedido ya tiene un registro abierto, le suma las fotos (y si se lo esperaba, avisa). Si no, devuelve null. */
async function sumarAlAbierto(storeId: number, orderId: number, fotos: string[], por: string | null) {
  const s = db();
  const { data: ya, error } = await s.from("llegadas").select("*").eq("store_id", storeId).eq("order_id", orderId)
    .in("estado", ["esperada", "pendiente"]).maybeSingle();
  if (error) throw error;
  if (!ya) return null;
  const esperada = ya.estado === "esperada";
  const cambios = esperada
    ? { fotos: [...ya.fotos, ...fotos], estado: "pendiente", llego_en: new Date().toISOString(), cargado_por: por }
    : { fotos: [...ya.fotos, ...fotos] };
  // El filtro por estado evita avisar dos veces si se cargan dos fotos a la vez
  const { data: l, error: e2 } = await s.from("llegadas").update(cambios).eq("id", ya.id).eq("estado", ya.estado).select("*").maybeSingle();
  if (e2) throw e2;
  if (!l) return await sumarAlAbierto(storeId, orderId, fotos, por);
  if (esperada && l.venta_estado === "pendiente") {
    const { data: cfg } = await s.from("configuracion").select("llegadas_venta_auto").eq("store_id", storeId).maybeSingle();
    if (cfg?.llegadas_venta_auto) {
      const v = await crearVenta(storeId, l.id);
      Object.assign(l, v.error ? { venta_estado: "error", venta_detalle: v.error } : { venta_estado: "creada", venta_numero: v.numero });
    }
  }
  return {
    id: l.id, order_number: l.order_number, repetida: !esperada, esperada, motivo: l.motivo, nota: l.nota,
    enviar: resumenEnvio(l.envio), venta_numero: l.venta_numero ?? null,
    avisado: esperada ? await avisar(l) : null,
  };
}

async function guardar(storeId: number, b: any) {
  const s = db();
  const bytes = Uint8Array.from(atob(String(b.foto ?? "").replace(/^data:image\/jpeg;base64,/, "")), (c) => c.charCodeAt(0));
  if (bytes.length < 1000 || bytes.length > 5_000_000 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return json({ error: "La foto no se pudo leer" }, 400);
  const por = texto(b.por, 40);

  let fila: Record<string, unknown> = { store_id: storeId, cargado_por: por, llego_en: new Date().toISOString() };
  if (b.order_id) {
    const o = await (await TN.para(storeId)).req("GET", `/orders/${Number(b.order_id)}?fields=${CAMPOS}`);
    fila = { ...fila, ...datosPedido(o), motivo: motivoDe(await envioDe(storeId, Number(o.id))) };
  }
  const path = `${storeId}/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.jpg`;
  const { error: eFoto } = await s.storage.from(BUCKET).upload(path, bytes, { contentType: "image/jpeg" });
  if (eFoto) throw eFoto;

  const ya = fila.order_id ? await sumarAlAbierto(storeId, Number(fila.order_id), [path], por) : null;
  if (ya) return json(ya);
  const { data, error } = await s.from("llegadas").insert({ ...fila, fotos: [path] }).select("id,order_number,motivo").single();
  if (error?.code === "23505") return json(await sumarAlAbierto(storeId, Number(fila.order_id), [path], por)); // la cargaron a la vez
  if (error) throw error;
  return json({ ...data, repetida: false, esperada: false });
}

/** Añade un cambio o devolución que todavía no llegó. */
async function esperar(storeId: number, b: any) {
  const s = db();
  if (!["cambio", "devolucion"].includes(b.motivo)) return json({ error: "Elegí si es cambio o devolución" }, 400);
  const mail = texto(b.avisar_a, 120);
  if (!mail || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(mail)) return json({ error: "Revisá el mail para el aviso" }, 400);
  const codigo = limpiarCodigo(b.codigo).slice(0, 60) || null;
  if (codigo && codigo.length < 8) return json({ error: "El código de la etiqueta parece incompleto" }, 400);
  const numero = Number(String(b.numero ?? "").replace(/\D/g, ""));
  const tn = await TN.para(storeId);
  const o = numero ? await pedidoPorNumero(tn, numero) : null;
  if (!o) return json({ error: "No encontré ese pedido en Tiendanube" }, 404);
  let envio: Envio | null = null;
  if (b.motivo === "cambio" && b.envio) {
    const v = validarEnvio(b.envio, new Map((await variantes(tn)).map((x) => [x.id, x.nombre])));
    if (!v.envio) return json({ error: v.error }, 400);
    envio = v.envio;
  }
  const { data, error } = await s.from("llegadas").insert({
    store_id: storeId, ...datosPedido(o), motivo: b.motivo, estado: "esperada", nota: texto(b.nota, 500), codigo,
    envio, venta_estado: envio ? "pendiente" : null, avisar_a: mail, esperado_por: texto(b.por, 40), esperado_en: new Date().toISOString(),
  }).select("id,order_number,cliente_nombre").single();
  if (error?.code === "23505") {
    const { data: ya } = await s.from("llegadas").select("estado").eq("store_id", storeId).eq("order_id", Number(o.id))
      .in("estado", ["esperada", "pendiente"]).maybeSingle();
    return json({ error: ya?.estado === "pendiente" ? `El #${numero} ya llegó: está en Llegaron` : `El #${numero} ya está en Por llegar` }, 409);
  }
  if (error) throw error;
  return json(data);
}

async function quitar(storeId: number, b: any) {
  const { data, error } = await db().from("llegadas").delete().eq("store_id", storeId).eq("id", String(b.id)).eq("estado", "esperada")
    .select("id").maybeSingle();
  if (error) throw error;
  return data ? json({ ok: true }) : json({ error: "Ya no está en Por llegar" }, 404);
}

async function lista(storeId: number, url: URL) {
  const s = db();
  const estado = url.searchParams.get("estado") === "resuelta" ? "resuelta" : "pendiente";
  const q = (url.searchParams.get("q") ?? "").trim();
  let c = s.from("llegadas").select("*", { count: "exact" }).eq("store_id", storeId).neq("estado", "esperada")
    .order("llego_en", { ascending: false }).limit(200);
  // Al buscar se mira todo, pendiente o resuelto
  if (/^#?\d+$/.test(q)) c = c.eq("order_number", Number(q.replace("#", "")));
  else if (q) c = c.ilike("cliente_nombre", `%${q.replace(/[%_\\]/g, "")}%`);
  else c = c.eq("estado", estado);
  const { data, error, count } = await c;
  if (error) throw error;
  const paths = (data ?? []).flatMap((l) => l.fotos);
  const { data: firmadas } = paths.length ? await s.storage.from(BUCKET).createSignedUrls(paths, 3600) : { data: [] };
  const urls = new Map((firmadas ?? []).map((f) => [f.path, f.signedUrl]));
  return json({
    total: count ?? 0,
    llegadas: (data ?? []).map((l) => ({
      ...l, fotos: l.fotos.map((p: string) => urls.get(p)).filter(Boolean),
      enviar: resumenEnvio(l.envio), whatsapp: linkWa(l),
    })),
  });
}

async function porLlegar(storeId: number) {
  const s = db();
  const [{ data: dev, error }, { data: ya, error: e2 }, { data: esp, error: e3 }] = await Promise.all([
    s.from("envios").select("order_id,order_number,cliente_nombre,devuelto_en,en_sucursal_desde,estado,url").eq("store_id", storeId)
      .eq("estado", "devuelto").order("devuelto_en", { ascending: false }).limit(500),
    s.from("llegadas").select("order_id").eq("store_id", storeId).not("order_id", "is", null)
      .gte("creado_en", new Date(Date.now() - 90 * 86_400_000).toISOString()).limit(1000),
    s.from("llegadas").select("id,order_number,cliente_nombre,cliente_telefono,productos,motivo,nota,codigo,envio,avisar_a,esperado_por,esperado_en")
      .eq("store_id", storeId).eq("estado", "esperada").order("esperado_en").limit(500),
  ]);
  if (error || e2 || e3) throw error ?? e2 ?? e3;
  const llegaron = new Set((ya ?? []).map((l) => Number(l.order_id)));
  return json({
    esperadas: (esp ?? []).map((l) => ({ ...l, enviar: resumenEnvio(l.envio), whatsapp: linkWa(l, true) })),
    envios: (dev ?? []).filter((e) => !llegaron.has(Number(e.order_id)))
      .map((e) => ({ order_number: e.order_number, cliente_nombre: e.cliente_nombre, devuelto_en: e.devuelto_en, url: e.url, motivo: motivoDe(e) })),
  });
}

async function editar(storeId: number, b: any) {
  const s = db();
  const cambios: Record<string, unknown> = {};
  if (b.motivo !== undefined) {
    if (!MOTIVOS.includes(b.motivo)) return json({ error: "Motivo inválido" }, 400);
    cambios.motivo = b.motivo;
  }
  if (b.nota !== undefined) cambios.nota = texto(b.nota, 500);
  if (b.estado === "resuelta") {
    if (!RESOLUCIONES.includes(b.resolucion)) return json({ error: "Elegí cómo se resolvió" }, 400);
    Object.assign(cambios, { estado: "resuelta", resolucion: b.resolucion, resuelto_por: texto(b.por, 40), resuelto_en: new Date().toISOString() });
  } else if (b.estado === "pendiente") {
    Object.assign(cambios, { estado: "pendiente", resolucion: null, resuelto_por: null, resuelto_en: null });
  }
  if (b.order_id) {
    // Foto sin identificar: si ese pedido ya tiene un registro abierto, la foto pasa ahí
    const { data: suelta } = await s.from("llegadas").select("id,fotos,cargado_por").eq("store_id", storeId).eq("id", String(b.id)).is("order_id", null).maybeSingle();
    if (!suelta) return json({ error: "Esa foto ya tiene un pedido asignado" }, 409);
    const ya = await sumarAlAbierto(storeId, Number(b.order_id), suelta.fotos, suelta.cargado_por);
    if (ya) {
      const { error } = await s.from("llegadas").delete().eq("id", suelta.id);
      if (error) throw error;
      return json({ ok: true, ...ya });
    }
    const o = await (await TN.para(storeId)).req("GET", `/orders/${Number(b.order_id)}?fields=${CAMPOS}`);
    Object.assign(cambios, datosPedido(o), { motivo: motivoDe(await envioDe(storeId, Number(o.id))) });
  }
  if (!Object.keys(cambios).length) return json({ error: "Nada para cambiar" }, 400);
  const { data, error } = await s.from("llegadas").update(cambios).eq("store_id", storeId).eq("id", String(b.id)).neq("estado", "esperada").select("id").maybeSingle();
  if (error?.code === "23505") return json({ error: "Ese pedido ya tiene otra llegada abierta" }, 409);
  if (error) throw error;
  return data ? json({ ok: true }) : json({ error: "No existe" }, 404);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const url = new URL(req.url);
  const ruta = `${req.method} ${url.pathname.split("/").filter(Boolean).pop()}`;
  try {
    const quien = await rol(req);
    if (!quien) return json({ error: "Clave incorrecta" }, 401);
    const b = req.method === "POST" ? await req.json().catch(() => ({})) : {};

    if (ruta === "POST clave") {
      if (quien !== "admin") return json({ error: "Hace falta la clave del panel de cupones" }, 403);
      const nueva = String(b.nueva ?? "").trim();
      if (nueva.length < 8) return json({ error: "La clave tiene que tener al menos 8 caracteres" }, 400);
      if (nueva === req.headers.get("x-panel-key")) return json({ error: "Usá una distinta a la del panel de cupones" }, 400);
      const { error } = await db().from("secretos_internos").upsert({ nombre: "llegadas", valor: nueva });
      if (error) throw error;
      return json({ ok: true });
    }
    const storeId = await tiendaId();
    switch (ruta) {
      case "GET lista": return await lista(storeId, url);
      case "GET por-llegar": return await porLlegar(storeId);
      case "POST buscar": return json({ pedidos: await buscar(storeId, b) });
      case "POST guardar": return await guardar(storeId, b);
      case "GET productos": return json({ productos: await variantes(await TN.para(storeId)) });
      case "POST pedido": {
        const n = Number(String(b.numero ?? "").replace(/\D/g, ""));
        const o = n ? await pedidoPorNumero(await TN.para(storeId), n) : null;
        return o ? json({ ...datosPedido(o), direccion: direccionDe(o.shipping_address) }) : json({ error: "No encontré ese pedido en Tiendanube" }, 404);
      }
      case "POST venta": {
        const v = await crearVenta(storeId, String(b.id));
        return v.error ? json(v, 409) : json(v);
      }
      case "POST esperar": return await esperar(storeId, b);
      case "POST quitar": return await quitar(storeId, b);
      case "POST editar": return await editar(storeId, b);
    }
    return json({ error: "No existe" }, 404);
  } catch (e) {
    console.error("llegadas", ruta, e);
    return json({ error: "Algo falló. Probá de nuevo." }, 500);
  }
});
