import { useCallback, useEffect, useState } from "react";
import Icon from "./componentes/Icon.jsx";
import Aclarar from "./componentes/Aclarar.jsx";
import Editar from "./componentes/Editar.jsx";
import EventoGoogle from "./componentes/EventoGoogle.jsx";
import Burbuja from "./componentes/Burbuja.jsx";
import MiniMes from "./componentes/MiniMes.jsx";
import CrearAqui from "./componentes/CrearAqui.jsx";
import Hoy from "./pantallas/Hoy.jsx";
import Plan from "./pantallas/Plan.jsx";
import Revision from "./pantallas/Revision.jsx";
import Tareas from "./pantallas/Tareas.jsx";
import Ajustes from "./pantallas/Ajustes.jsx";
import Entrar from "./pantallas/Entrar.jsx";
import Autorizar from "./pantallas/Autorizar.jsx";
import Recuperar from "./pantallas/Recuperar.jsx";
import { useAlmacen } from "./hooks/useAlmacen.js";
import { hoyEn, horaEn, sumarDias, lunesDe, textoLargo } from "./lib/fechas.js";
import { completar, posponer, soltar } from "./lib/metodo.js";
import { RITMO_BASE, aplicarRitmo } from "./lib/ritmo.js";
import { sombrerosDe } from "./lib/sombreros.js";
import { claveDeGoogle, CLASES_GOOGLE, convertir, QUE_ES } from "./lib/agenda.js";
import { aProyecto } from "./lib/tablero.js";
import { tema as temaDe } from "./lib/temas.js";
import { elegirVersiculo, ATRIBUCION } from "./lib/versiculos.js";

const PANTALLAS = [
  { id: "hoy", nombre: "Hoy", icono: "sun" },
  { id: "plan", nombre: "Plan", icono: "calendar" },
  { id: "tareas", nombre: "Tareas", icono: "checkSquare" },
];
// La revisión semanal guiada ya no va en el menú (decisión de Juan: «por ahora sólo me estorba»), pero su dirección sigue
// abriéndola: el aviso de Telegram del día de la revisión lleva ahí.
const OCULTAS = ["revision"];
// Las direcciones de antes siguen llevando a algún sitio.
const ANTES = { semana: "plan", sombreros: "plan", asistente: "hoy", mentor: "revision" };

const mayuscula = (t) => t.charAt(0).toUpperCase() + t.slice(1);

const pantallaDeLaDireccion = () => {
  const h = window.location.hash.replace("#", "").split("?")[0];
  if (ANTES[h]) return ANTES[h];
  return [...PANTALLAS.map((p) => p.id), ...OCULTAS, "ajustes"].includes(h) ? h : "hoy";
};

