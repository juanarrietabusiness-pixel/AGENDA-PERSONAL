// ============================================================
// El seguimiento: lo que el asistente te escribe por su cuenta
//
// Una tarea programada del Worker (cada minuto) mira la hora en Panamá y, si
// toca, manda por Telegram:
//
//   · el RESUMEN de la mañana (después de la oración);
//   · los AVISOS de la escalera (recordatorio a su hora, «se acerca», «vence
//     hoy», «en una hora», «¿ya te respondió…?»), juntos si caen cerca y con
//     un tope diario; nada durante lo protegido ni en el silencio (avisos.js);
//   · media hora antes de cada REUNIÓN;
//   · el CIERRE del día y, después, «¿LA COMPLETASTE?» de lo que se pasó, con
//     botones (Hecho, Mañana, Ya no aplica);
//   · la REVISIÓN SEMANAL.
//
// Cada parte se enciende o se apaga en Ajustes → Seguimiento. Un aviso se
// RESERVA antes de mandarlo (`avisos_enviados`): dos vueltas a la vez, o una
// que se repite, no lo mandan dos veces. Si el Worker estuvo caído, lo que se
// pasó de su ventana no se manda tarde (un resumen a mediodía no sirve).
// ============================================================

import { crearAlmacen } from "./almacen.js";
import { duenos, chatDe } from "./sesion.js";
import { llamar, hayTelegram } from "./telegram.js";
import * as juancito from "./juancito.js";
import * as google from "./google.js";
import { hoyEn, horaEn, diaSemana, minutos, aHora, textoHora, sumarDias } from "../../src/lib/fechas.js";
import { planDelDia, deHoy, eventosDelDia } from "../../src/lib/hoy.js";
import { planDeAvisos, avisosDelDia, horaDelCierre, preguntasDeHoy, preguntada } from "../../src/lib/avisos.js";
import { resumenDeLaManana, cierreDelDia, textoDeAviso, preguntaCompletaste, bloqueVersiculo, textoDeRodadas } from "../../src/lib/mensajes.js";
import { elegirVersiculo } from "../../src/lib/versiculos.js";
import { seguimientoDe, diasParaBorrar } from "../../src/lib/ajustes.js";
import { reunionesDelPeriodo, enfoqueDelDia, ordenarPor, tituloConQuien } from "../../src/lib/agenda.js";
import { semanaDelDia, tareasDelBloque, avisa, rodarPendientes, pasarEstrellas } from "../../src/lib/semana.js";
import { reflejar } from "./reflejar.js";
import { sombrerosDe } from "../../src/lib/sombreros.js";
import { RITMO_BASE } from "../../src/lib/ritmo.js";

export const APP = "https://agenda.juancitoads.com";
/** Minutos después de su hora en que un mensaje todavía sirve. */
const VENTANA = { resumen: 60, aviso: 20, reunion: 10, cierre: 60, revision: 90, bloque: 15 };
const MAX_TAREAS_BLOQUE = 6;

/** ¿Está en modo enfoque? (lo puso al entrar, hasta el final del bloque) */
export const enEnfoque = (ajustes, hoy, ahora) => ajustes?.enfoque?.dia === hoy && Boolean(ajustes.enfoque.hasta) && ahora < ajustes.enfoque.hasta;

/** ¿Es hora de silencio? (de noche, el tramo que cruza la medianoche) */
export function enSilencio(hora, ajustes) {
  const s = ajustes?.avisos?.silencio;
  if (!s?.desde || !s?.hasta) return false;
  return s.desde > s.hasta ? hora >= s.desde || hora < s.hasta : hora >= s.desde && hora < s.hasta;
}
const MAX_PREGUNTAS_POR_CIERRE = 3;

/** ¿Es su hora (o pasó hace poco)? */
export const enVentana = (ahora, objetivo, margen) => {
  if (!objetivo) return false;
  const d = minutos(ahora) - minutos(objetivo);
  return d >= 0 && d <= margen;
};

/** Los botones de decidir sobre una acción. */
export const botonesDe = (id) => [[{ text: "Hecho", callback_data: `h:${id}` }, { text: "Mañana", callback_data: `m:${id}` }, { text: "Ya no aplica", callback_data: `s:${id}` }]];
/** Varias tareas en un mensaje: una fila por tarea, «✓ título» y «Mañana». Al pulsar, se quita sólo su fila. */
const corto = (t, n = 26) => (String(t).length > n ? `${String(t).slice(0, n - 1).trimEnd()}…` : String(t));
export const botonesDeVarias = (tareas) => tareas.map((a) => [{ text: `✓ ${corto(a.titulo)}`, callback_data: `h:${a.id}` }, { text: "Mañana", callback_data: `m:${a.id}` }]);

