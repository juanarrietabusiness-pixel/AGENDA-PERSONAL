import { describe, it, expect } from "vitest";
import { leerRepeticion, reglaDeRepeticion, tareaQueSeRepite, eventoQueSeRepite, conEstaVez, limpiarVez, primeraVez } from "../src/lib/repetir.js";
import { eventosDelPeriodo, estaVez, tituloConQuien } from "../src/lib/agenda.js";
import { eventosDelDia } from "../src/lib/hoy.js";
import { rodarPendientes, repartir, carga, tiempoOcupado, MAX_PASADAS } from "../src/lib/semana.js";
import { aProyecto } from "../src/lib/tablero.js";
import { nuevaAccion } from "../src/lib/metodo.js";

const HOY = "2026-12-03"; // jueves
const VIERNES = "2026-12-04";
const tarea = (extra = {}) => ({ ...nuevaAccion({ titulo: "Organizar finanzas", sombrero: "personal", lista: "siguientes" }, HOY), id: "fin", ...extra });
const bloque = (id, dias, inicio = "19:00", fin = "21:00", sombrero = "personal") => ({ id, titulo: id, sombrero, inicio, fin, clase: "bloque", repite: { regla: `FREQ=WEEKLY;BYDAY=${dias}`, inicio: "2026-01-05" } });

describe("«Se repite» en el editor", () => {
  it("lee las reglas sencillas y deja las demás como «otra»", () => {
    expect(leerRepeticion(null)).toEqual({ tipo: "no", dias: [] });
    expect(leerRepeticion("FREQ=DAILY").tipo).toBe("diario");
    expect(leerRepeticion("FREQ=WEEKLY;BYDAY=FR,MO")).toEqual({ tipo: "semanal", dias: [1, 5] });
    expect(leerRepeticion("FREQ=MONTHLY;BYMONTHDAY=15").tipo).toBe("mensual");
    expect(leerRepeticion("FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=12").tipo).toBe("anual");
    expect(leerRepeticion("FREQ=WEEKLY;INTERVAL=2;BYDAY=FR").tipo).toBe("otra");
    expect(reglaDeRepeticion("mensual", { fecha: "2026-12-04" })).toBe("FREQ=MONTHLY;BYMONTHDAY=4");
    expect(reglaDeRepeticion("anual", { fecha: "2026-03-12" })).toBe("FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=12");
    expect(reglaDeRepeticion("semanal", { fecha: VIERNES })).toBe("FREQ=WEEKLY;BYDAY=FR");
    expect(primeraVez("FREQ=WEEKLY;BYDAY=FR", "2026-12-02")).toBe(VIERNES);
  });

  it("una tarea de los viernes que tenías el miércoles pasa al viernes; «no se repite» la deja normal", () => {
    const t = tareaQueSeRepite(tarea({ cuando: "2026-12-02" }), { tipo: "semanal", dias: [5] }, HOY);
    expect(t.cuando).toBe(VIERNES);
    expect(t.repite).toMatchObject({ regla: "FREQ=WEEKLY;BYDAY=FR", inicio: VIERNES, modo: "calendario" });
    expect(tareaQueSeRepite(t, { tipo: "no" }, HOY).repite).toBeNull();
    // «Otra» (una regla que el editor no sabe escribir) se conserva tal cual.
    const otra = tarea({ repite: { regla: "FREQ=WEEKLY;INTERVAL=2;BYDAY=FR", inicio: VIERNES } });
    expect(tareaQueSeRepite(otra, { tipo: "otra" }, HOY)).toBe(otra);
  });

  it("un evento pasa a repetirse (sin día fijo) y vuelve a tener día si se deja de repetir", () => {
    const ev = { id: "m", titulo: "Mentoría", clase: "reunion", fecha: "2026-12-09", inicio: "17:00", fin: "18:00" };
    const semanal = eventoQueSeRepite(ev, { tipo: "semanal", dias: [3] }, HOY);
    expect(semanal).toMatchObject({ fecha: null, repite: { regla: "FREQ=WEEKLY;BYDAY=WE", inicio: "2026-12-09" } });
    expect(eventoQueSeRepite({ ...semanal, dia: "2026-12-16" }, { tipo: "no" }, HOY)).toMatchObject({ fecha: "2026-12-16", repite: null });
  });
});

