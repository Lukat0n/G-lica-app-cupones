// Lógica pura de "Llegadas": qué pedido es, a partir de lo que se leyó en la foto. Tests en tests/llegadas.test.ts

export type Numero = { n: number; segura: boolean };

/**
 * Busca códigos de seguimiento y números de pedido en los códigos de barras y el texto de la foto.
 * `segura`: el número está al lado de "#", "pedido", "orden"... Un número suelto puede ser cualquier otra cosa.
 */
export function pistas(texto: string, barras: string[], ultimoPedido: number): { codigos: string[]; numeros: Numero[] } {
  const codigos = new Set<string>();
  for (const x of [...barras, texto]) {
    const junto = x.toUpperCase().replace(/[^0-9A-Z]/g, "");
    for (const m of junto.matchAll(/1978[0-9A-Z]{14}/g)) codigos.add(m[0]);
  }

  const numeros = new Map<number, boolean>();
  const sumar = (s: string, segura: boolean, desde: number) => {
    const n = Number(s);
    if (n >= desde && n <= ultimoPedido + 2000) numeros.set(n, segura || !!numeros.get(n));
  };
  const viejo = Math.max(1000, ultimoPedido - 25000), reciente = Math.max(1000, ultimoPedido - 10000);
  for (const b of barras) if (/^#?\d{4,6}$/.test(b.trim())) sumar(b.replace(/\D/g, ""), true, viejo);
  for (const m of texto.matchAll(/(?:#|n[°º]|\bnro\.?|\bpedido|\borden|\bventa|\bcompra)[^\d\n]{0,12}(\d{4,6})(?!\d)/gi)) sumar(m[1], true, viejo);
  for (const m of texto.matchAll(/(?<![\d.,\-/])\d{4,6}(?![\d\-/]|[.,]\d)/g)) sumar(m[0], false, reciente);

  return {
    codigos: [...codigos].slice(0, 5),
    numeros: [...numeros].map(([n, segura]) => ({ n, segura })).sort((a, b) => Number(b.segura) - Number(a.segura)).slice(0, 8),
  };
}

/** Deja solo letras y números: "0001 97-8a" -> "0001978A" */
export const limpiarCodigo = (x: unknown) => String(x ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");

/** ¿En la foto aparece el código de esta etiqueta? (sirve para cualquier correo) */
export function apareceCodigo(codigo: string | null | undefined, texto: string, barras: string[]): boolean {
  const c = limpiarCodigo(codigo);
  return c.length >= 8 && [...barras, texto].some((x) => limpiarCodigo(x).includes(c));
}

// ---------- Venta de $0 para enviar el cambio ----------

export type Direccion = {
  calle: string; numero: string; piso: string; localidad: string; ciudad: string; provincia: string; cp: string;
};
export type Envio = { items: { variant_id: number; cantidad: number; nombre: string }[]; direccion: Direccion };

const corto = (x: unknown, max = 120) => String(x ?? "").trim().slice(0, max);

export const direccionDe = (a: any): Direccion => ({
  calle: corto(a?.address), numero: corto(a?.number, 20), piso: corto(a?.floor, 40), localidad: corto(a?.locality),
  ciudad: corto(a?.city), provincia: corto(a?.province), cp: corto(a?.zipcode, 12),
});

/** Revisa lo que mandó la pantalla. `variantes`: id -> nombre de lo que existe en la tienda. */
export function validarEnvio(e: any, variantes: Map<number, string>): { envio?: Envio; error?: string } {
  const items = (Array.isArray(e?.items) ? e.items : []).slice(0, 10).map((i: any) => ({
    variant_id: Number(i?.variant_id), cantidad: Number(i?.cantidad), nombre: variantes.get(Number(i?.variant_id)) ?? "",
  }));
  if (!items.length) return { error: "Elegí qué producto hay que enviarle" };
  if (items.some((i: any) => !i.nombre)) return { error: "Uno de los productos ya no está en la tienda" };
  if (items.some((i: any) => !Number.isInteger(i.cantidad) || i.cantidad < 1 || i.cantidad > 20)) return { error: "Revisá las cantidades" };
  const d = e?.direccion ?? {};
  const direccion: Direccion = {
    calle: corto(d.calle), numero: corto(d.numero, 20), piso: corto(d.piso, 40), localidad: corto(d.localidad),
    ciudad: corto(d.ciudad), provincia: corto(d.provincia), cp: corto(d.cp, 12),
  };
  if (!direccion.calle || !direccion.ciudad || !direccion.provincia || !direccion.cp) {
    return { error: "A la dirección le falta calle, ciudad, provincia o código postal" };
  }
  return { envio: { items, direccion } };
}

export const resumenEnvio = (e: Envio | null | undefined) => (e?.items ?? []).map((i) => `${i.cantidad} x ${i.nombre}`).join(", ");

/** Pedido para la API: orden de compra pagada, con 100% de descuento y la dirección del cliente. */
export function cuerpoVenta(e: Envio, pedido: number, contacto: { nombre: string; email: string; telefono: string | null }) {
  const partes = contacto.nombre.trim().split(/\s+/).filter(Boolean);
  const d = e.direccion;
  return {
    contact_name: partes.slice(0, -1).join(" ") || partes[0] || "Cliente",
    contact_lastname: partes.length > 1 ? partes.at(-1)! : "-",
    contact_email: contacto.email,
    ...(contacto.telefono ? { contact_phone: contacto.telefono } : {}),
    payment_status: "paid",
    products: e.items.map((i) => ({ variant_id: i.variant_id, quantity: i.cantidad })),
    discount: "100",
    discount_type: "percentage",
    note: `Cambio del pedido #${pedido}`,
    shipping: {
      cost: 0,
      shipping_address: {
        address: d.calle, number: d.numero || "S/N", floor: d.piso, locality: d.localidad, city: d.ciudad, province: d.provincia, zipcode: d.cp,
      },
    },
  };
}

export type Motivo = "no_retirado" | "no_entregado" | "cambio" | "devolucion" | "sin_definir";
export const MOTIVOS: Motivo[] = ["no_retirado", "no_entregado", "cambio", "devolucion", "sin_definir"];
export const RESOLUCIONES = ["reenviado", "cambio_enviado", "plata_devuelta", "otro"];

/** Si el correo lo marcó como devuelto ya sabemos por qué volvió; si no, lo elige el equipo. */
export function motivoDe(envio: { estado?: string; en_sucursal_desde?: string | null } | null | undefined): Motivo {
  if (envio?.estado !== "devuelto") return "sin_definir";
  return envio.en_sucursal_desde ? "no_retirado" : "no_entregado";
}

export function textoWhatsapp(motivo: Motivo, nombre: string | null, pedido: number, esperada = false): string {
  const hola = `Hola${nombre ? " " + nombre.trim().split(/\s+/)[0] : ""}, te escribimos de GELICA.`;
  if (esperada) return `${hola} Por ${motivo === "cambio" ? "el cambio" : "la devolución"} de tu pedido #${pedido}: ¿ya pudiste despachar el paquete?`;
  switch (motivo) {
    case "no_retirado":
      return `${hola} Tu pedido #${pedido} volvió a nuestro depósito porque se cumplió el plazo para retirarlo en la sucursal. ¿Querés que veamos cómo hacértelo llegar?`;
    case "no_entregado":
      return `${hola} Tu pedido #${pedido} volvió a nuestro depósito porque el correo no pudo entregarlo. ¿Querés que veamos cómo hacértelo llegar?`;
    case "cambio":
      return `${hola} Ya nos llegó el paquete de tu pedido #${pedido} para el cambio. Te escribimos para coordinarlo.`;
    case "devolucion":
      return `${hola} Ya nos llegó el paquete de tu pedido #${pedido} por la devolución. Te escribimos para contarte cómo sigue.`;
    default:
      return `${hola} Nos llegó un paquete de tu pedido #${pedido}. ¿Nos contás si es por un cambio o una devolución?`;
  }
}
