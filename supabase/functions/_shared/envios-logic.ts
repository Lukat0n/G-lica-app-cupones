// Lógica pura de los avisos de envío (sin red ni base de datos). Se testea en tests/envios.test.ts
import { diasEntre, fechaLarga, sumarDias } from "./logic.ts";

export type EventoTN = { status: string; happened_at?: string | null; created_at?: string | null };
export type TipoAviso = "visita_fallida" | "en_sucursal" | "quedan_dias" | "ultimo_dia";

export type Situacion = {
  estado: "en_camino" | "en_reparto" | "visita_fallida" | "en_sucursal" | "entregado" | "devuelto";
  fallido_en: string | null;        // "2026-12-15T09:49" (hora argentina)
  en_sucursal_desde: string | null;
  devuelto_en: string | null;
};

const TZ = "America/Argentina/Buenos_Aires";

/** Momento actual en Argentina como "YYYY-MM-DDTHH:MM". */
export function ahoraAR(now: Date = new Date()): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Envío Nube manda happened_at con "+00:00" pero la hora ya es la argentina (si no, habría entregas a las 5 AM). */
export function momentoLocal(e: EventoTN): string {
  if (e.happened_at) return e.happened_at.slice(0, 16);
  return e.created_at ? ahoraAR(new Date(e.created_at)) : "";
}

/** Resume los movimientos de un envío en su situación actual. */
export function situacion(eventos: EventoTN[], estadoEnvio: string, esDomicilio: boolean): Situacion {
  const evs = eventos.map((e) => ({ s: e.status, t: momentoLocal(e) })).filter((e) => e.t).sort((a, b) => a.t.localeCompare(b.t));
  const primero = (s: string) => evs.find((e) => e.s === s)?.t ?? null;
  const ultimo = (s: string) => evs.filter((e) => e.s === s).at(-1)?.t ?? null;

  const devuelto_en = primero("returned_to_sender");
  // Si figura dos veces, vale la primera: el plazo más corto es el seguro para el cliente.
  const en_sucursal_desde = primero("ready_for_pickup");
  // En los retiros en sucursal, "failed" solo aparece cuando el paquete se vuelve: no hubo visita.
  const fallido_en = esDomicilio ? ultimo("delivery_attempt_failed") : null;
  const reparto = ultimo("out_for_delivery");
  const base = { fallido_en, en_sucursal_desde, devuelto_en };

  if (estadoEnvio === "DELIVERED" || primero("delivered")) return { estado: "entregado", ...base };
  if (devuelto_en) return { estado: "devuelto", ...base };
  if (en_sucursal_desde) return { estado: "en_sucursal", ...base };
  if (fallido_en && (!reparto || reparto <= fallido_en)) return { estado: "visita_fallida", ...base };
  if (reparto) return { estado: "en_reparto", ...base };
  return { estado: "en_camino", ...base };
}

// ---------- Días hábiles ----------

export function esHabil(fecha: string, feriados: Set<string>): boolean {
  const d = new Date(fecha + "T12:00:00Z").getUTCDay();
  return d !== 0 && d !== 6 && !feriados.has(fecha);
}

/** Fecha que resulta de contar `n` días hábiles después de `fecha`. */
export function sumarHabiles(fecha: string, n: number, feriados: Set<string>): string {
  let f = fecha;
  for (let q = n; q > 0;) {
    f = sumarDias(f, 1);
    if (esHabil(f, feriados)) q--;
  }
  return f;
}

/** Días hábiles que quedan después de hoy, contando el del vencimiento. El último día da 0. */
export function habilesHasta(hoy: string, vence: string, feriados: Set<string>): number {
  let n = 0;
  for (let f = hoy; f < vence;) {
    f = sumarDias(f, 1);
    if (esHabil(f, feriados)) n++;
  }
  return n;
}

// ---------- Qué aviso toca ----------

export type Aviso = { tipo: TipoAviso; vence: string | null; quedan: number | null };

/**
 * Devuelve como máximo UN aviso por revisión:
 *  - visita_fallida: solo si pasó hace menos de 36 h y el paquete no se movió después
 *  - en_sucursal:    apenas llega
 *  - quedan_dias:    cuando faltan 3 días hábiles
 *  - ultimo_dia:     el día que vence
 * `enviados`: tipo -> fecha en que se mandó.
 */
export function avisoQueToca(
  s: Situacion, ahora: string, feriados: Set<string>, enviados: Map<string, string>, diasSucursal = 5,
): Aviso | null {
  const hoy = ahora.slice(0, 10);

  if (s.estado === "visita_fallida" && s.fallido_en) {
    if (enviados.has("visita_fallida")) return null;
    const horas = (Date.parse(ahora + "Z") - Date.parse(s.fallido_en + "Z")) / 3_600_000;
    return horas <= 36 ? { tipo: "visita_fallida", vence: null, quedan: null } : null;
  }

  if (s.estado === "en_sucursal" && s.en_sucursal_desde) {
    const vence = sumarHabiles(s.en_sucursal_desde.slice(0, 10), diasSucursal, feriados);
    if (hoy > vence) return null;
    if (hoy === vence) return enviados.has("ultimo_dia") ? null : { tipo: "ultimo_dia", vence, quedan: 0 };
    const quedan = habilesHasta(hoy, vence, feriados);
    const llegada = enviados.get("en_sucursal");
    if (!llegada) return { tipo: "en_sucursal", vence, quedan };
    if (!enviados.has("quedan_dias") && esHabil(hoy, feriados) && quedan >= 2 && quedan <= 3 && diasEntre(llegada, hoy) >= 2) {
      return { tipo: "quedan_dias", vence, quedan };
    }
  }
  return null;
}

