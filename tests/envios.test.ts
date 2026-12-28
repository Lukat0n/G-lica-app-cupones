// node --test tests/envios.test.ts   (los recorridos son de pedidos reales de diciembre 2026)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ahoraAR, avisoQueToca, horariosTxt, parametros, situacion, sucursalTxt, sumarHabiles, habilesHasta, horarioPermitido,
} from "../supabase/functions/_shared/envios-logic.ts";
import { sumarDias } from "../supabase/functions/_shared/logic.ts";

const F = new Set(["2026-12-08", "2026-12-25", "2027-01-01"]);
const ev = (status: string, t: string) => ({ status, happened_at: `${t}:00+00:00` });

test("último día: siempre antes de la devolución real del correo", () => {
  // [llegó a sucursal, último día, día en que el correo lo devolvió]
  for (const [llego, ultimo, devuelto] of [
    ["2026-12-14", "2026-12-21", "2026-12-23"], // 34429
    ["2026-12-14", "2026-12-21", "2026-12-22"], // 34468 y 34800
    ["2026-12-15", "2026-12-22", "2026-12-23"], // 34785
    ["2026-12-16", "2026-12-23", "2026-12-24"], // 34885
    ["2026-12-17", "2026-12-24", "2026-12-28"], // 34884 (Navidad en el medio)
  ]) {
    assert.equal(sumarHabiles(llego, 5, F), ultimo);
    assert.ok(ultimo < devuelto);
  }
  assert.equal(habilesHasta("2026-12-24", "2026-12-28", F), 1);
});

/** Simula la revisión de cada hora y devuelve qué se mandó y cuándo. */
function simular(eventos: { status: string; happened_at: string }[], domicilio: boolean, desde: string, dias: number) {
  const enviados = new Map<string, string>(), log: string[] = [];
  for (let d = 0; d < dias; d++) {
    for (let h = 0; h < 24; h++) {
      const ahora = `${sumarDias(desde, d)}T${String(h).padStart(2, "0")}:07`;
      if (!horarioPermitido(ahora)) continue;
      const vistos = eventos.filter((e) => e.happened_at.slice(0, 16) <= ahora);
      const a = avisoQueToca(situacion(vistos, "DISPATCHED", domicilio), ahora, F, enviados);
      if (a) { enviados.set(a.tipo, ahora.slice(0, 10)); log.push(`${ahora.slice(5, 13)} ${a.tipo}${a.quedan ? " " + a.quedan : ""}`); }
    }
  }
  return log;
}

test("domicilio con visita fallida que pasa a sucursal y vuelve (34885)", () => {
  assert.deepEqual(simular([
    ev("dispatched", "2026-12-10T17:29"), ev("out_for_delivery", "2026-12-15T09:00"), ev("delivery_attempt_failed", "2026-12-15T11:58"),
    ev("ready_for_pickup", "2026-12-16T09:16"), ev("delivery_attempt_failed", "2026-12-24T08:04"), ev("returned_to_sender", "2026-12-24T08:05"),
  ], true, "2026-12-14", 14), [
    "12-15T12 visita_fallida", "12-16T10 en_sucursal 5", "12-18T09 quedan_dias 3", "12-23T09 ultimo_dia",
  ]);
});

test("retiro en sucursal que vuelve: el 'failed' final no manda nada (34800)", () => {
  assert.deepEqual(simular([
    ev("dispatched", "2026-12-09T19:12"), ev("ready_for_pickup", "2026-12-14T11:03"),
    ev("returned_to_sender", "2026-12-22T14:29"), ev("delivery_attempt_failed", "2026-12-22T14:29"),
  ], false, "2026-12-09", 16), ["12-14T11 en_sucursal 5", "12-16T09 quedan_dias 3", "12-21T09 ultimo_dia"]);
});

test("falla y vuelve el mismo minuto: no se avisa visita fallida (34820)", () => {
  assert.deepEqual(simular([
    ev("out_for_delivery", "2026-12-14T08:02"), ev("returned_to_sender", "2026-12-14T10:33"), ev("delivery_attempt_failed", "2026-12-14T10:33"),
  ], true, "2026-12-13", 5), []);
});

test("entregado o en segunda visita: silencio", () => {
  const s = situacion([ev("delivery_attempt_failed", "2026-12-11T16:24"), ev("out_for_delivery", "2026-12-15T08:06")], "DISPATCHED", true);
  assert.equal(s.estado, "en_reparto");
  assert.equal(situacion([ev("ready_for_pickup", "2026-12-15T13:33"), ev("delivered", "2026-12-15T13:33")], "DISPATCHED", true).estado, "entregado");
});

test("al prender los WhatsApp no se avisa una visita vieja", () => {
  const s = situacion([ev("delivery_attempt_failed", "2026-12-20T10:00")], "DISPATCHED", true);
  assert.equal(avisoQueToca(s, "2026-12-28T10:00", F, new Map()), null);
});

test("sucursal y horarios", () => {
  const dias = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"];
  const pickup_hours = [...dias.map((day) => ({ day, start: "0900", end: "1300" })), ...dias.map((day) => ({ day, start: "1730", end: "2030" })),
    { day: "SATURDAY", start: "0900", end: "1200" }];
  assert.equal(horariosTxt(pickup_hours), "lunes a viernes de 9 a 13 y de 17:30 a 20:30, sábado de 9 a 12");
  assert.equal(sucursalTxt({
    name: "Envío Nube - Correo Argentino Clásico a sucursal - Corrientes - Prov. De Limpieza",
    address: { street: "Jujuy", number: "1359", city: "Corrientes" }, pickup_hours: [],
  }), "Corrientes - Prov. De Limpieza, Jujuy 1359, Corrientes");
  assert.equal(sucursalTxt(null), "");
});

test("variables de plantilla y hora argentina", () => {
  const d = { nombre: "Laura", pedido: 100, sucursal: "", codigo: "ABC" };
  assert.deepEqual(parametros({ tipo: "en_sucursal", vence: "2027-01-05", quedan: 5 }, d),
    ["Laura", "100", "la sucursal que figura en el seguimiento", "martes 5 de enero", "ABC"]);
  assert.equal(ahoraAR(new Date("2026-12-29T02:30:00Z")), "2026-12-28T23:30");
});