describe("«Esta vez» de lo que se repite", () => {
  const mentoria = {
    id: "m",
    titulo: "Mentoría",
    clase: "reunion",
    inicio: "17:00",
    fin: "18:00",
    repite: { regla: "FREQ=WEEKLY;BYDAY=WE", inicio: "2026-11-04" },
    veces: { "2026-12-09": { personas: ["Pedro"], notas: "Llevar el libro" }, "2026-12-16": { quitada: true } },
  };

  it("cada vez puede ser con alguien distinto, o no haber", () => {
    const veces = eventosDelPeriodo([mentoria], { desde: "2026-12-07", hasta: "2026-12-20" });
    expect(veces.map((v) => v.dia)).toEqual(["2026-12-09"]);
    expect(veces[0]).toMatchObject({ personas: ["Pedro"], notas: "Llevar el libro" });
    expect(tituloConQuien(veces[0])).toBe("Mentoría · con Pedro");
    expect(eventosDelDia([mentoria], "2026-12-16")).toEqual([]);
    expect(eventosDelDia([mentoria], "2026-12-23")).toHaveLength(1);
    expect(tituloConQuien(estaVez(mentoria, "2026-12-23"))).toBe("Mentoría");
  });

  it("se guarda limpia, sin lo vacío y olvidando lo de hace más de dos meses", () => {
    expect(limpiarVez({ personas: "Pedro y Ana", notas: " ", inicio: "18:00", fin: "17:00" })).toEqual({ personas: ["Pedro", "Ana"], inicio: "18:00" });
    expect(limpiarVez({ personas: "", notas: "" })).toBeNull();
    const ev = conEstaVez({ ...mentoria, veces: { "2026-09-02": { personas: ["X"] }, ...mentoria.veces } }, "2026-12-23", { personas: "Ana" }, HOY);
    expect(Object.keys(ev.veces).sort()).toEqual(["2026-12-09", "2026-12-16", "2026-12-23"]);
    const sinNada = conEstaVez({ ...mentoria, veces: { "2026-12-09": { personas: ["Pedro"] } } }, "2026-12-09", { personas: "" }, HOY);
    expect(sinNada.veces).toBeUndefined();
  });
});

describe("Una tarea que se repite y no se hizo", () => {
  const finanzas = tarea({ cuando: VIERNES, repite: { regla: "FREQ=WEEKLY;BYDAY=FR", inicio: VIERNES } });

  it("pasa al siguiente bloque que le toca", () => {
    const r = rodarPendientes([finanzas], [bloque("noches", "MO,TU,WE,TH,FR")], { hasta: VIERNES, ahora: "22:00" });
    expect(r.movidas[0].despues).toMatchObject({ cuando: "2026-12-07", pasadas: 1, vieneDe: VIERNES });
  });

  it("nunca más allá de la próxima vez: ahí se queda (una sola, no dos)", () => {
    const r = rodarPendientes([finanzas], [bloque("viernes", "FR")], { hasta: VIERNES, ahora: "22:00" });
    expect(r.movidas[0].despues).toMatchObject({ cuando: "2026-12-11", pasadas: 0 });
    const cansada = tarea({ cuando: "2026-12-10", pasadas: MAX_PASADAS, repite: finanzas.repite });
    const r2 = rodarPendientes([cansada], [bloque("noches", "MO,TU,WE,TH,FR")], { hasta: "2026-12-10", ahora: "22:00" });
    expect(r2.movidas[0].despues.cuando).toBe("2026-12-11");
    expect(r2.aDecidir).toEqual([]);
  });
});

describe("Las reuniones le quitan tiempo a su bloque", () => {
  it("caben menos tareas y la carga lo dice", () => {
    const a = bloque("manana", "TH", "08:00", "10:00", "trabajo");
    const b = bloque("tarde", "TH", "14:00", "16:00", "trabajo");
    const t1 = { ...tarea({ id: "t1", sombrero: "trabajo", cuando: HOY }), id: "t1", minutos: 60 };
    const t2 = { ...tarea({ id: "t2", sombrero: "trabajo", cuando: HOY }), id: "t2", minutos: 60 };
    const sin = repartir([t1, t2], [a, b], { dia: HOY });
    expect(sin.porBloque.get("manana").map((x) => x.id)).toEqual(["t1", "t2"]);
    const ocupado = tiempoOcupado([{ inicio: "09:00", fin: "10:00" }, { inicio: "00:00", fin: "23:59" }, { inicio: null }]);
    expect(ocupado).toEqual([{ inicio: "09:00", fin: "10:00" }]);
    const con = repartir([t1, t2], [a, b], { dia: HOY, ocupado });
    expect(con.porBloque.get("manana").map((x) => x.id)).toEqual(["t1"]);
    expect(con.porBloque.get("tarde").map((x) => x.id)).toEqual(["t2"]);
    expect(carga([t1], a, ocupado)).toMatchObject({ cabe: 60, sobra: 0 });
  });
});

describe("Convertir en proyecto", () => {
  it("la tarea pasa a ser un proyecto y cada paso una tarea suya; el primero abierto hereda el día y la ★", () => {
    const t = tarea({
      titulo: "Lanzar el sencillo",
      sombrero: "artistico",
      cuando: HOY,
      enfoque: HOY,
      limite: "2026-12-20",
      cliente: null,
      pasos: [{ id: "1", texto: "Mezcla", hecho: true }, { id: "2", texto: "Portada", hecho: false }, { id: "3", texto: "Subir a Spotify", hecho: false }],
    });
    const { proyecto, acciones } = aProyecto(t, HOY);
    expect(proyecto).toMatchObject({ nombre: "Lanzar el sencillo", sombrero: "artistico", tipo: "proyecto", limite: "2026-12-20", estado: "activo" });
    expect(acciones.map((a) => [a.titulo, a.estado, a.cuando, a.enfoque])).toEqual([
      ["Mezcla", "hecha", null, null],
      ["Portada", "abierta", HOY, HOY],
      ["Subir a Spotify", "abierta", null, null],
    ]);
    expect(acciones.every((a) => a.proyectoId === proyecto.id && a.lista === "siguientes")).toBe(true);
  });
});
