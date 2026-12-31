// deno test -A tests/programados.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { errorFecha, motivoNoProgramable, repartir, textoProgramado } from "../supabase/functions/_shared/programados-logic.ts";

const env = (carrier: string, status: string) => ({ status, shipping: { carrier: { name: carrier }, option: { name: "Opción" } } });

test("solo Cabify y sin despachar", () => {
  assert.equal(motivoNoProgramable({}, [env("Cabify Logistics", "UNPACKED")]), null);
  assert.equal(motivoNoProgramable({}, [env("Cabify Logistics", "PACKED")]), null);
  assert.match(motivoNoProgramable({}, [env("Cabify Logistics", "DISPATCHED")])!, /despachado/);
  assert.match(motivoNoProgramable({}, [env("Envío Nube", "PACKED")])!, /no va por Cabify/);
  assert.match(motivoNoProgramable({ status: "cancelled" }, [env("Cabify Logistics", "PACKED")])!, /cancelado/);
});

test("fecha: de mañana a 30 días", () => {
  assert.equal(errorFecha("2027-01-04", "2026-12-31"), null);
  assert.match(errorFecha("2026-12-31", "2026-12-31")!, /mañana/);
  assert.match(errorFecha("2027-03-01", "2026-12-31")!, /30 días/);
  assert.match(errorFecha("", "2026-12-31")!, /Elegí/);
});

test("reparto de rótulos día por día", () => {
  const p = (order_number: number, fecha: string, impresa_en: string | null = null) =>
    ({ id: String(order_number), order_number, fecha, impresa_en, etiqueta: "x", cliente_nombre: null });
  const n = (xs: any[]) => xs.map((x) => x.order_number);
  const ps = [p(1, "2027-01-04"), p(2, "2027-01-05"), p(3, "2026-12-30"), p(4, "2026-12-31", "2026-12-31T12:00:00Z"), p(5, "2026-12-29", "2026-12-29T12:00:00Z")];
  const jueves = repartir(ps, [1, 100], "2026-12-31");
  assert.deepEqual([n(jueves.posponer), n(jueves.hoy), n(jueves.otros)], [[1], [3], [1, 2]]); // 3 quedó atrasado, 5 ya salió
  assert.deepEqual(n(jueves.yaSalieron), [4]); // ya se imprimió hoy: no sale dos veces, se puede volver a pedir
  const lunes = repartir(ps, [200], "2027-01-04");
  assert.deepEqual([n(lunes.posponer), n(lunes.hoy), n(lunes.otros)], [[], [1, 3], [2]]);
  assert.deepEqual(n(repartir(ps, [1], "2027-01-04").enPdf), [1]); // si ya viene en el PDF no se duplica
});

test("mensaje al cliente", () => {
  assert.equal(textoProgramado("Laura Pérez", 100, "2027-01-04"),
    "Hola Laura, te escribimos de GELICA. Dejamos programada la entrega de tu pedido #100 para el lunes 4 de enero.");
});
