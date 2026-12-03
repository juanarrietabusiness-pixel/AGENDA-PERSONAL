// ============================================================
// Google Calendar y Google Tasks, en las dos cuentas de Juan
//
// Juan tiene dos cuentas (la personal y la de la agencia) y cambiar entre una
// y otra le complica. Aquí se conectan LAS DOS (o las que quiera), cada una
// con su permiso, y la agenda las junta:
//
//   · Los EVENTOS de sus calendarios se leen (una copia en `externos`, que el
//     cron repone) y salen en «Hoy»: con hora, como reuniones; de todo el día
//     (feriados, cumpleaños, un viaje), como eventos especiales. Se leen TODOS
//     los calendarios que la cuenta enseña en Google Calendar —también los que
//     otra cuenta le comparte—, o los que Juan escoja: con UNA cuenta basta.
//   · Lo que se agenda en un sombrero se guarda en el calendario que Juan
//     escoja para ese sombrero (`ajustes.guardarEn`; si no, el principal).
//   · Lo que el asistente agenda con hora se CREA en el Google Calendar de la
//     cuenta que lleva ese sombrero; cambiarlo o borrarlo aquí lo cambia allá.
//   · Las TAREAS de los sombreros que Juan escoja van a Google Tasks (a la lista
//     que se llama como su sombrero, si la hay); marcarlas hechas allá las marca
//     aquí, y al revés. Lo que Juan escribe en Google Tasks entra en el sombrero
//     de su lista o, si está en «Mis tareas», en el que diga la IA.
//
// Hace falta un cliente OAuth de Google (GOOGLE_CLIENT_ID y
// GOOGLE_CLIENT_SECRET, secretos del Worker; los pasos en DEPLOY.md). Los
// permisos se guardan CIFRADOS (AES-GCM con una llave que sale del secreto
// del cliente): sin ese secreto no sirven de nada.
//
// La app de Google tiene que estar «en producción»: «en prueba», el permiso
// caduca a los 7 días (pasó en el calendario de marketing con Drive).
// ============================================================

import { aleatorio, huella } from "./sesion.js";
import { hoyEn, horaEn, sumarDias, esFecha, esHora, ZONA } from "../../src/lib/fechas.js";
import { nuevaAccion } from "../../src/lib/metodo.js";
import { sombrerosDe, sombreroDeLista } from "../../src/lib/sombreros.js";

export { sombreroDeLista };
import { clasificar } from "./clasificar.js";
import { ocurrencias } from "../../src/lib/recurrencia.js";
import { claseDeRitmo } from "../../src/lib/semana.js";
import { planDeTraspaso, candidatosACopiar, vueltaDeEventos, vueltaDeTareas, eventoDeGoogle, esSuyo, googleMasNuevo, aplicarDeGoogle, fusionarRepetidas, plano } from "./principal.js";
import { sombreroDeJuancito, SERVICIO as SERVICIO_JUANCITO } from "./juancito.js";
import { buscarEmpresa, empresasConocidas, tituloParaGoogle, leerMarcaHoy } from "../../src/lib/empresas.js";
import { listaHoyDe, cambiosDeHoy, movimientosDeHoy, trasMover, reenlazarMovidas, fundirCambios, conCambios, NOMBRE_LISTA_HOY } from "../../src/lib/listaHoy.js";

export const ALCANCES = ["openid", "email", "https://www.googleapis.com/auth/calendar", "https://www.googleapis.com/auth/tasks"];
const AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const CAL = "https://www.googleapis.com/calendar/v3";
const TASKS = "https://tasks.googleapis.com/tasks/v1";
export const PREFIJO = "google:";
// Cada 2 minutos: con Kairos como principal, lo que se cambia en Google vuelve pronto.
export const MINUTOS_SYNC = 2;

export class ErrorGoogle extends Error {}

export const hayGoogle = (env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

// ── Cifrado de los permisos ──
const enc = new TextEncoder();
async function llave(env) {
  const base = await crypto.subtle.importKey("raw", enc.encode(env.GOOGLE_CLIENT_SECRET), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode("agenda-personal"), info: enc.encode("google-tokens") }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
const aB64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b)));
const deB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export async function cifrar(env, texto) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await llave(env), enc.encode(texto));
  return `${aB64(iv)}.${aB64(c)}`;
}
export async function descifrar(env, guardado) {
  const [iv, c] = String(guardado ?? "").split(".");
  const p = await crypto.subtle.decrypt({ name: "AES-GCM", iv: deB64(iv) }, await llave(env), deB64(c));
  return new TextDecoder().decode(p);
}

// ── Conectar ──
export async function iniciar(env, almacen, origen) {
  if (!hayGoogle(env)) throw new ErrorGoogle("Falta configurar Google: pon GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET en Cloudflare.");
  const estado = aleatorio(16);
  await almacen.crearPendiente({ estadoHash: await huella(estado), servicio: "google", verificador: "-", caduca: new Date(Date.now() + 10 * 60_000).toISOString() });
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: `${origen}/api/google/vuelta`,
    response_type: "code",
    scope: ALCANCES.join(" "),
    access_type: "offline",
    prompt: "consent select_account",
    state: estado,
  });
  return `${AUTH}?${q}`;
}

async function pedirToken(env, cuerpo) {
  const res = await fetch(TOKEN, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...cuerpo }).toString() });
  const j = await res.json().catch(() => null);
  if (!res.ok || !j?.access_token) throw new ErrorGoogle(j?.error === "invalid_grant" ? "Google retiró el permiso: vuelve a conectar esa cuenta." : `Google no dio el permiso (${j?.error_description ?? j?.error ?? res.status}).`);
  return j;
}

