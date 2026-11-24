import { describe, it, expect } from "vitest";
import { buscarEmpresa, claveEmpresa, empresasConocidas, conSuEmpresa, empresasEnTitulos, tituloParaGoogle, sombreroDeEmpresas } from "../src/lib/empresas.js";
import { leerEtiquetas, conHashtags } from "../src/lib/tablero.js";
import { leerOrden } from "../src/lib/agente.js";
import { nuevaAccion } from "../src/lib/metodo.js";
import { SOMBREROS } from "../src/lib/sombreros.js";
import { aTareaGoogle, cambiosDesdeGoogle } from "../worker/lib/google.js";
import { vueltaDeTareas, tareaDeGoogle } from "../worker/lib/principal.js";

const HOY = "2026-11-24";
// Los nombres de verdad (los de Juancito Ads).
const EMPRESAS = ["COMUNIDAD", "Ingeniería KMT", "Juancito Ads", "Baby Caleb Panamá", "Rofer Service", "D'CASA Panamá", "57DMC", "Feria del Lente", "Roca De Vida"];

describe("#Empresa en el título", () => {
  it("encuentra la empresa como se escriba: entera, sin espacios ni tildes, o por el principio", () => {
    expect(buscarEmpresa("Revisar los copys #Feria del Lente", EMPRESAS)).toEqual({ titulo: "Revisar los copys", cliente: "Feria del Lente" });
    expect(buscarEmpresa("Label de colchones #dcasa", EMPRESAS)).toEqual({ titulo: "Label de colchones", cliente: "D'CASA Panamá" });
    expect(buscarEmpresa("#D'Casa conectar Instagram", EMPRESAS)).toEqual({ titulo: "conectar Instagram", cliente: "D'CASA Panamá" });
    expect(buscarEmpresa("Fotos #FeriaDelLente mañana", EMPRESAS).cliente).toBe("Feria del Lente");
    expect(buscarEmpresa("Calendario #Baby Caleb", EMPRESAS).cliente).toBe("Baby Caleb Panamá");
    expect(buscarEmpresa("Informe #rofer, urgente", EMPRESAS)).toEqual({ titulo: "Informe, urgente", cliente: "Rofer Service" });
    expect(buscarEmpresa("Reels #57DMC", EMPRESAS).cliente).toBe("57DMC");
    expect(buscarEmpresa("Planos #ingenieria kmt", EMPRESAS).cliente).toBe("Ingeniería KMT");
  });

  it("no adivina: una palabra que no es una empresa, a medias o pegada a otra, no cuenta", () => {
    expect(buscarEmpresa("Comprar #casa nueva", EMPRESAS).cliente).toBeNull();
    expect(buscarEmpresa("Llamar #dcasas", EMPRESAS).cliente).toBeNull();
    expect(buscarEmpresa("Sin nada", EMPRESAS)).toEqual({ titulo: "Sin nada", cliente: null });
    expect(buscarEmpresa("# dcasa", EMPRESAS).cliente).toBeNull();
    // Un principio que comparten dos empresas no vale para ninguna.
    expect(buscarEmpresa("Ver #baby", ["Baby Caleb", "Baby Shop"]).cliente).toBeNull();
    expect(buscarEmpresa("Ver #baby caleb", ["Baby Caleb", "Baby Shop"]).cliente).toBe("Baby Caleb");
  });

  it("las empresas conocidas: las de Juancito Ads y las de las tareas, sin repetir", () => {
    expect(claveEmpresa("D'CASA Panamá")).toBe("dcasapanama");
    expect(empresasConocidas(["D'CASA Panamá"], [{ cliente: "D'casa panama" }, { cliente: "Dcasa" }, {}])).toEqual(["D'CASA Panamá", "Dcasa"]);
  });

  it("leerEtiquetas: primero la empresa, luego las etiquetas; «#2» se queda en el título", () => {
    expect(leerEtiquetas("Revisar copys #Feria del Lente #urgente", EMPRESAS)).toEqual({ titulo: "Revisar copys", etiquetas: ["urgente"], cliente: "Feria del Lente" });
    expect(leerEtiquetas("Ensayo #2 de la obra")).toEqual({ titulo: "Ensayo #2 de la obra", etiquetas: [], cliente: null });
  });

  it("conSuEmpresa la pasa a su empresa y a Trabajo (salvo que vaya en un proyecto)", () => {
    const a = nuevaAccion({ titulo: "Label de colchones #dcasa", sombrero: "personal", lista: "siguientes" }, HOY);
    const b = conSuEmpresa(a, { empresas: EMPRESAS, sombreros: SOMBREROS });
    expect(b).toMatchObject({ titulo: "Label de colchones", cliente: "D'CASA Panamá", sombrero: "trabajo" });
    const enProyecto = conSuEmpresa({ ...a, proyectoId: "p1" }, { empresas: EMPRESAS, sombreros: SOMBREROS });
    expect(enProyecto.sombrero).toBe("personal");
    expect(sombreroDeEmpresas(SOMBREROS)).toBe("trabajo");
    // Sin nada que cambiar, la misma.
    const sin = nuevaAccion({ titulo: "Nada aquí", lista: "siguientes" }, HOY);
    expect(conSuEmpresa(sin, { empresas: EMPRESAS, sombreros: SOMBREROS })).toBe(sin);
    expect(empresasEnTitulos([a, sin, { ...a, id: "h", estado: "hecha" }], { empresas: EMPRESAS, sombreros: SOMBREROS }).map((x) => x.id)).toEqual([a.id]);
  });

  it("en la app: lo nuevo o cambiado con # va a su sitio; lo que ya estaba no se toca", () => {
    const vieja = { ...nuevaAccion({ titulo: "Vino de Google #llamadas", lista: "siguientes" }, HOY), id: "v" };
    const antes = { empresas: EMPRESAS, ajustes: {}, acciones: [vieja] };
    const nueva = { ...nuevaAccion({ titulo: "Revisar copys #Feria del Lente #fotos", sombrero: "artistico", lista: "siguientes" }, HOY), id: "n" };
    const despues = conHashtags({ ...antes, acciones: [vieja, nueva] }, antes);
    expect(despues.acciones[0]).toBe(vieja);
    expect(despues.acciones[1]).toMatchObject({ titulo: "Revisar copys", cliente: "Feria del Lente", sombrero: "trabajo", etiquetas: ["fotos"] });
    // Sin nada con #, el mismo estado.
    const igual = { ...antes, acciones: [nuevaAccion({ titulo: "Nada", lista: "siguientes" }, HOY)] };
    expect(conHashtags(igual, antes)).toBe(igual);
  });

  it("el asistente: «#dcasa» en lo que dice es esa empresa, en Trabajo", () => {
    const orden = leerOrden({ respuesta: "Listo", elementos: [{ tipo: "accion", titulo: "Label de colchones #dcasa", sombrero: "personal" }] }, { hoy: HOY, clientes: EMPRESAS, sombreros: SOMBREROS });
    expect(orden.acciones[0]).toMatchObject({ titulo: "Label de colchones", cliente: "D'CASA Panamá", sombrero: "trabajo" });
  });
});

