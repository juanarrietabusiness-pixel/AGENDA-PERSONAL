// ============================================================
// «Se repite» y «Esta vez»: lo que se escoge en el editor, sin escribir una RRULE
//
// Una tarea o una reunión se repite cada día, cada semana (unos días), cada mes o cada año. Lo que vino de antes con
// otra regla (cada dos semanas, el último viernes) se conserva tal cual: «otra».
//
// «Esta vez» es lo que cambia UNA vez de algo que se repite: con quién es, unas notas, otra hora, o que esa semana no
// hay (`veces[AAAA-MM-DD]` del evento; lo lee `estaVez` de agenda.js). Lo de hace más de dos meses se olvida.
//
// Puro: lo usan el editor y los formularios de crear.
// ============================================================

import { CODIGOS, siguiente, tocaEl } from "./recurrencia.js";
import { diaSemana, sumarDias, esHora } from "./fechas.js";

export const TIPOS_REPITE = Object.freeze({ no: "No se repite", diario: "Cada día", semanal: "Cada semana", mensual: "Cada mes", anual: "Cada año" });

/** Lunes primero: el orden en que se enseñan y se escriben los días. */
const enOrden = (dias) => [...new Set(dias)].filter((d) => d >= 0 && d <= 6).sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));

/** La regla de una semana con esos días (0 = domingo … 6 = sábado). */
export const reglaSemanal = (dias) => `FREQ=WEEKLY;BYDAY=${enOrden(dias).map((d) => CODIGOS[d]).join(",")}`;

/** Qué es una regla para el editor: { tipo: no | diario | semanal | mensual | anual | otra, dias }. */
export function leerRepeticion(regla) {
  const r = String(regla ?? "").trim().toUpperCase();
  if (!r) return { tipo: "no", dias: [] };
  if (r === "FREQ=DAILY") return { tipo: "diario", dias: [] };
  const semana = r.match(/^FREQ=WEEKLY;BYDAY=((?:SU|MO|TU|WE|TH|FR|SA)(?:,(?:SU|MO|TU|WE|TH|FR|SA))*)$/);
  if (semana) return { tipo: "semanal", dias: enOrden(semana[1].split(",").map((c) => CODIGOS.indexOf(c))) };
  if (/^FREQ=MONTHLY;BYMONTHDAY=\d{1,2}$/.test(r)) return { tipo: "mensual", dias: [] };
  if (/^FREQ=YEARLY(;BYMONTH=\d{1,2};BYMONTHDAY=\d{1,2})?$/.test(r)) return { tipo: "anual", dias: [] };
  return { tipo: "otra", dias: [] };
}

/** La regla de lo escogido, a partir de la fecha de la primera vez. Null si no se repite (o es «otra»: se conserva). */
export function reglaDeRepeticion(tipo, { dias = [], fecha }) {
  if (tipo === "diario") return "FREQ=DAILY";
  if (tipo === "semanal") return reglaSemanal(dias.length ? dias : [diaSemana(fecha)]);
  if (tipo === "mensual") return `FREQ=MONTHLY;BYMONTHDAY=${Number(fecha.slice(8, 10))}`;
  if (tipo === "anual") return `FREQ=YEARLY;BYMONTH=${Number(fecha.slice(5, 7))};BYMONTHDAY=${Number(fecha.slice(8, 10))}`;
  return null;
}

/** La primera vez que toca, desde `desde` (incluido). */
export function primeraVez(regla, desde) {
  try {
    return tocaEl(regla, desde, desde) ? desde : (siguiente(regla, desde, desde) ?? desde);
  } catch {
    return desde;
  }
}

/**
 * Una tarea con «se repite» escogido: la regla, su `inicio` y el día que la haces en una vez que toca (si la regla es
 * los viernes y la tenías el miércoles, pasa al viernes). Sin repetir, la tarea sin `repite`.
 */
export function tareaQueSeRepite(a, { tipo, dias = [] }, hoy) {
  if (tipo === "no") return { ...a, repite: null };
  if (tipo === "otra") return a;
  const desde = a.cuando ?? a.limite ?? hoy;
  const regla = reglaDeRepeticion(tipo, { dias, fecha: desde });
  const primera = primeraVez(regla, desde);
  const mismo = a.repite?.regla === regla;
  return {
    ...a,
    repite: { ...(mismo ? a.repite : {}), regla, inicio: mismo && a.repite?.inicio ? a.repite.inicio : primera, modo: a.repite?.modo ?? "calendario" },
    cuando: primera,
  };
}

/** Un evento con «se repite» escogido. Sin repetir, vuelve a tener su día (el de esta vez, o el de la primera). */
export function eventoQueSeRepite(e, { tipo, dias = [] }, hoy) {
  if (tipo === "otra") return e;
  if (tipo === "no") {
    if (!e.repite?.regla) return e;
    return { ...e, repite: null, fecha: e.fecha ?? e.dia ?? e.repite.inicio ?? hoy };
  }
  const desde = e.fecha ?? e.dia ?? e.repite?.inicio ?? hoy;
  const regla = reglaDeRepeticion(tipo, { dias, fecha: desde });
  if (e.repite?.regla === regla) return e;
  return { ...e, fecha: null, repite: { regla, inicio: primeraVez(regla, desde) } };
}

const DIAS_QUE_SE_GUARDAN = 62;

/** Lo de esta vez, limpio: { personas, notas, inicio, fin, quitada } con sólo lo que tiene algo; null si nada. */
export function limpiarVez(v) {
  if (!v || typeof v !== "object") return null;
  if (v.quitada) return { quitada: true };
  const personas = (Array.isArray(v.personas) ? v.personas : String(v.personas ?? "").split(/,|\by\b/))
    .map((p) => String(p).trim())
    .filter(Boolean)
    .slice(0, 8);
  const out = {};
  if (personas.length) out.personas = personas;
  const notas = String(v.notas ?? "").trim().slice(0, 2000);
  if (notas) out.notas = notas;
  if (esHora(v.inicio)) {
    out.inicio = v.inicio;
    if (esHora(v.fin) && v.fin > v.inicio) out.fin = v.fin;
  }
  return Object.keys(out).length ? out : null;
}

/** El evento con lo de esa vez guardado en `veces[dia]` (o quitado si quedó vacío); lo muy viejo se olvida. */
export function conEstaVez(e, dia, vez, hoy) {
  const limpio = limpiarVez(vez);
  const corte = sumarDias(hoy, -DIAS_QUE_SE_GUARDAN);
  const veces = Object.fromEntries(Object.entries(e.veces ?? {}).filter(([d]) => d >= corte && d !== dia));
  if (limpio) veces[dia] = limpio;
  const resto = { ...e };
  delete resto.veces;
  return Object.keys(veces).length ? { ...resto, veces } : resto;
}
