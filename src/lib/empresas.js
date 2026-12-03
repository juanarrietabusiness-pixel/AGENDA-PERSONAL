// ============================================================
// La empresa en el texto de una tarea: «Revisar los copys #Feria del Lente», «Label de colchones #dcasa»
//
// Una tarea de trabajo es de una EMPRESA (un cliente de Juancito Ads). Se escribe con # y su nombre como salga: sin
// tildes ni mayúsculas, con o sin espacios ni apóstrofos, y basta con el principio del nombre si sólo una empresa
// empieza así («#dcasa» es «D'CASA Panamá», «#Baby Caleb» es «Baby Caleb Panamá»). La tarea pasa a esa empresa (y a
// Trabajo) y el # sale del título. Lo decide el CÓDIGO, no la IA: es exacto, al momento y gratis.
//
// En Google Tasks no hay categorías: lo que se escribe allá con #Empresa entra en su empresa, y lo de una empresa que
// sube de aquí lleva su #Empresa al final del título (así se ve allá y vuelve igual).
//
// Puro: lo usan la pantalla, el asistente, la lectura de Google Tasks y la vuelta de Juancito Ads.
// ============================================================

const base = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** La clave de un nombre: sólo letras y números, sin tildes ni mayúsculas («D'CASA Panamá» → «dcasapanama»). */
export const claveEmpresa = (nombre) => base(nombre).replace(/[^a-z0-9]/g, "");

/** Lo que puede ir entre las letras de un nombre escrito con #: espacios, apóstrofos, puntos, guiones, &. */
const SEPARADOR = /[\s'’`.\-_&]/;
const LETRA = /[\p{L}\p{N}]/u;

/** Las empresas que se conocen: las de Juancito Ads y las que ya llevan las tareas, sin repetir. */
export function empresasConocidas(empresas = [], acciones = []) {
  const vistas = new Map();
  for (const n of [...empresas, ...acciones.map((a) => a?.cliente)]) {
    const nombre = String(n ?? "").trim();
    const k = claveEmpresa(nombre);
    if (k.length >= 2 && !vistas.has(k)) vistas.set(k, nombre);
  }
  return [...vistas.values()];
}

/**
 * Las claves que valen para cada empresa: su nombre entero y el principio por palabras («dcasa», «dcasapanama»), de 3
 * letras o más. Un principio que comparten dos empresas no vale para ninguna (no se adivina).
 */
function clavesDe(empresas) {
  const enteras = new Map();
  const principios = new Map();
  for (const e of empresas) {
    const k = claveEmpresa(e);
    if (k.length < 2) continue;
    if (!enteras.has(k)) enteras.set(k, e);
    const palabras = base(e).split(/[^a-z0-9]+/).filter(Boolean);
    let p = "";
    for (const w of palabras.slice(0, -1)) {
      p += w;
      if (p.length < 3) continue;
      principios.set(p, principios.has(p) && principios.get(p) !== e ? null : e);
    }
  }
  const todas = new Map([...principios].filter(([, e]) => e));
  for (const [k, e] of enteras) todas.set(k, e);
  return todas;
}

/**
 * Busca un #Empresa en el texto. Devuelve { titulo (sin el #Empresa), cliente (el nombre exacto) } o, si no hay,
 * { titulo: el texto, cliente: null }. Gana el nombre más largo que encaje; el # tiene que ir pegado a la primera letra
 * y el nombre tiene que terminar donde termina una palabra.
 */
export function buscarEmpresa(texto, empresas = []) {
  const s = String(texto ?? "");
  const sinNada = { titulo: s.replace(/\s{2,}/g, " ").trim(), cliente: null };
  if (!s.includes("#") || !empresas.length) return sinNada;
  const claves = clavesDe(empresas);
  if (!claves.size) return sinNada;
  const max = Math.max(...[...claves.keys()].map((k) => k.length));
  for (let i = s.indexOf("#"); i >= 0; i = s.indexOf("#", i + 1)) {
    if (!LETRA.test(s[i + 1] ?? "")) continue;
    let k = "";
    let mejor = null;
    for (let j = i + 1; j < s.length && k.length <= max; j++) {
      const c = base(s[j]).replace(/[^a-z0-9]/g, "");
      if (!c) {
        if (SEPARADOR.test(s[j])) continue;
        break;
      }
      k += c;
      if (claves.has(k) && !LETRA.test(s[j + 1] ?? "")) mejor = { fin: j + 1, cliente: claves.get(k) };
    }
    if (mejor) {
      const titulo = `${s.slice(0, i)} ${s.slice(mejor.fin)}`.replace(/\s+([,.;:!?])/g, "$1").replace(/\s{2,}/g, " ").trim();
      return { titulo, cliente: mejor.cliente };
    }
  }
  return sinNada;
}

/**
 * «#hoy» en el título: una de tus 3 de hoy (★), y sale del título. Es el respaldo de la lista «Hoy» de Google Tasks.
 * Devuelve { titulo, hoy }.
 */
export function leerMarcaHoy(texto) {
  const s = String(texto ?? "");
  const re = /(^|\s)#hoy(?=$|[\s,.;:!?])/giu;
  if (!re.test(s)) return { titulo: s, hoy: false };
  return { titulo: s.replace(re, "$1").replace(/\s+([,.;:!?])/g, "$1").replace(/\s{2,}/g, " ").trim(), hoy: true };
}

/** El sombrero de las empresas: el de Juancito Ads (o el que se llame «trabajo»). */
export const sombreroDeEmpresas = (sombreros = []) => sombreros.find((s) => s.fuente === "juancito-ads")?.id ?? sombreros.find((s) => s.id === "trabajo")?.id ?? null;

/** Cómo sube a Google Tasks: con su #Empresa al final, si es de una empresa y no lo lleva ya. */
export function tituloParaGoogle(a) {
  const titulo = String(a?.titulo ?? "").trim();
  if (!a?.cliente) return titulo;
  return buscarEmpresa(titulo, [a.cliente]).cliente ? titulo : `${titulo} #${a.cliente}`;
}

/**
 * Una tarea con #Empresa en el título → la misma tarea en su empresa: el título sin el #, `cliente`, y el sombrero de
 * las empresas (si no va en un proyecto, que manda). Devuelve la misma tarea si no había nada que cambiar.
 */
export function conSuEmpresa(a, { empresas = [], sombreros = [] } = {}) {
  if (!a || !String(a.titulo ?? "").includes("#")) return a;
  const r = buscarEmpresa(a.titulo, empresas);
  if (!r.cliente || !r.titulo) return a;
  const s = a.proyectoId ? a.sombrero : (sombreroDeEmpresas(sombreros) ?? a.sombrero);
  return { ...a, titulo: r.titulo, cliente: r.cliente, sombrero: s ?? null };
}

/** Las tareas abiertas que llevan un #Empresa en el título y todavía no están en ella (para la vuelta). */
export function empresasEnTitulos(acciones = [], { empresas = [], sombreros = [] } = {}) {
  const cambios = [];
  for (const a of acciones) {
    if (a.estado !== "abierta" || !String(a.titulo ?? "").includes("#")) continue;
    const b = conSuEmpresa(a, { empresas, sombreros });
    if (b !== a) cambios.push(b);
  }
  return cambios;
}
