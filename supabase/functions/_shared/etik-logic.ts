// Lógica pura de ETIK (etiquetas sueltas y prioridades). Tests en tests/etik.test.ts

/** Qué va en el paquete: { "Rodillera L": 1 } */
export function validarContenido(x: unknown): { contenido?: Record<string, number>; error?: string } {
  const pares = x && typeof x === "object" && !Array.isArray(x) ? Object.entries(x) : [];
  if (!pares.length) return { error: "Elegí qué producto va en el paquete" };
  if (pares.length > 40) return { error: "Son demasiados productos para una etiqueta" };
  const contenido = new Map<string, number>();
  for (const [k, v] of pares) {
    const nombre = k.trim().slice(0, 120), n = Number(v);
    if (!nombre || !Number.isInteger(n) || n < 1 || n > 500) return { error: "Revisá el producto y la cantidad" };
    contenido.set(nombre, (contenido.get(nombre) ?? 0) + n);
  }
  return { contenido: Object.fromEntries(contenido) };
}

/** Marcar prioridad nunca se frena, pero se avisa si no parece tener sentido. */
export function avisoPrioridad(o: { status?: string; shipping_status?: string }): string | null {
  if (o.status === "cancelled") return "Ojo: ese pedido está cancelado.";
  if (/^(shipped|fulfilled|delivered)$/.test(o.shipping_status ?? "")) return "Ojo: ese pedido figura como despachado.";
  return null;
}

/** Códigos que identifican el rótulo, una lista por página. Lo que no tenga esa forma se descarta. */
export function validarClaves(x: unknown): string[][] | null {
  if (!Array.isArray(x) || !x.length || x.length > 50) return null;
  return x.map((pagina) => (Array.isArray(pagina) ? pagina : []).filter((c) => typeof c === "string" && c.length <= 64).slice(0, 20));
}
