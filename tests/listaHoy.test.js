import { describe, it, expect } from "vitest";
import { esListaHoy, listaHoyDe, cambiosDeHoy, movimientosDeHoy, trasMover, reenlazarMovidas, fundirCambios, conCambios } from "../src/lib/listaHoy.js";
import { pasarEstrellas, rodarPendientes, MAX_PASADAS } from "../src/lib/semana.js";
import { leerMarcaHoy } from "../src/lib/empresas.js";
import { leerEtiquetas, conHashtags } from "../src/lib/tablero.js";
import { nuevaAccion } from "../src/lib/metodo.js";
import { cambiosDesdeGoogle } from "../worker/lib/google.js";
import { tareaDeGoogle } from "../worker/lib/principal.js";

const HOY = "2026-12-03";
const SERV = "google:juan@x";
const HOY_ID = "LHOY";
const t = (id, extra = {}) => ({ ...nuevaAccion({ titulo: id, sombrero: "trabajo", lista: "siguientes" }, HOY), id, ...extra });
const g = (id, lista, extra = {}) => ({ google: { cuenta: "juan@x", servicio: SERV, lista, id, ...extra } });

describe("La lista «Hoy» de Google Tasks", () => {
  it("se reconoce por su nombre o porque se escogió así", () => {
    expect(esListaHoy({ id: "1", nombre: "Hoy" })).toBe(true);
    expect(esListaHoy({ id: "1", nombre: "  HOY " })).toBe(true);
    expect(esListaHoy({ id: "1", nombre: "Mi día" })).toBe(true);
    expect(esListaHoy({ id: "1", nombre: "TRABAJO" })).toBe(false);
    expect(esListaHoy({ id: "1", nombre: "Hoy" }, { 1: "trabajo" })).toBe(false);
    expect(esListaHoy({ id: "1", nombre: "Urgente" }, { 1: "hoy" })).toBe(true);
    expect(listaHoyDe([{ id: "a", nombre: "TRABAJO" }, { id: "b", nombre: "Hoy" }])).toBe("b");
    expect(listaHoyDe([{ id: "a", nombre: "TRABAJO" }])).toBeNull();
  });

  it("moverla a «Hoy» en Google la deja con ★ y para hoy; sacarla de «Hoy» le quita la ★", () => {
    const a = t("a", g("ga", "TRAB"));
    const b = t("b", { ...g("gb", HOY_ID, { origen: "TRAB" }), enfoque: HOY, cuando: HOY });
    const c = t("c", g("gc", "TRAB"));
    const cambios = cambiosDeHoy({ porLista: { [HOY_ID]: [{ id: "ga" }], TRAB: [{ id: "gb" }, { id: "gc" }] }, hoyId: HOY_ID, acciones: [a, b, c], hoy: HOY });
    expect(cambios).toHaveLength(2);
    expect(cambios.find((x) => x.id === "a")).toMatchObject({ enfoque: HOY, cuando: HOY, google: { lista: HOY_ID, origen: "TRAB" } });
    expect(cambios.find((x) => x.id === "b")).toMatchObject({ enfoque: null, google: { lista: "TRAB", origen: null } });
  });

  it("una hecha que se mueve a «Hoy» no se vuelve a abrir ni toma ★", () => {
    const a = t("a", { ...g("ga", "TRAB"), estado: "hecha" });
    const [c] = cambiosDeHoy({ porLista: { [HOY_ID]: [{ id: "ga", status: "completed" }] }, hoyId: HOY_ID, acciones: [a], hoy: HOY });
    expect(c.enfoque ?? null).toBeNull();
    expect(c.google.lista).toBe(HOY_ID);
  });

  it("Kairos mueve en Google: la ★ de hoy va a «Hoy»; lo que está allá sin ★ de hoy vuelve a su lista", () => {
    const conEstrella = t("a", { ...g("ga", "TRAB"), enfoque: HOY, cuando: HOY });
    const sinEstrella = t("b", { ...g("gb", HOY_ID, { origen: "PERS" }), enfoque: null });
    const deAyerHecha = t("c", { ...g("gc", HOY_ID), enfoque: "2026-12-02", estado: "hecha", sombrero: "trabajo" });
    const yaEnHoy = t("d", { ...g("gd", HOY_ID), enfoque: HOY });
    const otraCuenta = t("e", { google: { servicio: "google:otra", lista: "X", id: "ge" }, enfoque: HOY });
    const sinGoogle = t("f", { enfoque: HOY });
    const movs = movimientosDeHoy({ acciones: [conEstrella, sinEstrella, deAyerHecha, yaEnHoy, otraCuenta, sinGoogle], hoyId: HOY_ID, hoy: HOY, servicio: SERV, listaDe: () => "TRAB" });
    expect(movs.map((m) => [m.accion.id, m.desde, m.hacia])).toEqual([
      ["a", "TRAB", HOY_ID],
      ["b", HOY_ID, "PERS"],
      ["c", HOY_ID, "TRAB"],
    ]);
    expect(trasMover(conEstrella, { desde: "TRAB", hacia: HOY_ID, hoyId: HOY_ID }).google).toMatchObject({ lista: HOY_ID, origen: "TRAB", id: "ga" });
    expect(trasMover(sinEstrella, { desde: HOY_ID, hacia: "PERS", hoyId: HOY_ID, id: "nuevo" }).google).toMatchObject({ lista: "PERS", origen: null, id: "nuevo" });
    // Sin lista a la que volver, se queda (no se pierde).
    expect(movimientosDeHoy({ acciones: [t("z", { ...g("gz", HOY_ID), enfoque: null })], hoyId: HOY_ID, hoy: HOY, servicio: SERV, listaDe: () => null })).toEqual([]);
  });

  it("si Google la movió con otro id, es la misma: no se borra ni se crea otra", () => {
    const k = t("k", { ...g("viejo", "TRAB"), titulo: "Video para Dcasa", cliente: "D'CASA Panamá", pasos: [{ id: "p", texto: "guion", hecho: false }] });
    const nueva = { ...nuevaAccion({ titulo: "Video para Dcasa", lista: "siguientes", origen: "google" }, HOY), id: "n", origen: "google", ...g("nuevo", HOY_ID), enfoque: HOY };
    const r = reenlazarMovidas({ borrar: ["k"], cambios: [nueva], acciones: [k], hoyId: HOY_ID, hoy: HOY });
    expect(r.borrar).toEqual([]);
    expect(r.cambios).toHaveLength(1);
    expect(r.cambios[0]).toMatchObject({ id: "k", cliente: "D'CASA Panamá", enfoque: HOY, google: { id: "nuevo", lista: HOY_ID, origen: "TRAB" } });
    expect(r.cambios[0].pasos).toHaveLength(1);
  });

  it("los cambios de una vuelta, uno por acción y sobre lo último", () => {
    const a = t("a");
    expect(fundirCambios([{ ...a, titulo: "1" }, { ...a, titulo: "2" }])).toEqual([{ ...a, titulo: "2" }]);
    expect(conCambios([a, t("b")], [{ ...a, titulo: "X" }, t("c")]).map((x) => x.titulo)).toEqual(["X", "B", "C"]);
  });

  it("lo nuevo escrito en «Hoy» o con #hoy entra con ★; la fecha de Google es «cuándo», no fecha límite", () => {
    const [enHoy] = cambiosDesdeGoogle([{ id: "n1", title: "Llamar a Pedro", status: "needsAction" }], [], { hoy: HOY, cuenta: "juan@x", servicio: SERV, lista: HOY_ID, deHoy: true });
    expect(enHoy).toMatchObject({ titulo: "Llamar a Pedro", enfoque: HOY, cuando: HOY });
    const [conMarca] = cambiosDesdeGoogle([{ id: "n2", title: "Pagar luz #hoy", status: "needsAction" }], [], { hoy: HOY, cuenta: "juan@x", servicio: SERV, lista: "PERS" });
    expect(conMarca).toMatchObject({ titulo: "Pagar luz", enfoque: HOY, cuando: HOY });
    const [conFecha] = cambiosDesdeGoogle([{ id: "n3", title: "Cena", status: "needsAction", due: "2026-12-10T00:00:00.000Z" }], [], { hoy: HOY, cuenta: "juan@x", servicio: SERV, lista: "PERS" });
    expect(conFecha).toMatchObject({ cuando: "2026-12-10", limite: null });
    const k = t("k", g("gk", "PERS"));
    expect(tareaDeGoogle(k, { title: "k #hoy", status: "needsAction" }, HOY)).toMatchObject({ titulo: "k", enfoque: HOY, cuando: HOY });
    // Hecha allá: la ★ se queda (como aquí).
    expect(tareaDeGoogle({ ...k, enfoque: HOY }, { title: "k", status: "completed" }, HOY)).toMatchObject({ estado: "hecha", enfoque: HOY });
  });
});