/** Los WhatsApp salen solo entre las 9 y las 21 h. */
export const horarioPermitido = (ahora: string) => {
  const h = Number(ahora.slice(11, 13));
  return h >= 9 && h < 21;
};

// ---------- Sucursal ----------

const DIAS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"];
const DIAS_ES = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];
const hora = (h: string) => {
  const hh = String(Number(h.slice(0, 2))), mm = h.slice(-2);
  return mm === "00" ? hh : `${hh}:${mm}`;
};

/** [{day:"MONDAY",start:"0900",end:"1300"}...] -> "lunes a viernes de 9 a 13 y de 17:30 a 20:30" */
export function horariosTxt(hs: { day: string; start: string; end: string }[] | null | undefined): string {
  if (!Array.isArray(hs)) return "";
  const porDia = DIAS.map((d) =>
    hs.filter((h) => h.day === d && h.start && h.end).sort((a, b) => a.start.localeCompare(b.start))
      .map((h) => `de ${hora(h.start)} a ${hora(h.end)}`).join(" y "));
  const grupos: string[] = [];
  for (let i = 0; i < 7;) {
    if (!porDia[i]) { i++; continue; }
    let j = i;
    while (j + 1 < 7 && porDia[j + 1] === porDia[i]) j++;
    grupos.push(`${i === j ? DIAS_ES[i] : `${DIAS_ES[i]} ${j === i + 1 ? "y" : "a"} ${DIAS_ES[j]}`} ${porDia[i]}`);
    i = j + 1;
  }
  return grupos.join(", ");
}

/** Nombre, dirección y horario de la sucursal que eligió el cliente ("" si el envío era a domicilio). */
export function sucursalTxt(pd: any): string {
  if (!pd?.name) return "";
  const nombre = String(pd.name).replace(/^.*?a sucursal\s*-\s*/i, "").trim();
  const a = pd.address ?? {};
  const calle = [a.street, a.number].filter(Boolean).join(" ");
  const lugar = [nombre, calle, a.city || a.locality].filter(Boolean).join(", ");
  const h = horariosTxt(pd.pickup_hours);
  return h ? `${lugar} (${h})` : lugar;
}

// ---------- Textos ----------

export const TEL_CORREO = "0810-777-7787";
export const SIN_SUCURSAL = "la sucursal que figura en el seguimiento";

export type DatosAviso = { nombre: string | null; pedido: number; sucursal: string; codigo: string };

/** Variables de cada plantilla de WhatsApp, en el orden de docs/plantillas-whatsapp-envios.md */
export function parametros(a: Aviso, d: DatosAviso): string[] {
  const nombre = d.nombre || "buen día", pedido = String(d.pedido), suc = d.sucursal || SIN_SUCURSAL;
  switch (a.tipo) {
    case "visita_fallida": return [nombre, pedido, d.codigo];
    case "en_sucursal": return [nombre, pedido, suc, fechaLarga(a.vence!), d.codigo];
    case "quedan_dias": return [nombre, String(a.quedan), pedido, suc, fechaLarga(a.vence!), d.codigo];
    case "ultimo_dia": return [nombre, pedido, suc, d.codigo];
  }
}

/** Texto para mandar a mano desde el mail diario (botón de WhatsApp). */
export function textoManual(s: Situacion, d: DatosAviso & { url: string }, vence: string | null, hoy: string): string {
  const hola = d.nombre ? `Hola ${d.nombre}` : "Hola";
  const consultas = `Por consultas sobre la entrega, Correo Argentino atiende en el ${TEL_CORREO} con el código ${d.codigo}. Seguimiento: ${d.url}`;
  if (s.estado === "en_sucursal") {
    const plazo = !vence || hoy > vence
      ? "El plazo para retirarlo ya se cumplió, así que confirmá en el seguimiento si todavía está ahí."
      : hoy === vence ? "Hoy es el último día para retirarlo." : `Tenés tiempo hasta el ${fechaLarga(vence)}.`;
    return `${hola}, tu pedido #${d.pedido} de GELICA está para retirar en Correo Argentino: ${d.sucursal || SIN_SUCURSAL}. ${plazo} Llevá tu DNI. ${consultas}`;
  }
  return `${hola}, Correo Argentino nos informó que pasó a entregar tu pedido #${d.pedido} de GELICA y no pudo entregarlo. Puede volver a pasar o dejarlo en una sucursal cercana. ${consultas}`;
}