const enviar = (env, chat, texto, botones) =>
  llamar(env, "sendMessage", { chat_id: chat, text: String(texto).slice(0, 4000), link_preview_options: { is_disabled: true }, ...(botones ? { reply_markup: { inline_keyboard: botones } } : {}) });

/**
 * Qué toca mandar ahora a una persona. Puro: devuelve [{ clave, texto, botones?, marcar? }] (lo que hay que reservar y
 * mandar) sin mandar nada. `marcar` son acciones que se apuntan como preguntadas.
 */
export function queToca({ estado, ahora, hoy, rodadas = null }) {
  const aj = estado.ajustes;
  const seg = seguimientoDe(aj);
  if (!seg.activo) return [];
  const todos = [...(estado.ritmo ?? RITMO_BASE), ...(estado.eventos ?? [])];
  const acciones = estado.acciones ?? [];
  const out = [];
  const nombre = aj.nombre ?? "Juan";

  // El resumen de la mañana.
  const horaResumen = aj.avisos?.resumen?.[diaSemana(hoy)];
  const avisosHoy = acciones.flatMap((a) => planDeAvisos(a, { hoy, ajustes: aj, esProyecto: (estado.proyectos ?? []).some((p) => p.id === a.proyectoId && p.limite === a.limite) }));
  const { resumen, mensajes } = avisosDelDia(avisosHoy, { dia: hoy, ajustes: aj, eventos: todos });
  if (seg.resumen && enVentana(ahora, horaResumen, VENTANA.resumen)) {
    const plan = planDelDia({ dia: hoy, eventos: todos, acciones, ajustes: aj });
    // Tus 3 de hoy, con la misma regla que la pantalla.
    const enfoque = enfoqueDelDia(acciones, { hoy, proyectos: estado.proyectos ?? [], sombreros: sombrerosDe(aj) });
    plan.tres = { escogidas: enfoque.tres.filter((a) => a.enfoque === hoy), sugeridas: enfoque.tres.filter((a) => a.enfoque !== hoy) };
    const versiculo = elegirVersiculo({ momento: "manana", hoy, frecuencia: aj.frecuenciaVersiculos });
    const extra = resumen.map((a) => {
      const acc = acciones.find((x) => x.id === a.accionId);
      return acc ? `• ${textoDeAviso(a, acc, hoy)}` : null;
    }).filter(Boolean);
    // Las propias y las de Google Calendar (también las de los calendarios compartidos).
    // Lo que ya se pasó a Kairos (su serie vive en la semana tipo) no se avisa también desde Google.
    const traidas = new Set((estado.ritmo ?? []).map((e) => e.google).filter(Boolean));
    const vienen = acciones.filter((a) => a.estado === "abierta" && a.cuando === hoy && a.pasadas > 0 && a.vieneDe && a.vieneDe < hoy && !enfoque.tres.some((t) => t.id === a.id)).slice(0, 6);
    const reuniones = reunionesDelPeriodo(estado.eventos ?? [], (estado.externos ?? []).filter((x) => !traidas.has(x.serie)), { desde: hoy, hasta: hoy }, aj);
    const texto = [
      resumenDeLaManana({ nombre, plan, versiculo }),
      ...(reuniones.length ? [["Reuniones y citas de hoy:", ...reuniones.map((e) => `• ${e.horaPorDefinir ? "(hora por definir)" : e.inicio === "00:00" && e.fin === "23:59" ? "(todo el día)" : textoHora(e.inicio)} ${tituloConQuien(e)}`)].join("\n")] : []),
      ...(extra.length ? [["Para tener presente:", ...extra].join("\n")] : []),
      ...(aj.preparado === hoy ? [] : [`¿No lo preparaste anoche? Escoge tus 3 y el orden de lo demás:\n${APP}/#preparar`]),
      ...(vienen.length ? [["Pasaron solas a tus bloques de hoy:", ...vienen.map((a) => `• ${a.titulo}${a.pasadas > 1 ? ` (${a.pasadas}.ª vez)` : ""}`)].join("\n")] : []),
    ].join("\n\n");
    // Tus 3 de hoy con su botón: se marcan desde Telegram sin abrir la app.
    const tres = enfoque.tres.filter((a) => a.estado === "abierta");
    out.push({ clave: `resumen:${hoy}`, texto, botones: tres.length ? botonesDeVarias(tres) : undefined });
  }

  // Los avisos sueltos de la escalera.
  const enfocado = enEnfoque(aj, hoy, ahora);
  if (seg.avisos && !enfocado) {
    for (const m of mensajes) {
      if (!enVentana(ahora, m.hora, VENTANA.aviso)) continue;
      const lineas = m.avisos.map((a) => ({ a, acc: acciones.find((x) => x.id === a.accionId) })).filter((x) => x.acc);
      if (!lineas.length) continue;
      const texto = lineas.length === 1 ? textoDeAviso(lineas[0].a, lineas[0].acc, hoy) : ["Para tener presente:", ...lineas.map((x) => `• ${textoDeAviso(x.a, x.acc, hoy)}`)].join("\n");
      out.push({ clave: `aviso:${m.avisos.map((a) => a.id).join(",")}`, texto, botones: lineas.length === 1 ? botonesDe(lineas[0].acc.id) : undefined });
    }
  }

  // Media hora antes de cada reunión (las propias; las de Google ya avisan solas).
  if (seg.reuniones) {
    for (const e of eventosDelDia(estado.eventos ?? [], hoy)) {
      // Se avisa antes de una reunión y de un evento especial con hora (que no se te pase).
      if ((e.clase !== "reunion" && e.clase !== "especial") || e.protegido || e.horaPorDefinir || !e.inicio || (e.inicio === "00:00" && e.fin === "23:59")) continue;
      const antes = aHora(Math.max(0, minutos(e.inicio) - 30));
      if (enVentana(ahora, antes, VENTANA.reunion)) out.push({ clave: `reunion:${e.id}:${hoy}`, texto: `En media hora: ${tituloConQuien(e)} (${textoHora(e.inicio)}).${e.notas ? `\n${e.notas}` : ""}` });
    }
  }

  // Tu semana por bloques: al empezar cada bloque (con sus tareas) y los recordatorios fijos con su anticipación.
  if (seg.bloques) {
    const { bloques, recordatorios } = semanaDelDia(estado.ritmo ?? [], hoy);
    const sombreros = sombrerosDe(aj);
    const ctx = { hoy, proyectos: estado.proyectos ?? [], sombreros };
    for (const b of bloques) {
      if (!avisa(b) || enfocado || enSilencio(b.inicio, aj) || !enVentana(ahora, b.inicio, VENTANA.bloque)) continue;
      const tareas = tareasDelBloque(ordenarPor(acciones, "prioridad", ctx), b, hoy, { todos: bloques, ritmo: estado.ritmo ?? [], hoy, proyectos: ctx.proyectos, sombreros });
      const nombreS = sombreros.find((x) => x.id === b.sombrero)?.nombre;
      const empresas = b.sombrero && sombreros.find((x) => x.id === b.sombrero)?.fuente === "juancito-ads" ? (estado.empresasDeHoy ?? []) : [];
      const texto = [
        `Empieza tu bloque de ${b.titulo} (${textoHora(b.inicio)} a ${textoHora(b.fin)}).`,
        ...(empresas.length ? [`Hoy toca: ${empresas.join(", ")}.`] : []),
        tareas.length
          ? ["Tienes:", ...tareas.slice(0, MAX_TAREAS_BLOQUE).map((a) => `• ${a.titulo}`), ...(tareas.length > MAX_TAREAS_BLOQUE ? [`… y ${tareas.length - MAX_TAREAS_BLOQUE} más.`] : [])].join("\n")
          : `No tienes tareas en este bloque. ¿Qué es lo más importante de ${nombreS ?? b.titulo} hoy?`,
      ].join("\n\n");
      out.push({ clave: `bloque:${b.id}:${hoy}`, texto, botones: tareas.length ? botonesDeVarias(tareas.slice(0, MAX_TAREAS_BLOQUE)) : undefined });
    }
    for (const r of recordatorios) {
      if (!avisa(r)) continue;
      const antes = Number(r.antes) || 0;
      const cuando = aHora(Math.max(0, minutos(r.inicio) - antes));
      if (enSilencio(cuando, aj) || !enVentana(ahora, cuando, VENTANA.aviso)) continue;
      out.push({ clave: `rec:${r.id}:${hoy}`, texto: antes ? `En ${antes} min: ${r.titulo} (${textoHora(r.inicio)}).` : `Es hora: ${r.titulo}.` });
    }
  }

  // El cierre y «¿la completaste?».
  const horaCierre = horaDelCierre(hoy, { ajustes: aj, eventos: todos });
  if (enVentana(ahora, horaCierre, VENTANA.cierre)) {
    if (seg.cierre) {
      const hechas = acciones.filter((a) => a.estado === "hecha" && a.hechaEl === hoy);
      // Lo que ya se pasó tres veces va aparte (con sus botones): no se repite en «¿qué hacemos con lo que quedó?».
      const aDecidir = new Set((rodadas?.aDecidir ?? []).map((a) => a.id));
      const pendientes = deHoy(acciones, hoy).filter((a) => a.lista === "siguientes" && !aDecidir.has(a.id));
      const pasaron = rodadas ? textoDeRodadas(rodadas, hoy) : "";
      const hay = hechas.length || pendientes.length;
      const base = hay ? cierreDelDia({ dia: hoy, hechas, pendientes }) : pasaron ? "" : "Hoy no quedó nada pendiente. Descansa bien.";
      const v = hay || pasaron ? elegirVersiculo({ momento: "descanso", hoy, frecuencia: aj.frecuenciaVersiculos }) : null;
      const tres = acciones.filter((a) => a.enfoque === hoy);
      const deTus3 = tres.length ? `De tus ${tres.length} de hoy hiciste ${tres.filter((a) => a.estado === "hecha").length}.` : "";
      // La rutina de Juan: preparar mañana la noche antes. Si ya lo hizo, no se le pide.
      const preparar = aj.preparado === sumarDias(hoy, 1) ? "" : `¿Preparamos mañana? Escoge tus 3 y el orden de lo demás:\n${APP}/#preparar`;
      const texto = [deTus3, base, pasaron, preparar, v ? bloqueVersiculo(v.id) : ""].filter(Boolean).join("\n\n");
      const decidir = (rodadas?.aDecidir ?? []).filter((a) => a.estado === "abierta").slice(0, 5);
      out.push({ clave: `cierre:${hoy}`, texto, botones: decidir.length ? botonesDeVarias(decidir) : undefined });
    }
    if (seg.preguntas) {
      for (const p of preguntasDeHoy(acciones, hoy).slice(0, MAX_PREGUNTAS_POR_CIERRE)) {
        const acc = acciones.find((x) => x.id === p.accionId);
        out.push({ clave: `pregunta:${p.accionId}:${hoy}`, texto: preguntaCompletaste(acc, p.intento, hoy), botones: botonesDe(acc.id), marcar: [acc] });
      }
    }
  }

  // La revisión semanal.
  if (seg.revision && aj.revision && diaSemana(hoy) === aj.revision.dia && enVentana(ahora, aj.revision.hora, VENTANA.revision)) {
    const desde = sumarDias(hoy, -7);
    const hechas = acciones.filter((a) => a.estado === "hecha" && a.hechaEl > desde).length;
    const abiertas = acciones.filter((a) => a.estado === "abierta" && a.lista === "siguientes").length;
    const v = elegirVersiculo({ momento: "revision", hoy, frecuencia: aj.frecuenciaVersiculos });
    out.push({
      clave: `revision:${hoy}`,
      texto: [`${nombre}, es hora de tu revisión semanal (${aj.revision.minutos ?? 30} min).`, `Esta semana cerraste ${hechas} y tienes ${abiertas} abiertas.`, "Diez minutos: lo que quedó, los proyectos sin siguiente paso y las piedras grandes de la semana que viene.", `${APP}/#revision`, ...(v ? [bloqueVersiculo(v.id)] : [])].join("\n\n"),
    });
  }
  return out;
}