/** La vuelta: canjea el código, sabe qué cuenta es y la guarda (con sus permisos cifrados). */
export async function terminar(env, almacen, { code, state, origen }) {
  const p = state ? await almacen.tomarPendiente(await huella(state)) : null;
  if (!p || p.servicio !== "google") throw new ErrorGoogle("El permiso caducó o no es de esta sesión. Vuelve a pulsar «Conectar Google».");
  const t = await pedirToken(env, { grant_type: "authorization_code", code: String(code ?? ""), redirect_uri: `${origen}/api/google/vuelta` });
  const yo = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${t.access_token}` } }).then((r) => r.json()).catch(() => null);
  const cuenta = String(yo?.email ?? "").toLowerCase();
  if (!cuenta) throw new ErrorGoogle("Google no dijo qué cuenta es.");
  const servicio = `${PREFIJO}${cuenta}`;
  const previa = (await almacen.conexion(servicio))?.datos;
  if (!t.refresh_token && !previa?.renovacion) throw new ErrorGoogle("Google no dio un permiso duradero. Quita el acceso de la agenda en tu cuenta de Google y conecta otra vez.");
  const otras = (await almacen.conexiones()).filter((c) => c.servicio.startsWith(PREFIJO) && c.servicio !== servicio);
  const estado = await almacen.estado();
  // La primera cuenta lleva todos los sombreros (menos el de Juancito Ads, cuyas tareas viven allá); las demás, ninguno hasta que Juan escoja.
  const todos = sombrerosDe(estado.ajustes);
  const ajustes = previa?.ajustes ?? (otras.length ? { eventosDe: [], tareasDe: [] } : { eventosDe: todos.map((s) => s.id), tareasDe: todos.filter((s) => s.fuente !== "juancito-ads").map((s) => s.id) });
  await almacen.guardarConexion(servicio, {
    cuenta,
    renovacion: t.refresh_token ? await cifrar(env, t.refresh_token) : previa.renovacion,
    acceso: await cifrar(env, t.access_token),
    caduca: Date.now() + (Number(t.expires_in) || 3600) * 1000,
    ajustes,
  }, { error: null });
  return cuenta;
}

async function token(env, almacen, servicio) {
  const c = await almacen.conexion(servicio);
  const d = c?.datos;
  if (!d?.renovacion) throw new ErrorGoogle("Esa cuenta de Google no está conectada.");
  if (d.caduca - Date.now() > 60_000) return descifrar(env, d.acceso);
  try {
    const t = await pedirToken(env, { grant_type: "refresh_token", refresh_token: await descifrar(env, d.renovacion) });
    await almacen.guardarConexion(servicio, { ...d, acceso: await cifrar(env, t.access_token), caduca: Date.now() + (Number(t.expires_in) || 3600) * 1000 }, { error: null });
    return t.access_token;
  } catch (e) {
    await almacen.marcarConexion(servicio, { error: e.message });
    throw e;
  }
}

async function api(env, almacen, servicio, url, { method = "GET", body, faltaEsNull = false } = {}) {
  const acceso = await token(env, almacen, servicio);
  const res = await fetch(url, { method, headers: { authorization: `Bearer ${acceso}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 204 || (method === "DELETE" && (res.ok || res.status === 410 || res.status === 404))) return null;
  // Lo que ya no existe allá (borrado o movido), cuando se pregunta justo eso.
  if (faltaEsNull && (res.status === 404 || res.status === 410)) return null;
  const j = await res.json().catch(() => null);
  if (!res.ok) throw new ErrorGoogle(`Google (${res.status}): ${j?.error?.message ?? "no se pudo"}`);
  // Salió bien aunque no traiga cuerpo: no es lo mismo que «ya no existe» (null).
  return j ?? {};
}

// ── De Google a la agenda (puro) ──

/** Un evento de Google → { id, tipo, dia, inicio, fin, titulo, … } en la hora de Panamá. */
export function deEventoGoogle(e, { cuenta, calendario, calendarioNombre = null, color = null, zona = ZONA }) {
  const todoElDia = Boolean(e.start?.date);
  const ini = todoElDia ? null : new Date(e.start?.dateTime);
  const fin = todoElDia ? null : new Date(e.end?.dateTime);
  const dia = todoElDia ? e.start.date : hoyEn(zona, ini);
  if (!esFecha(dia)) return null;
  return {
    id: e.id,
    tipo: "evento",
    dia,
    inicio: todoElDia ? null : horaEn(zona, ini),
    fin: todoElDia ? null : horaEn(zona, fin),
    titulo: String(e.summary ?? "(sin título)").slice(0, 200),
    notas: String(e.description ?? "").slice(0, 1000),
    lugar: String(e.location ?? "").slice(0, 200),
    todoElDia,
    cuenta,
    calendario,
    calendarioNombre,
    color,
    enlace: e.htmlLink ?? null,
    conGente: Array.isArray(e.attendees) && e.attendees.length > 1,
    // De qué serie es (si se repite): lo que Juan decida de una vez vale para todas.
    serie: e.recurringEventId ?? null,
    // Para Kairos como principal: cuándo cambió allá, si es suyo (lo creó él y no es una invitación), qué clase de
    // evento es para Google (cumpleaños de contactos, fuera de la oficina…) y, si lo creó Kairos, de qué evento.
    actualizado: e.updated ?? null,
    propio: Boolean(e.organizer?.self !== false && (e.creator?.self || e.organizer?.self)),
    tipoGoogle: e.eventType ?? "default",
    kairos: e.extendedProperties?.private?.kairos ?? null,
  };
}

/**
 * Un evento de la agenda → el cuerpo de Google. Lo de todo el día (00:00–23:59: un especial, o uno con la hora por
 * definir) va como día. Al cambiarlo (PATCH) se borra lo otro: si no, pasar de «todo el día» a una hora choca.
 */
export function aEventoGoogle(e, zona = ZONA, { parche = false } = {}) {
  const dia = e.fecha ?? e.repite?.inicio;
  const todoElDia = e.inicio === "00:00" && e.fin === "23:59";
  const cuerpo = {
    summary: e.titulo,
    description: [e.notas, "— Agenda personal"].filter(Boolean).join("\n\n"),
    start: todoElDia ? { date: dia, ...(parche ? { dateTime: null, timeZone: null } : {}) } : { dateTime: `${dia}T${e.inicio}:00`, timeZone: zona, ...(parche ? { date: null } : {}) },
    end: todoElDia ? { date: sumarDias(dia, 1), ...(parche ? { dateTime: null, timeZone: null } : {}) } : { dateTime: `${dia}T${e.fin}:00`, timeZone: zona, ...(parche ? { date: null } : {}) },
  };
  if (!e.fecha && e.repite?.regla) cuerpo.recurrence = [`RRULE:${e.repite.regla}`];
  // Qué evento de Kairos es: así un borrado que no llegó allá se reconoce y se termina.
  if (e.id) cuerpo.extendedProperties = { private: { kairos: String(e.id) } };
  return cuerpo;
}

/** Una acción → una tarea de Google (la fecha va como día: Google Tasks no guarda la hora). */
export function aTareaGoogle(a) {
  const dia = a.limite ?? a.cuando;
  return {
    // Lo de una empresa sube con su #Empresa al final: en Google Tasks no hay otra forma de saberlo.
    title: tituloParaGoogle(a),
    notes: [a.notas, a.hora && esHora(a.hora) ? `A las ${a.hora}` : null].filter(Boolean).join("\n") || undefined,
    ...(dia ? { due: `${dia}T00:00:00.000Z` } : {}),
    status: a.estado === "hecha" ? "completed" : "needsAction",
  };
}