describe("#hoy en la app", () => {
  it("se lee y sale del título", () => {
    expect(leerMarcaHoy("Pagar la luz #hoy")).toEqual({ titulo: "Pagar la luz", hoy: true });
    expect(leerMarcaHoy("#Hoy llamar")).toEqual({ titulo: "llamar", hoy: true });
    expect(leerMarcaHoy("Comprar #hoyos")).toEqual({ titulo: "Comprar #hoyos", hoy: false });
    expect(leerEtiquetas("Pagar la luz #hoy #casa")).toEqual({ titulo: "Pagar la luz", etiquetas: ["casa"], cliente: null, hoy: true });
  });

  it("una tarea escrita con #hoy queda con ★ y para hoy", () => {
    const antes = { ajustes: {}, acciones: [] };
    const nueva = { ...nuevaAccion({ titulo: "Pagar la luz #hoy", lista: "siguientes" }, HOY), id: "n" };
    const r = conHashtags({ ...antes, acciones: [nueva] }, antes, { hoy: HOY });
    expect(r.acciones[0]).toMatchObject({ titulo: "Pagar la luz", enfoque: HOY, cuando: HOY });
  });
});

describe("La ★ que no se hizo sigue al día siguiente", () => {
  const AYER = "2026-12-02";

  it("con su ★, para hoy y «Viene de ayer»; lo hecho no se toca", () => {
    const a = t("a", { enfoque: AYER, cuando: AYER });
    const hecha = t("h", { enfoque: AYER, cuando: AYER, estado: "hecha" });
    const [m] = pasarEstrellas([a, hecha], HOY);
    expect(m.despues).toMatchObject({ enfoque: HOY, cuando: HOY, pasadas: 1, vieneDe: AYER });
    expect(pasarEstrellas([hecha], HOY)).toEqual([]);
  });

  it("al día 3 pierde la ★ (queda para «Por decidir»); una ★ vieja sólo se apaga", () => {
    const tres = t("a", { enfoque: AYER, cuando: AYER, pasadas: MAX_PASADAS });
    expect(pasarEstrellas([tres], HOY)[0].despues).toMatchObject({ enfoque: null, cuando: AYER });
    const vieja = t("v", { enfoque: "2026-11-20", cuando: "2026-11-20" });
    expect(pasarEstrellas([vieja], HOY)[0].despues).toMatchObject({ enfoque: null, cuando: "2026-11-20" });
  });

  it("por la noche no se pasa a otro bloque: sigue con su ★", () => {
    const bloque = { id: "b1", titulo: "Trabajo", sombrero: "trabajo", inicio: "08:00", fin: "12:00", clase: "bloque", repite: { regla: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", inicio: "2026-01-05" } };
    const conEstrella = t("a", { enfoque: HOY, cuando: HOY });
    const sinEstrella = t("b", { cuando: HOY });
    const r = rodarPendientes([conEstrella, sinEstrella], [bloque], { hasta: HOY, ahora: "21:00" });
    expect(r.movidas.map((m) => m.antes.id)).toEqual(["b"]);
  });
});