describe("#Empresa en Google Tasks", () => {
  const g = { cuenta: "juan@x", servicio: "google:juan@x", lista: "L1" };

  it("lo escrito allá con #Empresa entra en su empresa, en Trabajo, sin el # en el título", () => {
    const [a] = cambiosDesdeGoogle([{ id: "t1", title: "Revisar copys #Feria del Lente", status: "needsAction" }], [], { hoy: HOY, ...g, sombrero: null, empresas: EMPRESAS, sombreroEmpresas: "trabajo" });
    expect(a).toMatchObject({ titulo: "Revisar copys", cliente: "Feria del Lente", sombrero: "trabajo", origen: "google" });
    const [b] = cambiosDesdeGoogle([{ id: "t2", title: "Comprar pan", status: "needsAction" }], [], { hoy: HOY, ...g, sombrero: "personal", empresas: EMPRESAS, sombreroEmpresas: "trabajo" });
    expect(b).toMatchObject({ titulo: "Comprar pan", cliente: null, sombrero: "personal" });
  });

  it("lo de una empresa sube con su #Empresa, y al volver no se ve como un cambio", () => {
    const k = { ...nuevaAccion({ titulo: "Label de colchones", cliente: "D'CASA Panamá", sombrero: "trabajo", lista: "siguientes" }, HOY), id: "k1", google: { ...g, id: "t9" } };
    expect(aTareaGoogle(k).title).toBe("Label de colchones #D'CASA Panamá");
    expect(tituloParaGoogle({ titulo: "Ya lo lleva #dcasa", cliente: "D'CASA Panamá" })).toBe("Ya lo lleva #dcasa");
    const t = { id: "t9", title: "Label de colchones #D'CASA Panamá", status: "needsAction", updated: "2026-11-24T12:00:00Z" };
    const v = vueltaDeTareas({ tareas: [t], acciones: [k], vigencias: new Map([["k1", "2026-11-24T11:00:00Z"]]), hoy: HOY, empresas: EMPRESAS });
    expect(v).toEqual({ actualizar: [], borrar: [], subir: [] });
  });

  it("poner o quitar el #Empresa allá: ponerlo la pasa a la empresa; quitarlo no la saca", () => {
    const k = { ...nuevaAccion({ titulo: "Fotos", sombrero: "personal", lista: "siguientes" }, HOY), id: "k2" };
    expect(tareaDeGoogle(k, { title: "Fotos #feria", status: "needsAction" }, HOY, EMPRESAS, "trabajo")).toMatchObject({ titulo: "Fotos", cliente: "Feria del Lente", sombrero: "trabajo" });
    const conEmpresa = { ...k, cliente: "Feria del Lente", sombrero: "trabajo" };
    expect(tareaDeGoogle(conEmpresa, { title: "Fotos nuevas", status: "needsAction" }, HOY, EMPRESAS, "trabajo")).toMatchObject({ titulo: "Fotos nuevas", cliente: "Feria del Lente" });
  });
});