/** Un calendario de la lista de la cuenta → { id, nombre, principal, escribir, visible, color }. Puro. */
export function deCalendarioGoogle(c) {
  return {
    id: String(c.id),
    nombre: String(c.summaryOverride || c.summary || c.id).slice(0, 80),
    principal: Boolean(c.primary),
    escribir: c.accessRole === "owner" || c.accessRole === "writer",
    // Suyo de verdad (no compartido por otro): de aquí se puede traer lo que es sólo suyo.
    propio: c.accessRole === "owner",
    visible: c.selected !== false && !c.hidden,
    color: /^#[0-9a-fA-F]{6}$/.test(c.backgroundColor ?? "") ? c.backgroundColor : null,
  };
}

/** Qué calendarios se leen: los que Juan escogió (`ajustes.leer`) o, si no escogió, los que ve en Google Calendar. */
export function calendariosALeer(lista, ajustes = {}) {
  if (!lista?.length) return ["primary"];
  if (Array.isArray(ajustes.leer)) return ajustes.leer.filter((id) => lista.some((c) => c.id === id));
  return lista.filter((c) => c.visible).map((c) => c.id);
}

/** En qué calendario se guarda lo de un sombrero: el escogido, si se puede escribir en él; si no, el principal. */
export function calendarioParaGuardar(datos, sombrero) {
  const escogido = datos?.ajustes?.guardarEn?.[sombrero];
  const lista = datos?.lista ?? [];
  if (escogido && (!lista.length || lista.some((c) => c.id === escogido && c.escribir))) return escogido;
  return "primary";
}


/** La lista de Google Tasks donde va una tarea de ese sombrero: la enlazada con él (o la que se llama como él); si no, la de siempre. */
export function listaParaSombrero(listas, sombrero, sombreros, enlaces = {}) {
  const todas = listas ?? [];
  const fija = todas.find((l) => enlaces?.[l.id] === sombrero);
  return (fija ?? todas.find((l) => sombreroDeLista(l, sombreros, enlaces) === sombrero))?.id ?? "@default";
}

const HORAS_LISTA = 6;

/** La lista de calendarios de una cuenta, recordada unas horas (cambia poco). Devuelve los datos puestos al día. */
async function conLista(env, almacen, c, forzar) {
  const d = c.datos;
  if (!forzar && d.lista?.length && Date.now() - (d.listaAl ?? 0) < HORAS_LISTA * 3_600_000) return d;
  const r = await api(env, almacen, c.servicio, `${CAL}/users/me/calendarList?minAccessRole=reader&maxResults=250`);
  const lista = (r?.items ?? []).filter((x) => !x.deleted).map(deCalendarioGoogle);
  let listasTareas = d.listasTareas ?? [];
  try {
    const t = await api(env, almacen, c.servicio, `${TASKS}/users/@me/lists?maxResults=100`);
    listasTareas = (t?.items ?? []).map((x) => ({ id: String(x.id), nombre: String(x.title ?? "").slice(0, 80) }));
  } catch {
    /* sin las listas, todo a la de siempre */
  }
  const fresca = (await almacen.conexion(c.servicio))?.datos ?? d;
  const nuevos = { ...fresca, lista, listasTareas, listaAl: Date.now() };
  await almacen.guardarConexion(c.servicio, nuevos);
  return nuevos;
}

/** Las cuentas de Google conectadas, con sus ajustes. */
export async function cuentas(almacen) {
  return (await almacen.conexiones()).filter((c) => c.servicio.startsWith(PREFIJO) && c.datos?.renovacion);
}

/** Qué cuenta lleva los eventos (o las tareas) de un sombrero. */
const cuentaPara = (lista, sombrero, que) => lista.find((c) => (c.datos.ajustes?.[que] ?? []).includes(sombrero)) ?? null;

// ── Escribir allá ──
export async function crearEvento(env, almacen, evento, lista) {
  // Sin sombrero también va a Google (a la primera cuenta): con Kairos de principal, Google tiene que tenerlo todo.
  const c = cuentaPara(lista, evento.sombrero, "eventosDe") ?? (evento.sombrero ? null : lista[0] ?? null);
  if (!c) return null;
  const cal = calendarioParaGuardar(c.datos, evento.sombrero);
  const r = await api(env, almacen, c.servicio, `${CAL}/calendars/${encodeURIComponent(cal)}/events`, { method: "POST", body: aEventoGoogle(evento) });
  return { cuenta: c.datos.cuenta, servicio: c.servicio, calendario: cal, id: r.id };
}
export const actualizarEvento = (env, almacen, evento) =>
  api(env, almacen, evento.google.servicio, `${CAL}/calendars/${encodeURIComponent(evento.google.calendario ?? "primary")}/events/${encodeURIComponent(evento.google.id)}`, { method: "PATCH", body: aEventoGoogle(evento, ZONA, { parche: true }) });
export const borrarEvento = (env, almacen, evento) =>
  api(env, almacen, evento.google.servicio, `${CAL}/calendars/${encodeURIComponent(evento.google.calendario ?? "primary")}/events/${encodeURIComponent(evento.google.id)}`, { method: "DELETE" });

export async function crearTarea(env, almacen, accion, cuentasG) {
  const c = cuentaPara(cuentasG, accion.sombrero, "tareasDe") ?? (accion.sombrero ? null : cuentasG[0] ?? null);
  if (!c) return null;
  const perfil = await almacen.perfil();
  const lista = listaParaSombrero(c.datos.listasTareas, accion.sombrero, sombrerosDe(perfil?.ajustes), c.datos.ajustes?.listas);
  const r = await api(env, almacen, c.servicio, `${TASKS}/lists/${encodeURIComponent(lista)}/tasks`, { method: "POST", body: aTareaGoogle(accion) });
  return { cuenta: c.datos.cuenta, servicio: c.servicio, lista, id: r.id };
}
export const actualizarTarea = (env, almacen, accion) =>
  api(env, almacen, accion.google.servicio, `${TASKS}/lists/${encodeURIComponent(accion.google.lista ?? "@default")}/tasks/${encodeURIComponent(accion.google.id)}`, { method: "PATCH", body: aTareaGoogle(accion) });