function useReloj() {
  const [ahora, setAhora] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setAhora(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  return ahora;
}

export default function App() {
  const reloj = useReloj();
  const hoy = hoyEn(undefined, reloj);
  const hora = horaEn(undefined, reloj);
  const almacen = useAlmacen(hoy);
  const { estado, cambiar, reiniciar, modo } = almacen;
  const [pantalla, setPantalla] = useState(pantallaDeLaDireccion);
  const [aclarando, setAclarando] = useState(null);
  const [editando, setEditando] = useState(null);
  const [asistente, setAsistente] = useState(false);
  // El menú de la izquierda, plegado o desplegado (en la computadora); se recuerda en este navegador.
  const [navPlegada, setNavPlegada] = useState(() => {
    try {
      return localStorage.getItem("nav-plegada") === "1";
    } catch {
      return false;
    }
  });
  // Ir a un día desde el mes chico del menú: Plan lo abre en esa semana.
  const [irA, setIrA] = useState(null);
  // «+» del teléfono: crear una tarea, reunión, compromiso o recordatorio desde cualquier pantalla.
  const [creando, setCreando] = useState(null);
  // Al volver de dar un permiso (Juancito Ads, Google), el servidor dice qué pasó en ?aviso=…
  const [mensaje, setMensaje] = useState(() => {
    const aviso = new URLSearchParams(window.location.search).get("aviso");
    return aviso && window.location.pathname === "/" ? { texto: aviso } : null;
  });
  const autorizando = window.location.pathname === "/autorizar";

  useEffect(() => {
    const alCambiar = () => setPantalla(pantallaDeLaDireccion());
    window.addEventListener("hashchange", alCambiar);
    return () => window.removeEventListener("hashchange", alCambiar);
  }, []);

  const avisar = useCallback((texto, extra = {}) => {
    setMensaje({ texto, ...extra });
    setTimeout(() => setMensaje((m) => (m?.texto === texto ? null : m)), extra.accion ? 9000 : 4500);
  }, []);

  useEffect(() => {
    if (!new URLSearchParams(window.location.search).get("aviso") || autorizando) return undefined;
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.hash}`);
    const t = setTimeout(() => setMensaje(null), 8000);
    return () => clearTimeout(t);
  }, [autorizando]);

  const tema = temaDe(estado?.ajustes?.tema);
  useEffect(() => {
    document.documentElement.style.setProperty("--acento", tema.acento);
    document.documentElement.style.setProperty("--sobre-acento", tema.sobreAcento);
    document.title = tema.nombre;
  }, [tema]);

  const conAcciones = useCallback((fn) => cambiar((e) => ({ ...e, acciones: fn(e.acciones) })), [cambiar]);

  if (modo === "cargando") return <div className="pantalla-entrada" role="status">Cargando…</div>;
  // El enlace de «¿Olvidaste tu contraseña?» se abre sin sesión.
  if (window.location.pathname === "/recuperar") return <Recuperar servidor={modo !== "prototipo"} />;
  if (modo === "acceso" || modo === "alta") return <Entrar modo={modo} almacen={almacen} />;
  if (autorizando) return modo === "servidor" ? <Autorizar /> : <div className="pantalla-entrada">El permiso de Claude necesita el servidor.</div>;

  const sombreros = sombrerosDe(estado.ajustes);
  const servidor = modo === "servidor";

  /** Marcar hecha (o reabrir) una acción. Si se repite, nace la siguiente. */
  /** Marcar hecha (o reabrir). Con `fijar`, queda también en tus 3 de hoy (lo hecho desde el enfoque sigue a la vista). */
  const onHecha = (id, { fijar = false } = {}) => {
    const a = estado.acciones.find((x) => x.id === id);
    if (!a) return;
    if (a.estado !== "abierta") {
      conAcciones((lista) => lista.map((x) => (x.id === id ? { ...x, estado: "abierta", hechaEl: null } : x)));
      avisar(`Reabierta: «${a.titulo}».`);
      return;
    }
    const { hecha, siguiente } = completar(fijar ? { ...a, enfoque: hoy } : a, hoy);
    conAcciones((lista) => [...lista.map((x) => (x.id === id ? hecha : x)), ...(siguiente ? [siguiente] : [])]);
    avisar(siguiente ? `Hecha. La siguiente queda para ${textoLargo(siguiente.cuando ?? siguiente.limite)}.` : `Hecha: «${a.titulo}».`, {
      accion: "Deshacer",
      alPulsar: () => conAcciones((lista) => lista.filter((x) => x.id !== siguiente?.id).map((x) => (x.id === id ? a : x))),
    });
  };

  /**
   * ★: una de tus 3 de hoy (o ya no). Darla la planea para hoy: si no la haces, sigue con su ★ mañana («Viene de
   * ayer», `pasarEstrellas`) y, con la lista «Hoy» de Google Tasks, va a esa lista.
   */
  const onEnfoque = (id) => {
    const a = estado.acciones.find((x) => x.id === id);
    if (!a) return;
    const fija = a.enfoque === hoy;
    conAcciones((lista) => lista.map((x) => (x.id === id ? (fija ? { ...x, enfoque: null, noHoy: null } : { ...x, enfoque: hoy, noHoy: null, cuando: hoy, ...(x.cuando !== hoy ? { pasadas: 0, vieneDe: null } : {}) }) : x)));
    avisar(fija ? `Quité «${a.titulo}» de tus 3 de hoy.` : `«${a.titulo}» es una de tus 3 de hoy.`);
  };

  /** «Hoy no»: la agenda deja de proponerla para el enfoque de hoy (sigue en su lista). */
  const onNoHoy = (id) => conAcciones((lista) => lista.map((x) => (x.id === id ? { ...x, noHoy: hoy, enfoque: x.enfoque === hoy ? null : x.enfoque } : x)));

  const onDecidir = (id, opcion) =>
    conAcciones((lista) => lista.map((x) => {
      if (x.id !== id) return x;
      if (opcion === "hoy") return posponer(x, hoy);
      if (opcion === "manana") return posponer(x, sumarDias(hoy, 1));
      if (opcion === "semana") return posponer(x, lunesDe(sumarDias(hoy, 7)));
      if (opcion === "algun-dia") return { ...x, lista: "algun-dia", cuando: null };
      return soltar(x, hoy);
    }));

  // Un evento se edita sobre lo GUARDADO (lo que se ve puede traer lo de esa vez: con quién, otra hora). Si se repite y
  // se abrió desde un día, ese día viaja con él: es el de «Esta vez».
  const onAbrir = (tipo, obj) => {
    if (tipo === "evento" && obj?.id) {
      const serie = estado.eventos.find((x) => x.id === obj.id);
      if (serie) return setEditando({ tipo, obj: serie.repite?.regla && !serie.fecha && obj.dia ? { ...serie, dia: obj.dia } : serie });
    }
    return setEditando({ tipo, obj });
  };

  /** «Convertir en proyecto»: la tarea con subtareas pasa a ser un proyecto y cada subtarea, una tarea suya. */
  const convertirEnProyecto = (a) => {
    const { proyecto, acciones } = aProyecto(a, hoy);
    cambiar((e) => ({ ...e, proyectos: [...e.proyectos, proyecto], acciones: [...e.acciones.filter((x) => x.id !== a.id), ...acciones] }));
    setEditando(null);
    avisar(`«${proyecto.nombre}» ahora es un proyecto con ${acciones.length} ${acciones.length === 1 ? "tarea" : "tareas"}.`);
  };

  /** Qué es un evento de Google para la agenda (reunión, rutina, especial): vale para toda su serie. */
  const claseGoogle = (evento, clase) => {
    cambiar((e) => ({ ...e, ajustes: { ...e.ajustes, clasesGoogle: { ...(e.ajustes.clasesGoogle ?? {}), [claveDeGoogle(evento)]: clase } } }));
    avisar(`«${evento.titulo}»: ${CLASES_GOOGLE[clase].toLowerCase()}${evento.serie ? ", todas las veces que se repite" : ""}.`);
  };

  const guardarEdicion = (obj, { como } = {}) => {
    if (como) {
      // Cambia de tipo (tarea ↔ reunión, etc.): se crea lo nuevo y se quita lo de antes, también en Google y Juancito Ads.
      const de = editando.tipo === "accion" ? "acciones" : "eventos";
      const r = convertir(obj, editando.tipo, como, hoy);
      const a = r.tipo === "accion" ? "acciones" : "eventos";
      cambiar((e) => {
        const sinViejo = { ...e, [de]: e[de].filter((x) => x.id !== obj.id) };
        return { ...sinViejo, [a]: [...sinViejo[a], r.obj] };
      });
      setEditando(null);
      avisar(`«${obj.titulo}» ahora es ${QUE_ES[como].toLowerCase()}.`);
      return;
    }
    const lista = editando.tipo === "accion" ? "acciones" : "eventos";
    cambiar((e) => ({ ...e, [lista]: e[lista].map((x) => (x.id === obj.id ? obj : x)) }));
    setEditando(null);
    avisar("Guardado.");
  };

  const borrarEdicion = (id) => {
    const lista = editando.tipo === "accion" ? "acciones" : "eventos";
    cambiar((e) => ({ ...e, [lista]: e[lista].filter((x) => x.id !== id) }));
    setEditando(null);
    avisar("Borrado.");
  };

  const enPrototipo = (texto) => {
    cambiar((e) => ({ ...e, bandeja: [{ id: `c-${Date.now()}`, texto, canal: "app", creada: hoy }, ...e.bandeja] }));
    avisar("Guardado en la Bandeja: en el prototipo la IA no está conectada. Lo aclaras tú.");
  };

  const terminarAclarar = (accion) => {
    const captura = aclarando;
    cambiar((e) => ({ ...e, bandeja: e.bandeja.filter((c) => c.id !== captura.id), acciones: accion ? [...e.acciones, accion] : e.acciones }));
    setAclarando(null);
    avisar(accion ? `Listo: «${accion.titulo}».` : "Borrado.");
  };

  const comunes = { estado, hoy, onHecha, onAbrir, avisar };

  // El versículo del día: en la barra lateral de la computadora; en el teléfono, en el resumen de la mañana por Telegram.
  const versiculo = elegirVersiculo({ momento: "manana", hoy, frecuencia: estado.ajustes?.frecuenciaVersiculos });

  const plegarNav = () => {
    setNavPlegada((v) => {
      try {
        localStorage.setItem("nav-plegada", v ? "0" : "1");
      } catch {
        /* sin almacenamiento, sólo esta visita */
      }
      return !v;
    });
  };
  const aplicarAlRitmo = (cambio, aviso) => {
    try {
      const r = aplicarRitmo(estado.ritmo ?? RITMO_BASE, { hoy, ...cambio });
      cambiar((e) => ({ ...e, ritmo: r.ritmo }));
      if (aviso) avisar(aviso(r.bloque));
      return null;
    } catch (err) {
      return err.message;
    }
  };
  const irAlDia = (dia) => {
    setIrA({ dia, n: Date.now() });
    if (pantalla !== "plan") window.location.hash = "plan";
  };

  // Modo enfoque: sólo Hoy, con la tarjeta del bloque de ahora resaltada; el menú queda borroso y quieto, y crear y el
  // asistente se apartan hasta salir o acabar el bloque.
  const enEnfoque = estado.ajustes?.enfoque?.dia === hoy && Boolean(estado.ajustes.enfoque.hasta) && hora < estado.ajustes.enfoque.hasta;

  return (
    <div className={`app${asistente && !enEnfoque ? " con-asistente" : ""}${navPlegada ? " nav-plegada" : ""}${enEnfoque ? " en-enfoque" : ""}`}>
      <header className="cabecera" inert={enEnfoque}>
        <button type="button" className="boton-menu" onClick={plegarNav} aria-expanded={!navPlegada} aria-controls="nav-principal" aria-label={navPlegada ? "Desplegar el menú" : "Plegar el menú"} title={navPlegada ? "Desplegar el menú" : "Plegar el menú"}>
          <Icon name="menu" size={20} />
        </button>
        <div className="marca"><span className="marca-punto" aria-hidden="true" />{tema.nombre}</div>
        {modo === "prototipo" && <span className="chip">Prototipo</span>}
        <span className="cabecera-fecha">{mayuscula(textoLargo(hoy))}</span>
      </header>
      <div className="cuerpo">
        <nav className="nav" id="nav-principal" aria-label="Secciones" inert={enEnfoque}>
          {PANTALLAS.map((p) => (
            <a key={p.id} href={`#${p.id}`} aria-current={pantalla === p.id ? "page" : undefined} aria-label={p.nombre} title={navPlegada ? p.nombre : undefined}>
              <Icon name={p.icono} size={22} />
              <span className="nav-texto">{p.nombre}</span>
            </a>
          ))}
          <MiniMes estado={estado} hoy={hoy} sombreros={sombreros} onDia={irAlDia} />
          {versiculo && (
            <blockquote className="nav-versiculo">
              «{versiculo.texto}»<cite>{versiculo.ref} <span className="solo-lector">({ATRIBUCION})</span></cite>
            </blockquote>
          )}
          <a href="#ajustes" aria-current={pantalla === "ajustes" ? "page" : undefined} aria-label="Ajustes" title={navPlegada ? "Ajustes" : undefined}>
            <Icon name="settings" size={22} /> <span className="nav-texto">Ajustes</span>
          </a>
        </nav>
        <main className="contenido" id="contenido">
          {(pantalla === "hoy" || enEnfoque) && <Hoy {...comunes} cambiar={cambiar} hora={hora} onDecidir={onDecidir} onEnfoque={onEnfoque} onNoHoy={onNoHoy} onAsistente={() => (servidor ? setAsistente(true) : estado.bandeja[0] && setAclarando(estado.bandeja[0]))} />}
          {pantalla === "plan" && !enEnfoque && <Plan {...comunes} hora={hora} cambiar={cambiar} servidor={servidor} recargar={almacen.recargar} irA={irA} />}
          {pantalla === "tareas" && !enEnfoque && <Tareas {...comunes} cambiar={cambiar} onEnfoque={onEnfoque} />}
          {pantalla === "revision" && !enEnfoque && <Revision {...comunes} cambiar={cambiar} onDecidir={onDecidir} recargar={almacen.recargar} servidor={servidor} onAsistente={() => (servidor ? setAsistente(true) : estado.bandeja[0] && setAclarando(estado.bandeja[0]))} />}
          {pantalla === "ajustes" && !enEnfoque && (
            <Ajustes estado={estado} cambiar={cambiar} reiniciar={modo === "prototipo" ? reiniciar : null} salir={servidor ? almacen.salir : null} servidor={servidor} recargar={almacen.recargar} avisar={avisar} />
          )}
        </main>
      </div>

      {!enEnfoque && <button type="button" className="boton-crear" onClick={() => setCreando({ dia: hoy })} aria-label="Crear: una tarea, una reunión, un compromiso o un recordatorio">
        <Icon name="plus" size={26} />
      </button>}
      {creando && <CrearAqui en={creando} hoy={hoy} estado={estado} sombreros={sombreros} cambiar={cambiar} aplicarAlRitmo={aplicarAlRitmo} avisar={avisar} onCerrar={() => setCreando(null)} />}

      {!enEnfoque && <Burbuja estado={estado} servidor={servidor} recargar={almacen.recargar} avisar={avisar} abierta={asistente} setAbierta={setAsistente} onPrototipo={enPrototipo} />}

      <div role="status" aria-live="polite" className={mensaje ? "aviso toast" : "solo-lector"}>
        {mensaje && (
          <>
            <span>{mensaje.texto}</span>
            {mensaje.accion && (
              <button type="button" className="boton" onClick={() => { mensaje.alPulsar?.(); setMensaje(null); }}>{mensaje.accion}</button>
            )}
          </>
        )}
      </div>

      {almacen.fallo && (
        <div role="alert" className="aviso rojo" style={{ position: "fixed", left: 16, right: 16, bottom: 140, zIndex: 60 }}>
          <span>{almacen.fallo}</span>
          <button type="button" className="boton fantasma" onClick={almacen.limpiarFallo}>Cerrar</button>
        </div>
      )}
      {aclarando && <Aclarar captura={aclarando} hoy={hoy} onListo={terminarAclarar} onCerrar={() => setAclarando(null)} />}
      {editando?.tipo === "google" && <EventoGoogle evento={editando.obj} ajustes={estado.ajustes} onCambiar={claseGoogle} onCerrar={() => setEditando(null)} />}
      {editando && editando.tipo !== "google" && (
        <Editar
          tipo={editando.tipo}
          obj={editando.obj}
          sombreros={sombreros}
          proyectos={estado.proyectos}
          hoy={hoy}
          onGuardar={guardarEdicion}
          onBorrar={editando.obj.fuente === "google" ? null : borrarEdicion}
          onProyecto={convertirEnProyecto}
          onCerrar={() => setEditando(null)}
        />
      )}
    </div>
  );
}
