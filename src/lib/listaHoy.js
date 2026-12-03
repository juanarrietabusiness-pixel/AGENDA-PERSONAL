// ============================================================
// La lista «Hoy» de Google Tasks = tus 3 de hoy (la ★ de Kairos), en los dos sentidos
//
// La estrella de Google Tasks («Destacados») no sale por su API: la API sólo da listas y tareas (título, notas, fecha,
// estado). Por eso la ★ viaja como una LISTA: mover una tarea a la lista «Hoy» en Google la deja con ★ en Kairos, y
// darle ★ en Kairos la mueve allá. Al quitarle la ★ (o pasado su día, ya hecha) vuelve a su lista de siempre
// (`google.origen`, o la de su sombrero). La ★ que no se hizo sigue al día siguiente (`pasarEstrellas`) y se queda en
// «Hoy».
//
// Todo puro: google.js lee, llama a la API y guarda.
// ============================================================

const plano = (t) => String(t ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const NOMBRES_HOY = ["hoy", "para hoy", "today", "mi dia", "my day"];

/** El nombre con que Kairos crea la lista si no existe. */
export const NOMBRE_LISTA_HOY = "Hoy";

/** ¿Es la lista «Hoy»? La escogida así en Ajustes (`enlaces[id] === "hoy"`) o, si no se escogió nada, por su nombre. */
export function esListaHoy(lista, enlaces = {}) {
  const fijado = enlaces?.[lista?.id];
  if (fijado) return fijado === "hoy";
  return NOMBRES_HOY.includes(plano(lista?.nombre));
}

/** El id de la lista «Hoy» de esas listas (o null). */
export const listaHoyDe = (listas = [], enlaces = {}) => listas.find((l) => esListaHoy(l, enlaces))?.id ?? null;

/**
 * Lo que dice Google, leído lista por lista (`porLista`: { [id]: tareas }): una tarea que ENTRÓ en «Hoy» (estaba ligada a
 * otra lista) queda con ★ hoy y planeada para hoy; una que SALIÓ de «Hoy» a otra lista pierde la ★. Sólo ligadas: lo
 * nuevo escrito en «Hoy» entra por `cambiosDesdeGoogle` con su ★. Devuelve las acciones que cambian.
 */
export function cambiosDeHoy({ porLista = {}, hoyId, acciones = [], hoy }) {
  if (!hoyId) return [];
  const porId = new Map(acciones.filter((a) => a.google?.id).map((a) => [a.google.id, a]));
  const out = [];
  for (const [lista, tareas] of Object.entries(porLista)) {
    for (const t of tareas ?? []) {
      if (!t?.id || t.deleted) continue;
      const k = porId.get(t.id);
      if (!k) continue;
      const enHoy = lista === hoyId;
      const estabaEnHoy = (k.google.lista ?? null) === hoyId;
      if (enHoy && !estabaEnHoy) {
        const abierta = k.estado === "abierta" && t.status !== "completed";
        out.push({ ...k, ...(abierta ? { enfoque: hoy, cuando: hoy, noHoy: null } : {}), google: { ...k.google, lista: hoyId, origen: k.google.lista ?? null } });
      } else if (!enHoy && estabaEnHoy) {
        out.push({ ...k, enfoque: k.enfoque === hoy ? null : k.enfoque, google: { ...k.google, lista, origen: null } });
      }
    }
  }
  return out;
}

/**
 * Lo que Kairos tiene que mover en Google para que «Hoy» sea tus 3: lo abierto con ★ de hoy que no está allá, y lo que
 * está allá sin ★ de hoy (la quitaste, o ya pasó su día) de vuelta a su lista. `listaDe(accion)` da la lista de su
 * sombrero. Sólo lo de esa cuenta (`servicio`). Devuelve [{ accion, desde, hacia }].
 */
export function movimientosDeHoy({ acciones = [], hoyId, hoy, servicio, listaDe = () => null }) {
  if (!hoyId) return [];
  const out = [];
  for (const a of acciones) {
    if (!a.google?.id || (servicio && a.google.servicio !== servicio)) continue;
    const enHoy = (a.google.lista ?? null) === hoyId;
    const conEstrella = a.enfoque === hoy;
    if (!enHoy && conEstrella && a.estado === "abierta") out.push({ accion: a, desde: a.google.lista ?? "@default", hacia: hoyId });
    else if (enHoy && !conEstrella && a.estado !== "soltada") {
      const hacia = a.google.origen && a.google.origen !== hoyId ? a.google.origen : listaDe(a);
      if (hacia && hacia !== hoyId && hacia !== "@default") out.push({ accion: a, desde: hoyId, hacia });
    }
  }
  return out;
}

/** La acción tras moverla en Google: en qué lista quedó (y de dónde venía, para volver). */
export function trasMover(a, { desde, hacia, hoyId, id = null }) {
  return { ...a, google: { ...a.google, ...(id ? { id } : {}), lista: hacia, origen: hacia === hoyId ? (a.google.origen ?? desde) : null } };
}

/**
 * Una tarea que desapareció de una lista y apareció NUEVA en otra con el mismo título es la misma, movida (por si Google
 * le da otro id al moverla): en vez de borrar la de Kairos y crear otra (perdiendo su sombrero, su empresa y sus pasos),
 * la de Kairos toma el id y la lista nuevos. Devuelve { borrar, cambios } sin esas.
 */
export function reenlazarMovidas({ borrar = [], cambios = [], acciones = [], hoyId = null, hoy }) {
  const quedan = [];
  let lista = [...cambios];
  for (const id of borrar) {
    const k = acciones.find((a) => a.id === id);
    const nueva = k && lista.find((c) => c.origen === "google" && !acciones.some((a) => a.id === c.id) && c.google?.servicio === k.google?.servicio && plano(c.titulo) === plano(k.titulo));
    if (!nueva) {
      quedan.push(id);
      continue;
    }
    lista = lista.filter((c) => c !== nueva);
    const aHoy = nueva.google.lista === hoyId && k.estado === "abierta";
    lista.push({ ...k, ...(aHoy ? { enfoque: hoy, cuando: hoy, noHoy: null } : {}), google: { ...k.google, id: nueva.google.id, lista: nueva.google.lista, origen: nueva.google.lista === hoyId ? k.google.lista : null } });
  }
  return { borrar: quedan, cambios: lista };
}

/**
 * Los cambios de una vuelta, uno por acción: el último manda entero (cada paso se calcula sobre lo que dejó el anterior,
 * `conCambios`). Puro.
 */
export function fundirCambios(cambios = []) {
  const porId = new Map();
  for (const c of cambios) porId.set(c.id, c);
  return [...porId.values()];
}

/** Las acciones con los cambios de esta vuelta puestos (para calcular el paso siguiente sobre lo último). */
export function conCambios(acciones = [], cambios = []) {
  const porId = new Map(cambios.map((c) => [c.id, c]));
  return [...acciones.map((a) => porId.get(a.id) ?? a), ...cambios.filter((c) => !acciones.some((a) => a.id === c.id))];
}