export const borrarTarea = (env, almacen, accion) =>
  api(env, almacen, accion.google.servicio, `${TASKS}/lists/${encodeURIComponent(accion.google.lista ?? "@default")}/tasks/${encodeURIComponent(accion.google.id)}`, { method: "DELETE" });

// ── Tu semana de Kairos, publicada en un calendario aparte ──
//
// La semana tipo vive en Kairos; para verla en el teléfono, se publica en un calendario propio de la cuenta («Kairos ·
// Bloques»), sólo de ida: lo que se cambie allá se reescribe al cambiar la semana aquí. Ese calendario NO se lee de
// vuelta (saldría dos veces). Cada bloque guarda su evento y una huella: sólo se toca lo que cambió.

export const NOMBRE_CAL_SEMANA = "Kairos · Bloques";
const huellaBloque = (e) => JSON.stringify([e.titulo, e.inicio, e.fin, e.repite?.regla, e.repite?.inicio, e.sombrero, claseDeRitmo(e)]);

/** Un bloque (o recordatorio) de la semana → un evento que se repite. Puro. */
export function aEventoBloque(e, sombreros = [], zona = ZONA) {
  const regla = e.repite.regla;
  const desde = e.repite.inicio ?? "2026-01-05";
  let primera = desde;
  try {
    primera = ocurrencias(regla, desde, desde, sumarDias(desde, 14), { max: 1 })[0] ?? desde;
  } catch {
    /* una regla rara: desde su inicio */
  }
  const nombre = sombreros.find((s) => s.id === e.sombrero)?.nombre;
  const recordatorio = claseDeRitmo(e) === "recordatorio";
  return {
    summary: e.titulo,
    description: [nombre ? `${recordatorio ? "Recordatorio" : "Bloque"} de ${nombre}.` : null, "De tu semana en Kairos: cámbialo allá, aquí se reescribe."].filter(Boolean).join("\n"),
    start: { dateTime: `${primera}T${e.inicio}:00`, timeZone: zona },
    end: { dateTime: `${primera}T${e.fin}:00`, timeZone: zona },
    recurrence: [`RRULE:${regla}`],
    transparency: recordatorio ? "transparent" : "opaque",
    reminders: { useDefault: false, overrides: [] },
  };
}

const cuentaQuePublica = async (almacen) => (await cuentas(almacen)).find((c) => c.datos.semana?.calendario) ?? null;

/** Pone al día el calendario «Kairos · Bloques» con la semana de ahora (si se está publicando). */
export async function publicarSemana(env, almacen, { ritmo = [], ajustes = {} } = {}) {
  if (!hayGoogle(env)) return { ok: false, motivo: "sin-google" };
  const c = await cuentaQuePublica(almacen);
  if (!c) return { ok: true, saltada: true };
  const sem = c.datos.semana;
  const cal = encodeURIComponent(sem.calendario);
  const eventos = { ...(sem.eventos ?? {}) };
  const sombreros = sombrerosDe(ajustes);
  const vivos = (ritmo ?? []).filter((e) => e.id && e.repite?.regla && e.inicio && e.fin);
  let cambios = 0;
  for (const e of vivos.slice(0, 120)) {
    const h = huellaBloque(e);
    const prev = eventos[e.id];
    if (prev?.huella === h) continue;
    // Si se borró a mano allá, se vuelve a crear.
    const puesto = prev?.id ? await api(env, almacen, c.servicio, `${CAL}/calendars/${cal}/events/${encodeURIComponent(prev.id)}`, { method: "PUT", body: aEventoBloque(e, sombreros), faltaEsNull: true }) : null;
    if (!puesto) {
      const r = await api(env, almacen, c.servicio, `${CAL}/calendars/${cal}/events`, { method: "POST", body: aEventoBloque(e, sombreros) });
      eventos[e.id] = { id: r.id };
    }
    eventos[e.id] = { ...eventos[e.id], huella: h };
    cambios++;
  }
  for (const [id, ev] of Object.entries(eventos)) {
    if (vivos.some((e) => e.id === id)) continue;
    await api(env, almacen, c.servicio, `${CAL}/calendars/${cal}/events/${encodeURIComponent(ev.id)}`, { method: "DELETE" });
    delete eventos[id];
    cambios++;
  }
  const fresca = (await almacen.conexion(c.servicio))?.datos ?? c.datos;
  await almacen.guardarConexion(c.servicio, { ...fresca, semana: { ...sem, eventos } }, { error: null });
  return { ok: true, cambios };
}

/** Empezar a publicar: crea el calendario «Kairos · Bloques» en la cuenta (la primera conectada) y lo llena. */
export async function empezarAPublicar(env, almacen, perfil) {
  const lista = await cuentas(almacen);
  if (!lista.length) throw new ErrorGoogle("Conecta tu cuenta de Google primero (Ajustes → Google).");
  const c = lista.find((x) => x.datos.semana?.calendario) ?? lista[0];
  if (!c.datos.semana?.calendario) {
    const cal = await api(env, almacen, c.servicio, `${CAL}/calendars`, { method: "POST", body: { summary: NOMBRE_CAL_SEMANA, description: "Tu semana tipo de Kairos (bloques y recordatorios). Se cambia desde la agenda.", timeZone: perfil?.ajustes?.zona ?? ZONA } });
    const fresca = (await almacen.conexion(c.servicio))?.datos ?? c.datos;
    await almacen.guardarConexion(c.servicio, { ...fresca, semana: { calendario: cal.id, eventos: {} } });
  }
  return publicarSemana(env, almacen, perfil);
}

/** Dejar de publicar: se borra el calendario «Kairos · Bloques» (con todo lo suyo). */
export async function dejarDePublicar(env, almacen) {
  const c = await cuentaQuePublica(almacen);
  if (!c) return { ok: true };
  await api(env, almacen, c.servicio, `${CAL}/calendars/${encodeURIComponent(c.datos.semana.calendario)}`, { method: "DELETE" }).catch(() => null);
  const fresca = (await almacen.conexion(c.servicio))?.datos ?? c.datos;
  const { semana: _, ...resto } = fresca;
  await almacen.guardarConexion(c.servicio, resto);
  return { ok: true };
}

// ── Leer de allá ──

/**
 * Las tareas de Google → aquí. Puro: lo hecho allá se marca hecho; lo nuevo y abierto de allá entra en el sombrero de
 * su lista (o sin sombrero: lo pone después la IA).
 */
