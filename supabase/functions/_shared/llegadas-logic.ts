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

export type Motivo = "no_retirado" | "no_entregado" | "cambio" | "devolucion" | "sin_definir";
export const MOTIVOS: Motivo[] = ["no_retirado", "no_entregado", "cambio", "devolucion", "sin_definir"];
export const RESOLUCIONES = ["reenviado", "cambio_enviado", "plata_devuelta", "otro"];

/** Si el correo lo marcó como devuelto ya sabemos por qué volvió; si no, lo elige el equipo. */
export function motivoDe(envio: { estado?: string; en_sucursal_desde?: string | null } | null | undefined): Motivo {
  if (envio?.estado !== "devuelto") return "sin_definir";
  return envio.en_sucursal_desde ? "no_retirado" : "no_entregado";
}

export function textoWhatsapp(motivo: Motivo, nombre: string | null, pedido: number): string {
  const hola = `Hola${nombre ? " " + nombre.trim().split(/\s+/)[0] : ""}, te escribimos de GELICA.`;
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
