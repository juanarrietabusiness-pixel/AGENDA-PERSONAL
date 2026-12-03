import { useId, useState } from "react";
import Icon from "./Icon.jsx";
import { useDialogo } from "../hooks/useDialogo.js";
import { limpiarPasos } from "../lib/metodo.js";
import { agregarPaso, quitarPaso, alternarPaso } from "../lib/tablero.js";
import { QUE_ES, esDeAccion, normalizarEvento, esTodoElDia } from "../lib/agenda.js";
import { describir } from "../lib/recurrencia.js";
import { textoLargo, DIAS } from "../lib/fechas.js";
import { TIPOS_REPITE, leerRepeticion, tareaQueSeRepite, eventoQueSeRepite, conEstaVez } from "../lib/repetir.js";

const DIAS_SEMANA = [[1, "L"], [2, "M"], [3, "X"], [4, "J"], [5, "V"], [6, "S"], [0, "D"]];

/**
 * Editar una tarea, un recordatorio o un evento: lo que hace falta y nada más (qué, qué es, sombrero, proyecto, cuándo,
 * se repite, pasos y notas). Lo hecho se puede reabrir. Lo de Juancito Ads y Google se cambia allá solo (lo hace el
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
  const [verPasos, setVerPasos] = useState(() => (obj.pasos ?? []).length > 0);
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
  const puedeProyecto = esAccion && !cambiaDeTipo && onProyecto && !obj.juancito?.id && !f.proyectoId && (f.pasos ?? []).length > 0;

  return (
    <div className="capa" onClick={(e) => e.target === e.currentTarget && onCerrar()}>
      <form ref={ref} className="dialogo" role="dialog" aria-modal="true" aria-labelledby={`${id}-t`} onSubmit={guardar}>
        <h2 id={`${id}-t`}>{QUE_ES[que] ?? "Evento"}</h2>
        {(obj.juancito?.id || obj.google?.id || obj.fuente === "google") && (
          <p className="nota-fuente">
            {obj.juancito?.id ? "Vive también en Juancito Ads: al marcarla hecha aquí, se marca allá." : `Vive también en Google (${obj.google?.cuenta ?? "tu cuenta"}): lo que cambies aquí se cambia allá.`}
          </p>
        )}

        <label className="etiqueta" htmlFor={`${id}-titulo`}>Qué</label>
        <input id={`${id}-titulo`} className="campo" value={f.titulo ?? ""} onChange={poner("titulo")} required />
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

        <p className="etiqueta" id={`${id}-que`}>¿Qué es?</p>
        <div className="opciones-clase" role="group" aria-labelledby={`${id}-que`}>
          <button type="button" className="chip-boton" aria-pressed={que === "tarea"} onClick={() => setQue("tarea")}>Tarea</button>
          <button type="button" className="chip-boton" aria-pressed={que === "recordatorio"} onClick={() => setQue("recordatorio")}>Recordatorio</button>
          <button type="button" className="chip-boton" aria-pressed={!esDeAccion(que)} onClick={() => !esDeAccion(que) || setQue(f.conPersonas ? "reunion" : "evento")}>Evento</button>
        </div>
        {!esDeAccion(que) && (
          <>
            <label className="casilla">
              <input type="checkbox" checked={que === "reunion" || Boolean(f.conPersonas)} onChange={(e) => (que === "especial" ? setF((x) => ({ ...x, conPersonas: e.target.checked })) : setQue(e.target.checked ? "reunion" : "evento"))} />
              <span>Es con otras personas (reunión o cita)</span>
            </label>
            <label className="casilla">
              <input
                type="checkbox"
                checked={que === "especial"}
                onChange={(e) => {
                  if (e.target.checked) {
                    setF((x) => ({ ...x, conPersonas: que === "reunion" || Boolean(x.conPersonas) }));
                    setQue("especial");
                  } else setQue(f.conPersonas ? "reunion" : "evento");
                }}
              />
              <span><Icon name="star" size={13} style={{ display: "inline", verticalAlign: "-2px" }} /> Especial: que no se me pase</span>
            </label>
          </>
        )}
        {cambiaDeTipo && (
          <p className="nota-fuente" role="status">
            Al guardar pasa a ser {QUE_ES[que].toLowerCase()}, con el día{esDeAccion(que) ? " y la hora" : ", la hora y lo que dura"} de abajo.
            {obj.juancito?.id && !esDeAccion(que) ? " En Juancito Ads la tarea quedará como hecha." : ""}
          </p>
        )}
        {esAccion && !cambiaDeTipo && (
          <div className="botones" style={{ marginTop: "var(--sp-3)" }}>
            <button type="button" className={`boton${hecha ? "" : " primario"}`} aria-pressed={hecha} onClick={() => setF((x) => (x.estado === "hecha" ? { ...x, estado: "abierta", hechaEl: null } : { ...x, estado: "hecha", hechaEl: hoy }))}>
              <Icon name={hecha ? "undo" : "check"} size={16} /> {hecha ? "Reabrir" : "Marcar hecha"}
            </button>
          </div>
        )}

        <div className="campos-2">
          <div>
            <label className="etiqueta" htmlFor={`${id}-s`}>Sombrero</label>
            <select id={`${id}-s`} className="campo" value={f.sombrero ?? ""} onChange={poner("sombrero")}>
              <option value="">Sin sombrero</option>
              {sombreros.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
            </select>
          </div>
          {esAccion && (
            <div>
              <label className="etiqueta" htmlFor={`${id}-p`}>Proyecto</label>
              <select id={`${id}-p`} className="campo" value={f.proyectoId ?? ""} onChange={poner("proyectoId")}>
                <option value="">Ninguno</option>
                {deSombrero.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
              </select>
            </div>
          )}
        </div>

        {esAccion ? (
          <div className="campos-2">
            <div>
              <label className="etiqueta" htmlFor={`${id}-c`}>{rep.tipo !== "no" ? "La próxima vez" : "Cuándo la haces"}</label>
              <input id={`${id}-c`} type="date" className="campo" value={f.cuando ?? ""} onChange={poner("cuando")} />
            </div>
            <div>
              <label className="etiqueta" htmlFor={`${id}-h`}>Hora</label>
              <input id={`${id}-h`} type="time" className="campo" value={f.hora ?? ""} onChange={poner("hora")} />
            </div>
            <div>
              <label className="etiqueta" htmlFor={`${id}-l`}>Fecha límite (sólo si es real)</label>
              <input id={`${id}-l`} type="date" className="campo" value={f.limite ?? ""} onChange={poner("limite")} />
            </div>
          </div>
        ) : (
          <div className="campos-2">
            {!repiteEvento && (
              <div>
                <label className="etiqueta" htmlFor={`${id}-f`}>Día</label>
                <input id={`${id}-f`} type="date" className="campo" value={f.fecha ?? ""} onChange={poner("fecha")} />
              </div>
            )}
            <div className="campos-2" style={{ marginTop: 0 }}>
              <div>
                <label className="etiqueta" htmlFor={`${id}-i`}>Empieza{!f.inicio ? <span className="nota"> (vacío: todo el día)</span> : null}</label>
                <input id={`${id}-i`} type="time" className="campo" value={f.inicio ?? ""} onChange={poner("inicio")} />
              </div>
              <div>
                <label className="etiqueta" htmlFor={`${id}-fi`}>Termina</label>
                <input id={`${id}-fi`} type="time" className="campo" value={f.fin ?? ""} onChange={poner("fin")} />
              </div>
            </div>
          </div>
        )}

        <Repite id={id} rep={rep} setRep={setRep} regla={obj.repite?.regla} esAccion={esAccion} />
        {esAccion && rep.tipo !== "no" && <p className="nota-fuente">Va a su bloque ese día; si no la haces, pasa al siguiente, nunca más allá de la próxima vez.</p>}
        {!esAccion && rep.tipo !== "no" && (que === "reunion" || que === "especial" || f.conPersonas) && <p className="nota-fuente">Se ve en color, con su aviso. En cada vez puedes poner con quién es.</p>}

        {dia && rep.tipo !== "no" && (
          <fieldset className="esta-vez">
            <legend>Esta vez · {textoLargo(dia)}</legend>
            <label className="casilla">
              <input type="checkbox" checked={vez.quitada} onChange={(e) => setVez((v) => ({ ...v, quitada: e.target.checked }))} />
              <span>Esta vez no hay</span>
            </label>
            {!vez.quitada && (
              <>
                <label className="etiqueta" htmlFor={`${id}-vq`}>Con quién</label>
                <input id={`${id}-vq`} className="campo" value={vez.personas} onChange={(e) => setVez((v) => ({ ...v, personas: e.target.value }))} placeholder="Pedro, Ana…" />
                <div className="campos-2">
                  <div>
                    <label className="etiqueta" htmlFor={`${id}-vi`}>Esta vez empieza</label>
                    <input id={`${id}-vi`} type="time" className="campo" value={vez.inicio} onChange={(e) => setVez((v) => ({ ...v, inicio: e.target.value }))} />
                  </div>
                  <div>
                    <label className="etiqueta" htmlFor={`${id}-vf`}>Termina</label>
                    <input id={`${id}-vf`} type="time" className="campo" value={vez.fin} onChange={(e) => setVez((v) => ({ ...v, fin: e.target.value }))} />
                  </div>
                </div>
                <label className="etiqueta" htmlFor={`${id}-vn`}>Notas de esta vez</label>
                <textarea id={`${id}-vn`} className="campo" rows={2} value={vez.notas} onChange={(e) => setVez((v) => ({ ...v, notas: e.target.value }))} placeholder="De qué se habla, qué llevar…" />
              </>
            )}
          </fieldset>
        )}

        {esAccion && (
          <label className="casilla">
            <input type="checkbox" checked={Boolean(f.importante)} onChange={poner("importante")} /> Importante
          </label>
        )}

        {esAccion && !cambiaDeTipo && (
          verPasos ? (
            <>
              <p className="etiqueta">Pasos <span className="nota">(se marcan sin abrirla)</span></p>
              <Pasos pasos={f.pasos ?? []} onCambiar={(fn) => setF((x) => fn(x))} enfocar={(obj.pasos ?? []).length === 0} />
              {puedeProyecto && (
                <button type="button" className="boton fantasma" style={{ marginTop: "var(--sp-2)" }} onClick={() => onProyecto(limpiar())}>
                  <Icon name="layers" size={15} /> Convertir en proyecto
                </button>
              )}
            </>
          ) : (
            <button type="button" className="enlace anadir-pasos" onClick={() => setVerPasos(true)}>+ Añadir pasos</button>
          )
        )}

        <label className="etiqueta" htmlFor={`${id}-n`}>Notas</label>
        <textarea id={`${id}-n`} className="campo" value={f.notas ?? ""} onChange={(e) => setF((x) => ({ ...x, notas: e.target.value }))} placeholder="Lo que haga falta recordar: qué llevar, de qué se habló, enlaces…" />

        <div className="botones" style={{ justifyContent: "space-between", marginTop: "var(--sp-5)" }}>
          {onBorrar ? (
            <button type="button" className="boton fantasma" style={{ color: "var(--rojo)" }} onClick={() => (confirmarBorrar ? onBorrar(obj.id) : setConfirmarBorrar(true))}>
              <Icon name="trash" size={16} /> {confirmarBorrar ? "¿Seguro? Pulsa otra vez" : "Borrar"}
            </button>
          ) : <span />}
          <div className="botones">
            <button type="button" className="boton grande fantasma" onClick={onCerrar}>Cancelar</button>
            <button type="submit" className="boton grande primario">Guardar</button>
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
    <>
      <label className="etiqueta" htmlFor={`${id}-r`}>Se repite</label>
      <select id={`${id}-r`} className="campo" value={rep.tipo} onChange={(e) => setRep((r) => ({ ...r, tipo: e.target.value }))}>
        {Object.entries(TIPOS_REPITE).map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        {otra && <option value="otra">{(() => { try { return describir(regla); } catch { return "Como estaba"; } })()}</option>}
      </select>
      {rep.tipo === "semanal" && (
        <div className="dias-semana-elegir" role="group" aria-label={esAccion ? "Qué días la haces" : "Qué días"} style={{ marginTop: "var(--sp-2)" }}>
          {DIAS_SEMANA.map(([n, letra]) => (
            <button key={n} type="button" className="chip-boton" aria-pressed={rep.dias.includes(n)} aria-label={DIAS[n]} onClick={() => setRep((r) => ({ ...r, dias: r.dias.includes(n) ? r.dias.filter((x) => x !== n) : [...r.dias, n] }))}>{letra}</button>
          ))}
        </div>
      )}
    </>
  );
}

/** Los pasos de una tarea, para marcarlos, quitarlos y añadir más. `onCambiar(fn)` recibe la tarea y devuelve la nueva. */
export function Pasos({ pasos, onCambiar, compacto = false, enfocar = false }) {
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
              <button type="button" className="enlace" aria-label={`Quitar el paso: ${p.texto}`} onClick={() => onCambiar((a) => quitarPaso(a, p.id))}><Icon name="close" size={13} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="pasos-anadir">
        <label className="solo-lector" htmlFor={`${id}-p`}>Un paso más</label>
        <input
          id={`${id}-p`}
          className="campo"
          autoFocus={enfocar}
          value={nuevo}
          placeholder="+ Un paso…"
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