export function cambiosDesdeGoogle(tareas, acciones, { hoy, cuenta, servicio, sombrero = null, lista = "@default", empresas = [], sombreroEmpresas = null, deHoy = false }) {
  const porId = new Map(acciones.filter((a) => a.google?.id).map((a) => [a.google.id, a]));
  const cambios = [];
  const usadas = new Set();
  for (const t of tareas) {
    if (!t?.id || t.deleted) continue;
    const local = porId.get(t.id);
    const hecha = t.status === "completed";
    if (local) {
      if (hecha && local.estado === "abierta") cambios.push({ ...local, estado: "hecha", hechaEl: hoy });
      else if (!hecha && local.estado === "hecha") cambios.push({ ...local, estado: "abierta", hechaEl: null });
      continue;
    }
    if (hecha || !String(t.title ?? "").trim()) continue;
    // «Revisar copys #Feria del Lente»: va a esa empresa (y a su sombrero), sin el # en el título. «#hoy» (o escrita en
    // la lista «Hoy»): una de tus 3 de hoy.
    const marca = leerMarcaHoy(t.title);
    const { titulo, cliente } = buscarEmpresa(marca.titulo, empresas);
    const estrella = deHoy || marca.hoy;
    // ¿Es una de aquí que perdió su enlace? Se vuelve a enlazar en vez de crear otra (así se duplicaban).
    const suya = acciones.find((a) => !a.google?.id && a.estado === "abierta" && !usadas.has(a.id) && (plano(a.titulo) === plano(t.title) || plano(a.titulo) === plano(titulo)));
    if (suya) {
      usadas.add(suya.id);
      cambios.push({ ...suya, google: { cuenta, servicio, lista, id: t.id } });
      continue;
    }
    // La fecha de Google Tasks es CUÁNDO la haces, no una fecha límite (rojo sólo es un límite real que se pasó).
    const due = t.due ? String(t.due).slice(0, 10) : null;
    cambios.push(nuevaAccion({ titulo: titulo || t.title, notas: t.notes ?? "", sombrero: cliente ? (sombreroEmpresas ?? sombrero) : sombrero, cliente, lista: "siguientes", cuando: estrella ? hoy : due, ...(estrella ? { enfoque: hoy } : {}), google: { cuenta, servicio, lista, id: t.id }, origen: "google" }, hoy));
  }
  return cambios;
}

