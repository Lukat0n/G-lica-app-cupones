// Lógica pura de las entregas programadas. Tests en tests/programados.test.ts
import { diasEntre, fechaLarga } from "./logic.ts";

export type Programado = {
  id: string; order_number: number; cliente_nombre: string | null; fecha: string; etiqueta: string | null;
  impresa_en: string | null; productos?: string | null; nota?: string | null;
};

/** ¿Se puede programar? Devuelve el motivo si no. `envios`: los envíos del pedido en Tiendanube. */
export function motivoNoProgramable(o: { status?: string; payment_status?: string }, envios: any[]): string | null {
  if (o.status === "cancelled") return "Ese pedido está cancelado";
  const deCabify = envios.filter((f) => /cabify/i.test(`${f?.shipping?.carrier?.name ?? ""} ${f?.shipping?.option?.name ?? ""}`));
  if (!deCabify.length) return `Ese pedido no va por Cabify${envios[0]?.shipping?.option?.name ? ` (${envios[0].shipping.option.name})` : ""}, así que no se puede elegir el día`;
  if (deCabify.every((f) => ["DISPATCHED", "DELIVERED"].includes(String(f.status)))) return "Ese pedido ya fue despachado";
  return null;
}

export function errorFecha(fecha: string, hoy: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(Date.parse(fecha))) return "Elegí el día de entrega";
  const d = diasEntre(hoy, fecha);
  if (d < 1) return "Elegí un día a partir de mañana";
  return d > 30 ? "Se puede programar hasta 30 días" : null;
}

/**
 * Qué hacer con los rótulos al generar en ETIK.
 *  posponer: están en el PDF subido pero son para otro día
 *  hoy:      son para hoy (o quedaron atrasados) y no están en el PDF: hay que sumar el guardado
 *  enPdf:    son para hoy y ya vienen en el PDF subido
 *  otros:    todos los que quedan para otros días
 */
export function repartir(ps: Programado[], ordenes: number[], hoy: string, diaDe: (iso: string) => string) {
  const subidas = new Set(ordenes);
  const futuros = ps.filter((p) => p.fecha > hoy);
  // Una ya impresa se vuelve a incluir solo el mismo día, por si hay que generar el PDF de nuevo
  const deHoy = ps.filter((p) => p.fecha <= hoy && (!p.impresa_en || diaDe(p.impresa_en) === hoy));
  return {
    posponer: futuros.filter((p) => subidas.has(Number(p.order_number))),
    hoy: deHoy.filter((p) => !subidas.has(Number(p.order_number))),
    enPdf: deHoy.filter((p) => subidas.has(Number(p.order_number))),
    otros: futuros,
  };
}

export const textoProgramado = (nombre: string | null, pedido: number, fecha: string) =>
  `Hola${nombre ? " " + nombre.trim().split(/\s+/)[0] : ""}, te escribimos de GELICA. Dejamos programada la entrega de tu pedido #${pedido} para el ${fechaLarga(fecha)}.`;
