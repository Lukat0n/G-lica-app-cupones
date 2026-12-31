// Lo que comparten las pantallas del equipo (Llegadas, entregas programadas, ETIK): clave, respuestas y datos del pedido
import { db, TN } from "./tiendanube.ts";
import { telefonoAR } from "./logic.ts";

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, x-panel-key",
};
export const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });
export const texto = (x: unknown, max: number) => String(x ?? "").trim().slice(0, max) || null;

export async function rol(req: Request): Promise<"equipo" | "admin" | null> {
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

export async function tiendaId(): Promise<number> {
  const { data } = await db().from("tiendas").select("store_id").is("desinstalada_en", null).limit(1).single();
  if (!data) throw new Error("No hay tienda instalada");
  return Number(data.store_id);
}

export const CAMPOS = "id,number,created_at,contact_name,contact_phone,customer,billing_name,billing_phone,shipping_address,products";

export function datosPedido(o: any) {
  const tel = o.contact_phone || o.customer?.phone || o.shipping_address?.phone || o.billing_phone || null;
  return {
    order_id: Number(o.id),
    order_number: Number(o.number),
    cliente_nombre: texto(o.contact_name || o.customer?.name || o.billing_name, 120),
    cliente_telefono: telefonoAR(tel) ?? texto(tel, 40),
    productos: texto((o.products ?? []).map((p: any) => `${p.quantity} x ${String(p.name ?? "").split("|")[0].trim()}`).join(", "), 500),
  };
}

export async function pedidoPorNumero(tn: TN, n: number): Promise<any | null> {
  const r: any[] = await tn.req("GET", `/orders?q=${n}&per_page=50&fields=${CAMPOS}`)
    .catch((e) => { if (String(e).includes("-> 404")) return []; throw e; });
  return r.find((o) => Number(o.number) === n) ?? null;
}