import { ordenarEnElDia, moverEnLista, repartir } from "../src/lib/semana.js";

describe("Ordenar a mano", () => {
  const D = "2026-11-25";
  const t = (id, extra = {}) => ({ ...nuevaAccion({ titulo: id, sombrero: "trabajo", lista: "siguientes", cuando: D }, HOY), id, ...extra });

  it("moverEnLista pone una en el puesto que se suelta", () => {
    expect(moverEnLista(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    expect(moverEnLista(["a", "b", "c"], "a", 2)).toEqual(["b", "c", "a"]);
    expect(moverEnLista(["a", "b", "c"], "b", 1)).toEqual(["a", "b", "c"]);
  });

  it("el orden del día usa los puestos del grupo y no mueve nada fuera de él", () => {
    // Otra lista del día (otro bloque) tiene sus puestos; el grupo a, b, c ordena sólo entre los suyos.
    const fuera = t("x", { planDia: { dia: D, n: 1 } });
    const acciones = [t("a", { planDia: { dia: D, n: 0 } }), t("b", { planDia: { dia: D, n: 2 } }), t("c"), fuera];
    const r = ordenarEnElDia(acciones, D, ["c", "a", "b"]);
    const n = (id) => r.find((x) => x.id === id).planDia.n;
    expect(n("c")).toBeLessThan(n("a"));
    expect(n("a")).toBeLessThan(n("b"));
    expect(r.find((x) => x.id === "x")).toBe(fuera);
    // Repartidas en su bloque, salen en ese orden.
    const bloque = { id: "b1", titulo: "Trabajo", sombrero: "trabajo", inicio: "08:00", fin: "18:00", clase: "bloque" };
    const { porBloque } = repartir(r.filter((x) => x.id !== "x"), [bloque], { dia: D, sombreros: SOMBREROS });
    expect(porBloque.get("b1").map((x) => x.id)).toEqual(["c", "a", "b"]);
  });

  it("lo que ya estaba en su puesto no cambia (no se manda de nuevo al servidor)", () => {
    const a = t("a", { planDia: { dia: D, n: 0 } });
    const b = t("b", { planDia: { dia: D, n: 1 } });
    const r = ordenarEnElDia([a, b], D, ["a", "b"]);
    expect(r[0]).toBe(a);
    expect(r[1]).toBe(b);
  });
});
