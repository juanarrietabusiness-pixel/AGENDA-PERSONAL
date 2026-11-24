import { useCallback, useRef, useState } from "react";
import { moverEnLista } from "../lib/semana.js";

/**
 * Ordenar una lista a mano por su ASA (⋮⋮): se arrastra con el ratón o con el dedo (punteros, no el arrastre de HTML,
 * que en el teléfono no va), y con el teclado las flechas ↑/↓ suben o bajan un puesto. Mientras se arrastra, la fila
 * sigue al dedo y las demás se apartan para enseñar dónde cae.
 *
 *   const ord = useOrdenar((clave, ids) => …);       // ids en el orden nuevo
 *   <Fila … ordenar={ord.de(a, lista, "bloque-1")} />
 *
 * `de` devuelve { ref, asa, style, moviendo } para la fila; varias listas pueden compartir el mismo `useOrdenar`.
 */
export function useOrdenar(onOrden) {
  const [mov, setMov] = useState(null);
  const movRef = useRef(null);
  const filas = useRef(new Map());
  const poner = (m) => {
    movRef.current = m;
    setMov(m);
  };

  const registrar = useCallback((clave, id) => (el) => {
    const k = `${clave}\u0000${id}`;
    if (el) filas.current.set(k, el);
    else filas.current.delete(k);
  }, []);

  const de = (a, lista, clave = "lista") => {
    const ids = lista.map((x) => x.id);
    const i = ids.indexOf(a.id);
    const m = mov && mov.clave === clave ? mov : null;
    let style;
    if (m && m.empezado) {
      if (m.id === a.id) style = { transform: `translateY(${m.dy}px)`, position: "relative", zIndex: 3, transition: "none" };
      else {
        const j = m.ids.indexOf(a.id);
        const desplaza = m.desde < m.destino ? j > m.desde && j <= m.destino ? -m.paso : 0 : j >= m.destino && j < m.desde ? m.paso : 0;
        style = { transform: desplaza ? `translateY(${desplaza}px)` : undefined, transition: "transform 0.15s ease" };
      }
    }
    const asa = {
      type: "button",
      className: "asa-orden",
      "aria-label": `Mover «${a.titulo}»: flechas arriba y abajo`,
      title: "Arrastra para ordenar (o flechas ↑ ↓)",
      onPointerDown: (e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        const rects = ids.map((x) => filas.current.get(`${clave}\u0000${x}`)?.getBoundingClientRect() ?? null);
        if (rects[i] == null) return;
        const sig = rects[i + 1] ?? null;
        const ant = rects[i - 1] ?? null;
        const paso = sig ? sig.top - rects[i].top : ant ? rects[i].top - ant.top : rects[i].height;
        poner({ clave, id: a.id, ids, desde: i, destino: i, y0: e.clientY, dy: 0, rects, paso, empezado: false });
      },
      onPointerMove: (e) => {
        const m0 = movRef.current;
        if (!m0 || m0.id !== a.id || m0.clave !== clave) return;
        const r = m0.rects[m0.desde];
        // No sale de su lista: entre la primera y la última fila (un poco más, para que se note el tope).
        const primera = m0.rects.find(Boolean);
        const ultima = [...m0.rects].reverse().find(Boolean);
        const dy = Math.max(primera.top - r.top - 8, Math.min(ultima.bottom - r.bottom + 8, e.clientY - m0.y0));
        if (!m0.empezado && Math.abs(dy) < 4) return;
        const centro = r.top + r.height / 2 + dy;
        let destino = 0;
        m0.rects.forEach((x, j) => {
          if (j !== m0.desde && x && x.top + x.height / 2 < centro) destino++;
        });
        poner({ ...m0, dy, destino, empezado: true });
      },
      onPointerUp: () => {
        const m0 = movRef.current;
        poner(null);
        if (m0 && m0.empezado && m0.destino !== m0.desde) onOrden(clave, moverEnLista(m0.ids, m0.id, m0.destino));
      },
      onPointerCancel: () => poner(null),
      onLostPointerCapture: () => movRef.current && !movRef.current.empezado && poner(null),
      onKeyDown: (e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        const j = i + (e.key === "ArrowUp" ? -1 : 1);
        if (j < 0 || j >= ids.length) return;
        onOrden(clave, moverEnLista(ids, a.id, j));
      },
      // Que el asa no empiece el arrastre de HTML de la fila (el que lleva la tarea a otro día o a otra columna).
      onDragStart: (e) => {
        e.preventDefault();
        e.stopPropagation();
      },
      draggable: false,
    };
    return { ref: registrar(clave, a.id), asa, style, moviendo: Boolean(m?.empezado && m.id === a.id) };
  };

  return { de, activo: Boolean(mov?.empezado) };
}