/** La vuelta del cron: eventos de los próximos dos meses y tareas, de cada cuenta. */
export async function sincronizar(env, almacen, { hoy, forzar = false } = {}) {
  if (!hayGoogle(env)) return { ok: false, motivo: "sin-google" };
  const lista = await cuentas(almacen);
  let total = 0;
  // Lo repetido (dos copias de lo mismo) se junta antes de leer.
  try {
    total += await limpiarRepetidas(almacen);
  } catch {
    /* no tumba la vuelta */
  }
  for (const cuenta of lista) {
    // Una vuelta a la vez por cuenta: se aparta poniendo la hora antes de empezar (a mano, siempre).
    const antesDe = new Date(forzar ? Date.now() + 1000 : Date.now() - MINUTOS_SYNC * 60_000).toISOString();
    if (!(await almacen.reservarSync(cuenta.servicio, antesDe))) continue;
    let c = cuenta;
    const fallos = [];
    try {
      const desde = sumarDias(hoy, -7);
      const hasta = sumarDias(hoy, 62);
      const filas = [];
      let datos = c.datos;
      try {
        datos = await conLista(env, almacen, c, forzar);
      } catch {
        /* sin la lista se lee el principal, como antes */
      }
      const leidosCal = new Set();
      for (const cal of calendariosALeer(datos.lista, datos.ajustes).filter((id) => id !== datos.semana?.calendario).slice(0, 15)) {
        const info = datos.lista?.find((x) => x.id === cal);
        const nombre = info?.nombre ?? null;
        try {
          const q = new URLSearchParams({ timeMin: `${desde}T00:00:00-05:00`, timeMax: `${hasta}T23:59:59-05:00`, singleEvents: "true", orderBy: "startTime", maxResults: "250" });
          const r = await api(env, almacen, c.servicio, `${CAL}/calendars/${encodeURIComponent(cal)}/events?${q}`);
          for (const e of r?.items ?? []) {
            if (e.status === "cancelled") continue;
            const x = deEventoGoogle(e, { cuenta: datos.cuenta, calendario: cal, calendarioNombre: nombre, color: info?.color ?? null });
            if (x) filas.push({ ...x, servicio: c.servicio, calPropio: info ? Boolean(info.propio) : cal === "primary" });
          }
          // Con 250 o más, la ventana pudo quedar cortada: entonces no se da nada por borrado en ese calendario.
          if ((r?.items ?? []).length < 250) leidosCal.add(`${c.servicio}|${cal}`);
        } catch (e) {
          // Un calendario que falla (compartido y retirado) no tumba los demás.
          fallos.push(`${nombre ?? cal}: ${e.message}`);
        }
      }
      // La copia se repone ENTERA: lo de un calendario que se dejó de ver (o de fuera de la ventana) no se queda.
      await almacen.reemplazarExternos(c.servicio, { desde: "0000-01-01", hasta: "9999-12-31" }, filas);
      const dos = datos.principal?.estado === "dos";
      // Kairos es el principal: lo que se cambió o borró en Google vuelve; lo nuevo y suyo de allá pasa a Kairos.
      if (dos) {
        try {
          total += await eventosEnDosSentidos(env, almacen, { datos, filas, leidosCal, desde, hasta, hoy });
        } catch (e) {
          fallos.push(`la vuelta de los eventos: ${e.message}`);
        }
      }
      c = { ...c, datos };
      if ((c.datos.ajustes?.tareasDe ?? []).length) {
        let estado = await almacen.estado();
        const sombreros = sombrerosDe(estado.ajustes);
        // En los dos sentidos se piden también las borradas: borrar allá borra aquí.
        const q = new URLSearchParams({ showCompleted: "true", showHidden: "true", maxResults: "100", ...(dos ? { showDeleted: "true" } : {}) });
        const enlaces = c.datos.ajustes?.listas ?? {};
        // La lista «Hoy» de Google Tasks = tus 3 de hoy (la ★ de Google no sale por su API). Si no existe, se crea UNA
        // vez: si Juan la borra, no vuelve.
        let listasT = c.datos.listasTareas ?? [];
        let hoyId = listaHoyDe(listasT, enlaces);
        if (!hoyId && !c.datos.hoyCreada && listasT.length) {
          try {
            const nueva = await api(env, almacen, c.servicio, `${TASKS}/users/@me/lists`, { method: "POST", body: { title: NOMBRE_LISTA_HOY } });
            if (nueva?.id) {
              hoyId = String(nueva.id);
              listasT = [...listasT, { id: hoyId, nombre: NOMBRE_LISTA_HOY }];
            }
          } catch {
            /* sin la lista «Hoy», la ★ sigue funcionando en Kairos */
          }
          c = { ...c, datos: { ...((await almacen.conexion(c.servicio))?.datos ?? c.datos), listasTareas: listasT, hoyCreada: true } };
          await almacen.guardarConexion(c.servicio, c.datos);
        }
        // Una vez: la fecha de lo que vino de Google Tasks era CUÁNDO hacerlo, no una fecha límite (salía en rojo al pasar).
        if (!c.datos.fechaComoCuando) {
          const pasar = estado.acciones.filter((a) => a.origen === "google" && a.google?.servicio === c.servicio && a.estado === "abierta" && a.limite && !a.cuando).map((a) => ({ ...a, cuando: a.limite, limite: null }));
          if (pasar.length) await almacen.lote(pasar.map((a) => almacen.sentenciaElemento("accion", a)));
          c = { ...c, datos: { ...((await almacen.conexion(c.servicio))?.datos ?? c.datos), fechaComoCuando: true } };
          await almacen.guardarConexion(c.servicio, c.datos);
          if (pasar.length) estado = await almacen.estado();
        }
        const listas = (listasT.length ? listasT : [{ id: "@default", nombre: "" }]).filter((l) => enlaces[l.id] !== "no").slice(0, 10);
        let cambios = [];
        let borrar = [];
        let subir = [];
        const porLista = {};
        const vigencias = dos ? await almacen.vigencias("accion") : new Map();
        const ligadas = new Set(estado.acciones.map((a) => a.google?.id).filter(Boolean));
        // Las empresas (de Juancito Ads y las que ya llevan las tareas): «#dcasa» en una tarea de allá la lleva a la suya.
        const datosJ = (await almacen.conexion(SERVICIO_JUANCITO))?.datos;
        const empresas = empresasConocidas(datosJ?.conectada ? (datosJ.clientes ?? []) : [], estado.acciones);
        const sombreroEmpresas = sombreroDeJuancito(estado.ajustes);
        for (const l of listas) {
          const r = await api(env, almacen, c.servicio, `${TASKS}/lists/${encodeURIComponent(l.id)}/tasks?${q}`);
          const items = r?.items ?? [];
          porLista[l.id] = items;
          const ya = [...estado.acciones, ...cambios];
          if (dos) {
            const v = vueltaDeTareas({ tareas: items, acciones: estado.acciones, vigencias, hoy, empresas, sombreroEmpresas });
            cambios = [...cambios, ...v.actualizar];
            borrar.push(...v.borrar);
            subir.push(...v.subir);
          }
          const nuevas = dos ? items.filter((t) => !ligadas.has(t.id)) : items;
          cambios = [...cambios, ...cambiosDesdeGoogle(nuevas, ya, { hoy, cuenta: c.datos.cuenta, servicio: c.servicio, sombrero: sombreroDeLista(l, sombreros, enlaces), lista: l.id, empresas, sombreroEmpresas, deHoy: l.id === hoyId })];
        }
        // Lo que Google movió de lista con otro id es la misma tarea (no se borra y se crea otra); y la lista «Hoy»: lo
        // que entró allá queda con ★, lo que salió la pierde. Cada paso, sobre lo que dejó el anterior.
        ({ borrar, cambios } = reenlazarMovidas({ borrar, cambios, acciones: estado.acciones, hoyId, hoy }));
        cambios = fundirCambios([...cambios, ...cambiosDeHoy({ porLista, hoyId, acciones: conCambios(estado.acciones, cambios), hoy })]);
        const ultimas = conCambios(estado.acciones, cambios);
        subir = subir.map((a) => ultimas.find((x) => x.id === a.id) ?? a);
        for (const a of subir.slice(0, 10)) await actualizarTarea(env, almacen, a).catch(() => null);
        if (borrar.length) await almacen.lote(borrar.map((id) => almacen.sentenciaBorrar("accion", id)));
        total += borrar.length;
        // Lo nuevo sin sombrero (escrito en «Mis tareas»): que lo ponga la IA. Una vez, también lo que entró antes en el
        // primer sombrero por defecto (así salían en Artístico).
        const antes = !c.datos.reclasificado
          ? estado.acciones.filter((a) => a.origen === "google" && a.estado === "abierta" && a.sombrero === c.datos.ajustes.tareasDe[0]).map((a) => ({ ...a, sombrero: null }))
          : [];
        try {
          const puestas = await clasificar(env, almacen, [...cambios.filter((a) => !a.sombrero && a.origen === "google"), ...antes], estado);
          const porId = new Map(puestas.map((a) => [a.id, a]));
          cambios = [...cambios.map((a) => porId.get(a.id) ?? a), ...puestas.filter((a) => !cambios.some((x) => x.id === a.id))];
          if (antes.length) await almacen.guardarConexion(c.servicio, { ...((await almacen.conexion(c.servicio))?.datos ?? c.datos), reclasificado: true });
        } catch {
          /* sin IA se quedan sin sombrero: Juan las pone con un toque */
        }
        if (cambios.length) await almacen.lote(cambios.map((a) => almacen.sentenciaElemento("accion", a)));
        total += cambios.length;
        // Kairos → Google: lo de ★ hoy va a la lista «Hoy»; lo que está allá sin ★ de hoy vuelve a su lista.
        if (hoyId) {
          const actuales = conCambios(estado.acciones, cambios).filter((a) => !borrar.includes(a.id));
          const otras = listasT.filter((l) => l.id !== hoyId);
          const listaDe = (a) => {
            const id = listaParaSombrero(otras, a.sombrero, sombreros, enlaces);
            return id === "@default" ? null : id;
          };
          const movidas = [];
          for (const m of movimientosDeHoy({ acciones: actuales, hoyId, hoy, servicio: c.servicio, listaDe }).slice(0, 8)) {
            try {
              const r = await api(env, almacen, c.servicio, `${TASKS}/lists/${encodeURIComponent(m.desde)}/tasks/${encodeURIComponent(m.accion.google.id)}/move?destinationTasklist=${encodeURIComponent(m.hacia)}`, { method: "POST" });
              movidas.push(trasMover(m.accion, { desde: m.desde, hacia: m.hacia, hoyId, id: r?.id && String(r.id) !== m.accion.google.id ? String(r.id) : null }));
            } catch {
              /* la siguiente vuelta lo intenta otra vez */
            }
          }
          if (movidas.length) await almacen.lote(movidas.map((a) => almacen.sentenciaElemento("accion", a)));
          total += movidas.length;
        }
      }
      await almacen.marcarConexion(c.servicio, { sincronizado: new Date().toISOString(), error: fallos.length ? `No pude leer ${fallos.join("; ")}`.slice(0, 500) : null });
    } catch (e) {
      await almacen.marcarConexion(c.servicio, { error: e.message });
    }
  }
  return { ok: true, cambios: total };
}