/** Una vuelta del cron para todas las cuentas: sincroniza y manda lo que toca. */
export async function vuelta(env, momento = new Date()) {
  const db = env.DB;
  const resultado = { enviados: 0, errores: [] };
  for (const owner of await duenos(db)) {
    const almacen = crearAlmacen(db, owner);
    let estado = await almacen.estado();
    const zona = estado.ajustes?.zona;
    const hoy = hoyEn(zona, momento);
    const ahora = horaEn(zona, momento);
    // Lo de fuera primero, para que el resumen ya sepa lo que se marcó allá.
    await juancito.sincronizar(env, almacen, { hoy }).catch(() => null);
    await google.sincronizar(env, almacen, { hoy }).catch(() => null);
    // Al empezar el día: la ★ que no se hizo ayer sigue hoy, con su estrella («Viene de ayer»).
    if (ahora >= "00:05" && (await almacen.reclamarAviso(`estrellas:${hoy}`).catch(() => false))) {
      try {
        const pasan = pasarEstrellas(estado.acciones ?? [], hoy);
        if (pasan.length) {
          await almacen.lote(pasan.map((m) => almacen.sentenciaElemento("accion", m.despues)));
          await reflejar(env, almacen, pasan.map((m) => ({ tipo: "accion", antes: m.antes, despues: m.despues })), { hoy, ajustes: estado.ajustes }).catch(() => null);
          estado = await almacen.estado();
        }
      } catch (e) {
        resultado.errores.push(e.message);
      }
    }
    // Una vez al día, de madrugada: lo viejo se borra (los avisos ya mandados y lo hecho hace más de N días).
    if (ahora >= "03:00" && (await almacen.reclamarAviso(`purga:${hoy}`).catch(() => false))) {
      await almacen.purgarAvisos().catch(() => null);
      const dias = diasParaBorrar(estado.ajustes);
      if (dias > 0) await almacen.purgarHechas(sumarDias(hoy, -dias)).catch(() => null);
    }
    // Lo que no se hizo en su bloque pasa solo al siguiente: por la noche, a la hora del cierre (lo de hoy cuyo bloque
    // terminó), y de madrugada lo de días anteriores que quedó (un bloque que acabó después del cierre, una noche caída).
    let rodadas = null;
    const sombrerosR = sombrerosDe(estado.ajustes);
    const horaRodar = horaDelCierre(hoy, { ajustes: estado.ajustes, eventos: [...(estado.ritmo ?? []), ...(estado.eventos ?? [])] }) ?? "21:00";
    const rodar = async (hasta, hora) => {
      const r = rodarPendientes(estado.acciones ?? [], estado.ritmo ?? [], { hasta, ahora: hora, proyectos: estado.proyectos ?? [], sombreros: sombrerosR });
      if (r.movidas.length) {
        await almacen.lote(r.movidas.map((m) => almacen.sentenciaElemento("accion", m.despues)));
        // Google Tasks (la fecha) y Juancito Ads se enteran por el camino de siempre.
        await reflejar(env, almacen, r.movidas.map((m) => ({ tipo: "accion", antes: m.antes, despues: m.despues })), { hoy, ajustes: estado.ajustes }).catch(() => null);
        estado = await almacen.estado();
      }
      return r;
    };
    try {
      const atrasadas = ahora >= "03:00" && (await almacen.reclamarAviso(`rodar-atrasadas:${hoy}`));
      const deHoyRodar = ahora >= horaRodar && (await almacen.reclamarAviso(`rodar:${hoy}`));
      // Con lo que acaba de llegar de Juancito Ads y de Google.
      if (atrasadas || deHoyRodar) estado = await almacen.estado();
      if (atrasadas) await rodar(sumarDias(hoy, -1), "23:59");
      if (deHoyRodar) rodadas = await rodar(hoy, ahora);
    } catch (e) {
      resultado.errores.push(e.message);
    }
    if (!hayTelegram(env)) continue;
    const chat = await chatDe(db, owner);
    if (!chat) continue;
    const diasFijos = (await almacen.conexion(juancito.SERVICIO).catch(() => null))?.datos?.diasFijos;
    estado = { ...(await almacen.estado()), externos: await almacen.externosEntre(hoy, hoy).catch(() => []), empresasDeHoy: juancito.empresasDelDia(diasFijos, diaSemana(hoy)) };
    for (const m of queToca({ estado, ahora, hoy, rodadas })) {
      if (!(await almacen.reclamarAviso(m.clave))) continue;
      try {
        await enviar(env, chat, m.texto, m.botones);
        resultado.enviados++;
        if (m.marcar?.length) await almacen.lote(m.marcar.map((a) => almacen.sentenciaElemento("accion", preguntada(a, hoy))));
      } catch (e) {
        // No salió: se suelta para que la siguiente vuelta lo intente (dentro de su ventana).
        await almacen.soltarAviso(m.clave);
        resultado.errores.push(e.message);
      }
    }
  }
  return resultado;
}
