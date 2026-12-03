import { useId, useState } from "react";
import Icon from "./Icon.jsx";
import { useDialogo } from "../hooks/useDialogo.js";
import { limpiarPasos } from "../lib/metodo.js";
import { agregarPaso, quitarPaso, alternarPaso } from "../lib/tablero.js";
import { QUE_ES, esDeAccion, normalizarEvento, esTodoElDia } from "../lib/agenda.js";
import { describir } from "../lib/recurrencia.js";
import { textoLargo, DIAS } from "../lib/fechas.js";
import { estiloDe } from "../lib/sombreros.js";
import { TIPOS_REPITE, leerRepeticion, tareaQueSeRepite, eventoQueSeRepite, conEstaVez } from "../lib/repetir.js";

const DIAS_SEMANA = [[1, "L"], [2, "M"], [3, "X"], [4, "J"], [5, "V"], [6, "S"], [0, "D"]];

/**
 * Editar una tarea, un recordatorio o un evento: lo que hace falta y nada más (qué, qué es, sombrero, proyecto, cuándo,
 * se repite, subtareas y notas). Lo hecho se puede reabrir. Lo de Juancito Ads y Google se cambia allá solo (lo hace el
 * servidor al guardar). Un evento que se repite, abierto desde un día, trae además «Esta vez» (con quién, notas, otra
 * hora o que esa vez no hay).
 */