// ── Kairos como principal: traer, copiar y los dos sentidos ──

const DIAS_TRAER = 366;
const TANDA_COPIAR = 25;

/** Un calendario en un rango, con todas sus páginas (hasta `paginas`). */
async function leerCalendario(env, almacen, servicio, cal, desde, hasta, { paginas = 4 } = {}) {
  const items = [];
  let pagina = null;
  for (let i = 0; i < paginas; i++) {
    const q = new URLSearchParams({ timeMin: `${desde}T00:00:00-05:00`, timeMax: `${hasta}T23:59:59-05:00`, singleEvents: "true", orderBy: "startTime", maxResults: "2500", ...(pagina ? { pageToken: pagina } : {}) });
    const r = await api(env, almacen, servicio, `${CAL}/calendars/${encodeURIComponent(cal)}/events?${q}`);
    items.push(...(r?.items ?? []));
    pagina = r?.nextPageToken;
    if (!pagina) break;
  }
  return items;
}

/** El evento principal de una serie → { regla, fecha, inicio, fin, todoElDia, titulo }. Puro. */
export function maestroDeGoogle(m, zona = ZONA) {
  const regla = (m?.recurrence ?? []).find((r) => /^RRULE:/i.test(r))?.replace(/^RRULE:/i, "") ?? null;
  const todo = Boolean(m?.start?.date);
  const ini = todo ? null : new Date(m?.start?.dateTime);
  const fin = todo ? null : new Date(m?.end?.dateTime);
  return {
    regla,
    todoElDia: todo,
    fecha: todo ? m.start.date : hoyEn(zona, ini),
    inicio: todo ? null : horaEn(zona, ini),
    fin: todo ? null : horaEn(zona, fin),
    titulo: m?.summary ? String(m.summary).slice(0, 200) : null,
  };
}

/**
 * «Guardar en Kairos lo que viene de Google»: lee un año de todos los calendarios y la regla de cada serie suya, y
 * dice qué pasaría a Kairos. NO guarda nada (la pantalla lo pone, y su semana tipo no se pisa con una copia vieja).
 */
export async function traerDeGoogle(env, almacen, { hoy }) {
  if (!hayGoogle(env)) throw new ErrorGoogle("Falta configurar Google.");
  const lista = await cuentas(almacen);
  if (!lista.length) throw new ErrorGoogle("Conecta tu cuenta de Google primero.");
  const estado = await almacen.estado();
  const desde = sumarDias(hoy, -7);
  const hasta = sumarDias(hoy, DIAS_TRAER);
  const instancias = [];
  const maestros = new Map();
  const fallos = [];
  const guardarEn = {};
  for (const c of lista) {
    let datos = c.datos;
    try {
      datos = await conLista(env, almacen, c, true);
    } catch {
      /* sin la lista, el principal */
    }
    guardarEn[c.servicio] = datos.ajustes?.guardarEn ?? {};
    for (const cal of calendariosALeer(datos.lista, datos.ajustes).filter((id) => id !== datos.semana?.calendario).slice(0, 15)) {
      const info = datos.lista?.find((x) => x.id === cal);
      try {
        for (const e of await leerCalendario(env, almacen, c.servicio, cal, desde, hasta)) {
          if (e.status === "cancelled") continue;
          const x = deEventoGoogle(e, { cuenta: datos.cuenta, calendario: cal, calendarioNombre: info?.nombre ?? null, color: info?.color ?? null });
          if (x) instancias.push({ ...x, servicio: c.servicio, calPropio: info ? Boolean(info.propio) : cal === "primary" });
        }
      } catch (e) {
        fallos.push(`${info?.nombre ?? cal}: ${e.message}`);
      }
    }
  }
  // La regla de cada serie suya: una llamada por serie (con un tope).
  const enRitmo = new Set((estado.ritmo ?? []).map((e) => e.google).filter(Boolean));
  const ligados = new Set(estado.eventos.map((e) => e.google?.id).filter(Boolean));
  const series = new Map();
  for (const x of instancias) if (x.serie && esSuyo(x) && !enRitmo.has(x.serie) && !ligados.has(x.serie) && !series.has(x.serie)) series.set(x.serie, x);
  for (const [serie, x] of [...series].slice(0, 60)) {
    try {
      const m = await api(env, almacen, x.servicio, `${CAL}/calendars/${encodeURIComponent(x.calendario)}/events/${encodeURIComponent(serie)}`, { faltaEsNull: true });
      if (m) maestros.set(serie, maestroDeGoogle(m));
    } catch (e) {
      fallos.push(`${x.titulo}: ${e.message}`);
    }
  }
  const plan = planDeTraspaso({ instancias, maestros, eventos: estado.eventos, ritmo: estado.ritmo, ajustes: estado.ajustes, guardarEnDe: (s) => guardarEn[s] ?? {} });
  return { ok: true, ...plan, fallos: fallos.slice(0, 5) };
}

/** En qué momento va Kairos con Google, en todas las cuentas: null (como siempre), «traspaso» o «dos» (los dos sentidos). */
export async function ponerPrincipal(almacen, estado) {
  for (const c of await cuentas(almacen)) {
    const fresca = (await almacen.conexion(c.servicio))?.datos ?? c.datos;
    const { principal: _, ...resto } = fresca;
    await almacen.guardarConexion(c.servicio, estado ? { ...resto, principal: { estado, desde: new Date().toISOString() } } : resto);
  }
  return { ok: true, estado: estado ?? null };
}

/**
 * «Copiar todo a Google», por tandas (la pantalla repite con `desde` hasta que no quede nada): la semana tipo en
 * «Kairos · Bloques» (se crea otra vez si se borró) y cada evento y tarea abierta de Kairos que allá no exista. Al
 * terminar, Kairos y Google quedan en los dos sentidos.
 */
export async function copiarAGoogle(env, almacen, { hoy, desde = 0 }) {
  if (!hayGoogle(env)) throw new ErrorGoogle("Falta configurar Google.");
  const lista = await cuentas(almacen);
  if (!lista.length) throw new ErrorGoogle("Conecta tu cuenta de Google primero.");
  const estado = await almacen.estado();
  let semana = null;
  if (!desde) {
    const c = lista.find((x) => x.datos.semana?.calendario);
    if (c) {
      const existe = await api(env, almacen, c.servicio, `${CAL}/calendars/${encodeURIComponent(c.datos.semana.calendario)}`, { faltaEsNull: true }).catch(() => true);
      if (!existe) {
        const fresca = (await almacen.conexion(c.servicio))?.datos ?? c.datos;
        const { semana: _, ...resto } = fresca;
        await almacen.guardarConexion(c.servicio, resto);
      }
    }
    semana = await empezarAPublicar(env, almacen, { ajustes: estado.ajustes, ritmo: estado.ritmo });
  }
  const candidatos = candidatosACopiar({ eventos: estado.eventos, acciones: estado.acciones, hoy, sombreroJuancito: sombreroDeJuancito(estado.ajustes) });
  const tanda = candidatos.slice(desde, desde + TANDA_COPIAR);
  const evPorId = new Map(estado.eventos.map((e) => [e.id, e]));
  const acPorId = new Map(estado.acciones.map((a) => [a.id, a]));
  const listasLeidas = new Map();
  const idsDeLista = async (g) => {
    const clave = `${g.servicio}|${g.lista ?? "@default"}`;
    if (!listasLeidas.has(clave)) {
      const ids = new Set();
      let pagina = null;
      for (let i = 0; i < 5; i++) {
        const q = new URLSearchParams({ showCompleted: "true", showHidden: "true", maxResults: "100", ...(pagina ? { pageToken: pagina } : {}) });
        const r = await api(env, almacen, g.servicio, `${TASKS}/lists/${encodeURIComponent(g.lista ?? "@default")}/tasks?${q}`, { faltaEsNull: true });
        for (const t of r?.items ?? []) if (!t.deleted) ids.add(t.id);
        pagina = r?.nextPageToken;
        if (!pagina) break;
      }
      listasLeidas.set(clave, ids);
    }
    return listasLeidas.get(clave);
  };
  const guardar = [];
  const fallos = [];
  for (const it of tanda) {
    try {
      if (it.tipo === "evento") {
        const k = evPorId.get(it.id);
        if (k.google?.id) {
          const g = await api(env, almacen, k.google.servicio, `${CAL}/calendars/${encodeURIComponent(k.google.calendario ?? "primary")}/events/${encodeURIComponent(k.google.id)}`, { faltaEsNull: true });
          if (g && g.status !== "cancelled") continue;
        }
        const g = await crearEvento(env, almacen, k, lista);
        if (g) guardar.push(almacen.sentenciaElemento("evento", { ...k, google: g }));
      } else {
        const k = acPorId.get(it.id);
        if (k.google?.id && (await idsDeLista(k.google)).has(k.google.id)) continue;
        const g = await crearTarea(env, almacen, k, lista);
        if (g) guardar.push(almacen.sentenciaElemento("accion", { ...k, google: g }));
      }
    } catch (e) {
      fallos.push(e.message);
    }
  }
  if (guardar.length) await almacen.lote(guardar);
  const siguiente = desde + tanda.length;
  const quedan = Math.max(0, candidatos.length - siguiente);
  if (!quedan) await ponerPrincipal(almacen, "dos");
  return { ok: true, total: candidatos.length, siguiente, quedan, creados: guardar.length, fallos: fallos.slice(0, 5), semana };
}

/** Los eventos en los dos sentidos (una cuenta, en la vuelta del cron). Devuelve cuántas cosas cambiaron aquí. */
async function eventosEnDosSentidos(env, almacen, { datos, filas, leidosCal, desde, hasta, hoy }) {
  const estado = await almacen.estado();
  const vigencias = await almacen.vigencias("evento");
  const r = vueltaDeEventos({ leidos: filas, leidosCal, eventos: estado.eventos, vigencias, desde, hasta, hoy });
  const sentencias = r.actualizar.map((k) => almacen.sentenciaElemento("evento", k));
  // Lo que no apareció: ¿se borró allá, o se movió fuera de la ventana? Se pregunta (con tope).
  for (const k of r.verificar.slice(0, 8)) {
    const g = await api(env, almacen, k.google.servicio, `${CAL}/calendars/${encodeURIComponent(k.google.calendario ?? "primary")}/events/${encodeURIComponent(k.google.id)}`, { faltaEsNull: true });
    if (!g || g.status === "cancelled") sentencias.push(almacen.sentenciaBorrar("evento", k.id));
    else if (!k.repite?.regla) {
      const x = deEventoGoogle(g, { cuenta: k.google.cuenta, calendario: k.google.calendario });
      if (x && googleMasNuevo(x.actualizado, vigencias.get(k.id))) sentencias.push(almacen.sentenciaElemento("evento", aplicarDeGoogle(k, x)));
    }
  }
  for (const k of r.subir.slice(0, 10)) await actualizarEvento(env, almacen, k).catch(() => null);
  for (const x of r.borrarEnGoogle.slice(0, 5)) await api(env, almacen, x.servicio, `${CAL}/calendars/${encodeURIComponent(x.calendario ?? "primary")}/events/${encodeURIComponent(x.id)}`, { method: "DELETE" }).catch(() => null);
  const sombreros = sombrerosDe(estado.ajustes);
  for (const x of r.adoptar.slice(0, 20)) sentencias.push(almacen.sentenciaElemento("evento", eventoDeGoogle(x, { servicio: x.servicio, sombreros, ajustes: estado.ajustes, guardarEn: datos.ajustes?.guardarEn ?? {} })));
  if (sentencias.length) await almacen.lote(sentencias);
  return sentencias.length;
}

/** Junta lo repetido (dos copias de lo mismo, ver `fusionarRepetidas`) en las acciones y los eventos. Devuelve cuántas tocó. */
async function limpiarRepetidas(almacen) {
  const estado = await almacen.estado();
  const sentencias = [];
  for (const [tipo, lista] of [["accion", estado.acciones], ["evento", estado.eventos]]) {
    const r = fusionarRepetidas(lista, tipo);
    sentencias.push(...r.actualizar.map((x) => almacen.sentenciaElemento(tipo, x)), ...r.borrar.map((id) => almacen.sentenciaBorrar(tipo, id)));
  }
  if (sentencias.length) await almacen.lote(sentencias);
  return sentencias.length;
}