export default function Editar({ tipo, obj, sombreros, proyectos = [], hoy, onGuardar, onBorrar, onProyecto, onCerrar }) {
  const ref = useDialogo(onCerrar);
  const id = useId();
  // Lo de todo el día (o con la hora por definir) se enseña sin hora: se escribe la que sea y ya.
  const [f, setF] = useState(() => (tipo !== "accion" && esTodoElDia(obj) ? { ...obj, inicio: null, fin: null } : { ...obj }));
  // Qué es: se puede cambiar entre los cinco; si pasa de acción a evento (o al revés), se convierte al guardar.
  const [que, setQue] = useState(() => (tipo === "accion" ? obj.clase ?? "tarea" : obj.clase ?? "evento"));
  const cambiaDeTipo = esDeAccion(que) !== (tipo === "accion");
  const [rep, setRep] = useState(() => leerRepeticion(obj.repite?.regla));
  // «Esta vez»: sólo de un evento que se repite, abierto desde un día concreto.
  const dia = tipo !== "accion" && obj.repite?.regla && !obj.fecha ? obj.dia ?? null : null;
  const [vez, setVez] = useState(() => {
    const v = (dia && obj.veces?.[dia]) || {};
    return { personas: (v.personas ?? []).join(", "), notas: v.notas ?? "", inicio: v.inicio ?? "", fin: v.fin ?? "", quitada: Boolean(v.quitada) };
  });
  const [verLimite, setVerLimite] = useState(false);
  const [confirmarBorrar, setConfirmarBorrar] = useState(false);
  const poner = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value === "" ? null : e.target.value }));
  const esAccion = tipo === "accion";
  const hecha = esAccion && f.estado === "hecha";
  const deSombrero = proyectos.filter((p) => !f.sombrero || p.sombrero === f.sombrero);
  const repiteEvento = !esAccion && rep.tipo !== "no";

  const limpiar = () => {
    let limpio = { ...f, titulo: String(f.titulo ?? "").trim() || obj.titulo, notas: String(f.notas ?? "") };
    for (const k of ["dia", "clave", "estaVez"]) delete limpio[k];
    if (esAccion) {
      limpio.pasos = limpiarPasos(limpio.pasos);
      limpio = tareaQueSeRepite(limpio, rep, hoy);
    } else {
      limpio = eventoQueSeRepite(limpio, rep, hoy);
      if (dia && limpio.repite?.regla) limpio = conEstaVez(limpio, dia, vez, hoy);
    }
    return limpio;
  };

  const guardar = (e) => {
    e.preventDefault();
    const limpio = limpiar();
    if (cambiaDeTipo) onGuardar(esAccion ? limpio : normalizarEvento(limpio), { como: que });
    else onGuardar(esAccion ? { ...limpio, clase: que } : normalizarEvento({ ...limpio, clase: que }));
  };

  const etiquetas = f.etiquetas ?? [];
  const subtareas = f.pasos ?? [];
  const puedeProyecto = esAccion && !cambiaDeTipo && onProyecto && !obj.juancito?.id && !f.proyectoId && subtareas.length > 0;
  const conPersonas = que === "reunion" || Boolean(f.conPersonas);
  const fuente = obj.juancito?.id ? "También en Juancito Ads: al marcarla hecha aquí, se marca allá." : obj.google?.id || obj.fuente === "google" ? `También en Google (${obj.google?.cuenta ?? "tu cuenta"}): lo que cambies aquí se cambia allá.` : null;

  return (
    <div className="capa" onClick={(e) => e.target === e.currentTarget && onCerrar()}>
      <form ref={ref} className="dialogo editor" role="dialog" aria-modal="true" aria-labelledby={`${id}-t`} onSubmit={guardar}>
        <h2 id={`${id}-t`} className="solo-lector">Editar: {QUE_ES[que]?.toLowerCase() ?? "evento"}</h2>
        <div className="editor-cuerpo">
          {/* Arriba, como en Google Tasks: marcarla hecha, el título y cerrar. */}
          <div className="editor-cabeza">
            {esAccion && !cambiaDeTipo && (
              <button
                type="button"
                className={`editor-check${hecha ? " hecha" : ""}`}
                aria-pressed={hecha}
                aria-label={hecha ? "Reabrir" : "Marcar hecha"}
                onClick={() => setF((x) => (x.estado === "hecha" ? { ...x, estado: "abierta", hechaEl: null } : { ...x, estado: "hecha", hechaEl: hoy }))}
              >
                {hecha && <Icon name="check" size={14} strokeWidth={3} />}
              </button>
            )}
            <label className="solo-lector" htmlFor={`${id}-titulo`}>Qué</label>
            <input id={`${id}-titulo`} className="editor-titulo" value={f.titulo ?? ""} onChange={poner("titulo")} required autoComplete="off" />
            <button type="button" className="boton fantasma icono" aria-label="Cerrar sin guardar" onClick={onCerrar}><Icon name="close" size={18} /></button>
          </div>
          {esAccion && (f.cliente || etiquetas.length > 0) && (
            <ul className="chips-quitar" aria-label="Empresa y etiquetas">
              {f.cliente && (
                <li>
                  <span><Icon name="building" size={12} /> {f.cliente}</span>
                  <button type="button" aria-label={`Quitar la empresa ${f.cliente}`} onClick={() => setF((x) => ({ ...x, cliente: null }))}><Icon name="close" size={12} /></button>
                </li>
              )}
              {etiquetas.map((t) => (
                <li key={t}>
                  <span>#{t}</span>
                  <button type="button" aria-label={`Quitar la etiqueta ${t}`} onClick={() => setF((x) => ({ ...x, etiquetas: (x.etiquetas ?? []).filter((y) => y !== t) }))}><Icon name="close" size={12} /></button>
                </li>
              ))}
            </ul>
          )}

          {/* Qué es: tres botones pequeños; un evento suma «con otras personas» y «especial» en la misma fila. */}
          <div className="editor-tipo" role="group" aria-label="¿Qué es?">
            <div className="segmentos">
              <button type="button" aria-pressed={que === "tarea"} onClick={() => setQue("tarea")}>Tarea</button>
              <button type="button" aria-pressed={que === "recordatorio"} onClick={() => setQue("recordatorio")}>Recordatorio</button>
              <button type="button" aria-pressed={!esDeAccion(que)} onClick={() => !esDeAccion(que) || setQue(f.conPersonas ? "reunion" : "evento")}>Evento</button>
            </div>
            {!esDeAccion(que) && (
              <>
                <button type="button" className="chip-boton chico" aria-pressed={conPersonas} onClick={() => (que === "especial" ? setF((x) => ({ ...x, conPersonas: !conPersonas })) : setQue(conPersonas ? "evento" : "reunion"))}>
                  <Icon name="users" size={13} /> Con otras personas
                </button>
                <button
                  type="button"
                  className="chip-boton chico"
                  aria-pressed={que === "especial"}
                  onClick={() => {
                    if (que !== "especial") {
                      setF((x) => ({ ...x, conPersonas }));
                      setQue("especial");
                    } else setQue(f.conPersonas ? "reunion" : "evento");
                  }}
                >
                  <Icon name="star" size={13} /> Especial
                </button>
              </>
            )}
          </div>
          {cambiaDeTipo && (
            <p className="editor-nota" role="status">
              Al guardar pasa a ser {QUE_ES[que].toLowerCase()}, con el día{esDeAccion(que) ? " y la hora" : ", la hora y lo que dura"} de abajo.
              {obj.juancito?.id && !esDeAccion(que) ? " En Juancito Ads la tarea quedará como hecha." : ""}
            </p>
          )}

          {/* Las propiedades, una por línea con su icono (como Google Tasks): cuándo, repetir, fecha límite, sombrero. */}
          <div className="editor-props">
            {esAccion ? (
              <div className="prop">
                <Icon name="calendar" size={18} />
                <label className="solo-lector" htmlFor={`${id}-c`}>{rep.tipo !== "no" ? "La próxima vez" : "Cuándo la haces"}</label>
                <input id={`${id}-c`} type="date" className="campo" value={f.cuando ?? ""} onChange={poner("cuando")} />
                <label className="solo-lector" htmlFor={`${id}-h`}>Hora</label>
                <input id={`${id}-h`} type="time" className="campo hora" value={f.hora ?? ""} onChange={poner("hora")} />
              </div>
            ) : (
              <div className="prop">
                <Icon name="calendar" size={18} />
                {!repiteEvento && (
                  <>
                    <label className="solo-lector" htmlFor={`${id}-f`}>Día</label>
                    <input id={`${id}-f`} type="date" className="campo" value={f.fecha ?? ""} onChange={poner("fecha")} />
                  </>
                )}
                <label className="solo-lector" htmlFor={`${id}-i`}>Empieza (vacío: todo el día)</label>
                <input id={`${id}-i`} type="time" className="campo hora" value={f.inicio ?? ""} onChange={poner("inicio")} />
                <span className="prop-guion" aria-hidden="true">–</span>
                <label className="solo-lector" htmlFor={`${id}-fi`}>Termina</label>
                <input id={`${id}-fi`} type="time" className="campo hora" value={f.fin ?? ""} onChange={poner("fin")} />
              </div>
            )}

            <Repite id={id} rep={rep} setRep={setRep} regla={obj.repite?.regla} esAccion={esAccion} />

            {esAccion && (
              <div className="prop">
                <Icon name="flame" size={18} />
                {f.limite || verLimite ? (
                  <>
                    <label className="prop-texto" htmlFor={`${id}-l`}>Fecha límite</label>
                    <input id={`${id}-l`} type="date" className="campo" value={f.limite ?? ""} onChange={poner("limite")} autoFocus={verLimite && !f.limite} />
                  </>
                ) : (
                  <button type="button" className="prop-anadir" onClick={() => setVerLimite(true)}>Añadir fecha límite <span className="nota">(sólo si es real)</span></button>
                )}
              </div>
            )}

            <div className="prop">
              <span className="prop-punto" style={estiloDe(f.sombrero, sombreros)} />
              <label className="solo-lector" htmlFor={`${id}-s`}>Sombrero</label>
              <select id={`${id}-s`} className="campo" value={f.sombrero ?? ""} onChange={poner("sombrero")}>
                <option value="">Sin sombrero</option>
                {sombreros.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
              </select>
              {esAccion && (
                <>
                  <label className="solo-lector" htmlFor={`${id}-p`}>Proyecto</label>
                  <select id={`${id}-p`} className="campo" value={f.proyectoId ?? ""} onChange={poner("proyectoId")}>
                    <option value="">Sin proyecto</option>
                    {deSombrero.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                  </select>
                  <button type="button" className="chip-boton chico" aria-pressed={Boolean(f.importante)} onClick={() => setF((x) => ({ ...x, importante: !x.importante }))}>
                    <Icon name="bolt" size={13} /> Importante
                  </button>
                </>
              )}
            </div>
          </div>

          {dia && rep.tipo !== "no" && (
            <fieldset className="esta-vez">
              <legend>Esta vez · {textoLargo(dia)}</legend>
              <button type="button" className="chip-boton chico" aria-pressed={vez.quitada} onClick={() => setVez((v) => ({ ...v, quitada: !v.quitada }))}>Esta vez no hay</button>
              {!vez.quitada && (
                <>
                  <div className="prop">
                    <Icon name="users" size={18} />
                    <label className="solo-lector" htmlFor={`${id}-vq`}>Con quién</label>
                    <input id={`${id}-vq`} className="campo ancho" value={vez.personas} onChange={(e) => setVez((v) => ({ ...v, personas: e.target.value }))} placeholder="Con quién: Pedro, Ana…" />
                  </div>
                  <div className="prop">
                    <Icon name="clock" size={18} />
                    <label className="solo-lector" htmlFor={`${id}-vi`}>Esta vez empieza</label>
                    <input id={`${id}-vi`} type="time" className="campo hora" value={vez.inicio} onChange={(e) => setVez((v) => ({ ...v, inicio: e.target.value }))} />
                    <span className="prop-guion" aria-hidden="true">–</span>
                    <label className="solo-lector" htmlFor={`${id}-vf`}>Termina</label>
                    <input id={`${id}-vf`} type="time" className="campo hora" value={vez.fin} onChange={(e) => setVez((v) => ({ ...v, fin: e.target.value }))} />
                    <span className="nota">vacío: la de siempre</span>
                  </div>
                  <label className="solo-lector" htmlFor={`${id}-vn`}>Notas de esta vez</label>
                  <textarea id={`${id}-vn`} className="campo editor-notas" rows={2} value={vez.notas} onChange={(e) => setVez((v) => ({ ...v, notas: e.target.value }))} placeholder="Notas de esta vez…" />
                </>
              )}
            </fieldset>
          )}

          {esAccion && !cambiaDeTipo && (
            <section className="editor-subtareas" aria-labelledby={`${id}-sub`}>
              <div className="editor-sub-cabeza">
                <h3 id={`${id}-sub`}><Icon name="checkSquare" size={16} /> Subtareas{subtareas.length ? ` · ${subtareas.filter((x) => x.hecho).length}/${subtareas.length}` : ""}</h3>
                {puedeProyecto && (
                  <button type="button" className="enlace" onClick={() => onProyecto(limpiar())}>
                    <Icon name="layers" size={13} /> Convertir en proyecto
                  </button>
                )}
              </div>
              <Pasos pasos={subtareas} onCambiar={(fn) => setF((x) => fn(x))} />
            </section>
          )}

          <label className="solo-lector" htmlFor={`${id}-n`}>Notas</label>
          <textarea id={`${id}-n`} className="campo editor-notas" rows={2} value={f.notas ?? ""} onChange={(e) => setF((x) => ({ ...x, notas: e.target.value }))} placeholder="Notas: qué llevar, de qué se habló, enlaces…" />
          {fuente && <p className="editor-fuente">{fuente}</p>}
        </div>

        {/* Abajo y siempre a la vista: borrar, cancelar y guardar. */}
        <div className="editor-pie">
          {onBorrar ? (
            <button type="button" className="boton fantasma borrar" onClick={() => (confirmarBorrar ? onBorrar(obj.id) : setConfirmarBorrar(true))}>
              <Icon name="trash" size={16} /> {confirmarBorrar ? "¿Seguro? Otra vez" : "Borrar"}
            </button>
          ) : <span />}
          <div className="botones">
            <button type="button" className="boton fantasma" onClick={onCerrar}>Cancelar</button>
            <button type="submit" className="boton primario">Guardar</button>
          </div>
        </div>
      </form>
    </div>
  );
}

/** «Se repite»: cada día, cada semana (con sus días), cada mes o cada año; una regla de antes se conserva como «otra». */
function Repite({ id, rep, setRep, regla, esAccion }) {
  const otra = rep.tipo === "otra" || leerRepeticion(regla).tipo === "otra";
  return (
    <div className="prop">
      <Icon name="refresh" size={18} />
      <label className="solo-lector" htmlFor={`${id}-r`}>Se repite</label>
      <select id={`${id}-r`} className="campo" value={rep.tipo} onChange={(e) => setRep((r) => ({ ...r, tipo: e.target.value }))}>
        {Object.entries(TIPOS_REPITE).map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        {otra && <option value="otra">{(() => { try { return describir(regla); } catch { return "Como estaba"; } })()}</option>}
      </select>
      {rep.tipo === "semanal" && (
        <div className="dias-semana-elegir chicos" role="group" aria-label={esAccion ? "Qué días la haces" : "Qué días"}>
          {DIAS_SEMANA.map(([n, letra]) => (
            <button key={n} type="button" className="chip-boton" aria-pressed={rep.dias.includes(n)} aria-label={DIAS[n]} onClick={() => setRep((r) => ({ ...r, dias: r.dias.includes(n) ? r.dias.filter((x) => x !== n) : [...r.dias, n] }))}>{letra}</button>
          ))}
        </div>
      )}
      {rep.tipo !== "no" && rep.tipo !== "otra" && <span className="prop-ayuda">{esAccion ? "Si no la haces, pasa al siguiente bloque." : "Cada vez puedes poner con quién."}</span>}
    </div>
  );
}

/** Las subtareas de una tarea (`pasos`), para marcarlas, quitarlas y añadir más. `onCambiar(fn)` recibe la tarea y devuelve la nueva. */
export function Pasos({ pasos, onCambiar, compacto = false }) {
  const id = useId();
  const [nuevo, setNuevo] = useState("");
  return (
    <div className={`pasos${compacto ? " compacto" : ""}`}>
      {pasos.length > 0 && (
        <ul>
          {pasos.map((p) => (
            <li key={p.id} className={p.hecho ? "hecho" : undefined}>
              <label>
                <input type="checkbox" checked={p.hecho} onChange={() => onCambiar((a) => alternarPaso(a, p.id))} />
                <span>{p.texto}</span>
              </label>
              <button type="button" className="enlace" aria-label={`Quitar la subtarea: ${p.texto}`} onClick={() => onCambiar((a) => quitarPaso(a, p.id))}><Icon name="close" size={13} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="pasos-anadir">
        <label className="solo-lector" htmlFor={`${id}-p`}>Añadir una subtarea</label>
        <input
          id={`${id}-p`}
          className="campo"
          value={nuevo}
          placeholder="+ Añadir subtarea"
          onChange={(e) => setNuevo(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (!nuevo.trim()) return;
            onCambiar((a) => agregarPaso(a, nuevo));
            setNuevo("");
          }}
        />
      </div>
    </div>
  );
}
