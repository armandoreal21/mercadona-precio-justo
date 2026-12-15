import { Injectable, signal } from '@angular/core';

/**
 * Catálogo común de canciones del karaoke. Vive en Firebase Realtime Database, en su propio nodo
 * (/karaokeCatalogo/{videoId}), separado de /salas: es el mismo para todas las salas y dispositivos, y no
 * le afecta que se refresque la página, se cierre una sala o se borren todas las salas.
 *
 * Reglas del catálogo:
 * - Desde la sala solo se puede eliminar una canción concreta (desde su detalle).
 * - Las operaciones masivas (añadir varias, cambiar categoría a varias, eliminar varias, importar JSON que
 *   sustituye el catálogo entero) solo se usan desde la página de gestión (/gestion-catalogo, sin enlace).
 * - Se puede descargar completo con exportar() por si hay que reconstruirlo.
 *
 * Las categorías viven en /karaokeCategorias/{clave} = { etiqueta, orden }. Si el nodo está vacío se usan
 * las categorías por defecto; la primera vez que se editan desde la gestión se guardan en Firebase.
 */

/** Clave estable de la categoría (la etiqueta puede cambiar sin romper nada). Sin categoría = null. */
export type CategoriaCatalogo = string;

export interface CategoriaDef { clave: CategoriaCatalogo; etiqueta: string; }

/** Categorías iniciales (se usan mientras no haya categorías guardadas en Firebase). */
export const CATEGORIAS_CATALOGO: ReadonlyArray<CategoriaDef> = [
  { clave: 'reguetonViejo', etiqueta: 'Reguetón old school' },
  { clave: 'bso', etiqueta: 'BSO y sintonías' },
  { clave: 'clasicosIngles', etiqueta: 'Clásicos en inglés' },
  { clave: 'baladas', etiqueta: 'Baladas épicas' },
  { clave: 'rumbaVerbena', etiqueta: 'Rumba y verbena' },
  { clave: 'topActual', etiqueta: 'Éxitos España hoy' },
  { clave: 'top2000', etiqueta: 'Éxitos España 2000s' },
  { clave: 'popRock8090', etiqueta: 'Pop-rock español 80s/90s' },
  { clave: 'otros', etiqueta: 'Otros' }
];

export const ETIQUETA_SIN_CLASIFICAR = 'Sin clasificar';

export interface EntradaCatalogo {
  videoId: string;
  titulo: string;
  canal: string;
  duracionSeg: number;
  categoria: CategoriaCatalogo | null;
  /** Veces que ha sonado en la aplicación (solo suma cuando de verdad se reproduce). */
  reproducciones: number;
  creadoEn: number;
  ultimaReproduccion: number | null;
}

export interface DatosCatalogo {
  videoId: string;
  titulo: string;
  canal: string;
  duracionSeg: number;
  sinTitulo?: boolean;
}

export type EstadoCargaCatalogo = 'cargando' | 'listo' | 'error';

const RUTA = '/karaokeCatalogo';
const RUTA_CATEGORIAS = '/karaokeCategorias';
const TITULO_PROVISIONAL = 'Vídeo de YouTube';

/** Formato válido de una clave de categoría (también sirve como clave de Firebase). */
function claveValida(c: unknown): c is string {
  return typeof c === 'string' && /^[\w-]{1,40}$/.test(c);
}

/** Genera una clave a partir de la etiqueta («Rock en español» → «rockEnEspanol»), sin repetir ninguna existente. */
export function claveDesdeEtiqueta(etiqueta: string, existentes: Iterable<string>): string {
  const palabras = (etiqueta || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s-]/g, ' ').trim().split(/[\s_-]+/).filter(Boolean);
  let base = palabras.map((w, i) => i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()).join('').slice(0, 32);
  if (!base) base = 'categoria';
  const usadas = new Set(existentes);
  let clave = base;
  for (let n = 2; usadas.has(clave); n++) clave = `${base}${n}`;
  return clave;
}

function idValido(id: unknown): id is string {
  return typeof id === 'string' && /^[\w-]{11}$/.test(id);
}

/** Valida una entrada leída de Firebase (los campos nulos no se guardan, así que pueden faltar). */
function sanear(bruto: any, videoId?: string): EntradaCatalogo | null {
  if (!bruto || typeof bruto !== 'object') return null;
  const id = String(bruto.videoId || videoId || '');
  if (!idValido(id)) return null;
  const num = (v: any): number => (typeof v === 'number' && isFinite(v) && v >= 0 ? Math.round(v) : 0);
  return {
    videoId: id,
    titulo: String(bruto.titulo || TITULO_PROVISIONAL).slice(0, 200),
    canal: String(bruto.canal || '').slice(0, 100),
    duracionSeg: num(bruto.duracionSeg),
    categoria: claveValida(bruto.categoria) ? bruto.categoria : null,
    reproducciones: num(bruto.reproducciones),
    creadoEn: num(bruto.creadoEn) || Date.now(),
    ultimaReproduccion: num(bruto.ultimaReproduccion) || null
  };
}

/** Forma que se guarda en Firebase: sin campos nulos ni undefined (Firebase no los admite). */
function paraGuardar(e: EntradaCatalogo): Record<string, unknown> {
  const o: Record<string, unknown> = {
    videoId: e.videoId, titulo: e.titulo, canal: e.canal, duracionSeg: e.duracionSeg,
    reproducciones: e.reproducciones, creadoEn: e.creadoEn
  };
  if (e.categoria) o['categoria'] = e.categoria;
  if (e.ultimaReproduccion) o['ultimaReproduccion'] = e.ultimaReproduccion;
  return o;
}

function nueva(d: DatosCatalogo, categoria: CategoriaCatalogo | null = null): EntradaCatalogo | null {
  return sanear({
    videoId: d.videoId, titulo: d.titulo, canal: d.canal, duracionSeg: d.duracionSeg,
    reproducciones: 0, creadoEn: Date.now(), categoria
  });
}

/** Lee el nodo de categorías de Firebase ({ clave: { etiqueta, orden } }) y lo ordena. */
function leerCategorias(valor: any): CategoriaDef[] {
  if (!valor || typeof valor !== 'object') return [];
  return Object.keys(valor)
    .filter(claveValida)
    .map(clave => ({ clave, etiqueta: String(valor[clave]?.etiqueta || clave).slice(0, 60), orden: Number(valor[clave]?.orden) || 0 }))
    .sort((a, b) => a.orden - b.orden || a.etiqueta.localeCompare(b.etiqueta, 'es'))
    .map(({ clave, etiqueta }) => ({ clave, etiqueta }));
}

function categoriasParaGuardar(lista: ReadonlyArray<CategoriaDef>): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  lista.forEach((c, i) => { o[c.clave] = { etiqueta: c.etiqueta, orden: i }; });
  return o;
}

export interface ResultadoAltaMasiva { nuevas: number; actualizadas: number; sinCambios: number; }

/** Completa lo que falte de una canción ya existente (título provisional, canal, duración). */
function completar(actual: EntradaCatalogo, d: DatosCatalogo): EntradaCatalogo {
  const copia = { ...actual };
  if (actual.titulo === TITULO_PROVISIONAL && !d.sinTitulo && d.titulo) copia.titulo = d.titulo.slice(0, 200);
  if (!actual.canal && d.canal) copia.canal = d.canal.slice(0, 100);
  if (!actual.duracionSeg && d.duracionSeg > 0) copia.duracionSeg = Math.round(d.duracionSeg);
  return copia;
}

@Injectable({ providedIn: 'root' })
export class KaraokeCatalogoService {
  /** Catálogo completo, mientras haya alguien escuchando (ver escuchar()). */
  readonly lista = signal<EntradaCatalogo[]>([]);
  readonly estadoCarga = signal<EstadoCargaCatalogo>('cargando');
  /** Categorías vigentes (las de Firebase o, si aún no hay, las de por defecto). */
  readonly categorias = signal<ReadonlyArray<CategoriaDef>>(CATEGORIAS_CATALOGO);

  private conexion: Promise<{ db: any; m: any } | null> | null = null;
  private oyentes = 0;
  private cancelarEscucha: (() => void) | null = null;
  private cancelarEscuchaCategorias: (() => void) | null = null;

  etiquetaCategoria(categoria: CategoriaCatalogo | null): string {
    return this.categorias().find(c => c.clave === categoria)?.etiqueta ?? ETIQUETA_SIN_CLASIFICAR;
  }

  /** true si la canción no tiene categoría o tiene una que ya no existe. */
  sinClasificar(e: EntradaCatalogo): boolean {
    return !e.categoria || !this.categorias().some(c => c.clave === e.categoria);
  }

  obtener(videoId: string): EntradaCatalogo | null {
    return this.lista().find(e => e.videoId === videoId) ?? null;
  }

  // --- Lectura en directo ---

  /** Empieza a recibir el catálogo en directo. Devuelve la función que deja de escuchar. */
  escuchar(): () => void {
    this.oyentes++;
    if (this.oyentes === 1) void this.iniciarEscucha();
    let activo = true;
    return () => {
      if (!activo) return;
      activo = false;
      this.oyentes--;
      if (this.oyentes === 0) {
        this.cancelarEscucha?.();
        this.cancelarEscucha = null;
        this.cancelarEscuchaCategorias?.();
        this.cancelarEscuchaCategorias = null;
      }
    };
  }

  private async iniciarEscucha(): Promise<void> {
    this.estadoCarga.set('cargando');
    const c = await this.conectar();
    if (!c) { this.estadoCarga.set('error'); return; }
    if (this.oyentes === 0) return;
    try {
      this.cancelarEscucha = c.m.onValue(c.m.ref(c.db, RUTA), (snap: any) => {
        const valor = snap.val() || {};
        const lista: EntradaCatalogo[] = [];
        for (const id of Object.keys(valor)) {
          const e = sanear(valor[id], id);
          if (e) lista.push(e);
        }
        this.lista.set(lista);
        this.estadoCarga.set('listo');
      }, () => this.estadoCarga.set('error'));
      this.cancelarEscuchaCategorias = c.m.onValue(c.m.ref(c.db, RUTA_CATEGORIAS), (snap: any) => {
        const lista = leerCategorias(snap.val());
        this.categorias.set(lista.length ? lista : CATEGORIAS_CATALOGO);
      }, () => { /* sin permiso o sin red: se quedan las categorías por defecto */ });
    } catch (e) {
      this.estadoCarga.set('error');
    }
  }

  // --- Escritura (siempre sobre una sola canción) ---

  /** Da de alta una canción válida (sin categoría y con 0 reproducciones). Si ya existe, solo completa lo que falte. */
  async registrar(d: DatosCatalogo): Promise<void> {
    if (!idValido(d.videoId)) return;
    await this.transaccion(d.videoId, actual => {
      if (!actual) {
        const n = nueva(d);
        return n ? paraGuardar(n) : undefined;
      }
      const e = sanear(actual, d.videoId);
      if (!e) return undefined;
      const completa = completar(e, d);
      const cambio = completa.titulo !== e.titulo || completa.canal !== e.canal || completa.duracionSeg !== e.duracionSeg;
      return cambio ? paraGuardar(completa) : undefined;
    });
  }

  /** Suma una reproducción (da de alta la canción si todavía no estaba). El incremento es atómico. */
  async registrarReproduccion(d: DatosCatalogo): Promise<void> {
    if (!idValido(d.videoId)) return;
    await this.transaccion(d.videoId, actual => {
      const base = actual ? sanear(actual, d.videoId) : nueva(d);
      if (!base) return undefined;
      const e = completar(base, d);
      return paraGuardar({ ...e, reproducciones: e.reproducciones + 1, ultimaReproduccion: Date.now() });
    });
  }

  async cambiarCategoria(videoId: string, categoria: CategoriaCatalogo | null): Promise<void> {
    if (!idValido(videoId)) return;
    await this.transaccion(videoId, actual => {
      const e = actual ? sanear(actual, videoId) : null;
      if (!e || e.categoria === categoria) return undefined;
      return paraGuardar({ ...e, categoria });
    });
  }

  async renombrar(videoId: string, titulo: string): Promise<void> {
    const limpio = (titulo || '').trim().slice(0, 200);
    if (!idValido(videoId) || !limpio) return;
    await this.transaccion(videoId, actual => {
      const e = actual ? sanear(actual, videoId) : null;
      if (!e || e.titulo === limpio) return undefined;
      return paraGuardar({ ...e, titulo: limpio });
    });
  }

  /** Elimina UNA canción (la del detalle). No hay forma de borrar el catálogo entero desde la aplicación. */
  async eliminar(videoId: string): Promise<void> {
    if (!idValido(videoId)) return;
    const c = await this.conectar();
    if (!c) return;
    try {
      await c.m.remove(c.m.ref(c.db, `${RUTA}/${videoId}`));
    } catch (e) {
      console.warn('[Catálogo] No se pudo eliminar:', (e as any)?.message || e);
    }
  }

  // --- Operaciones masivas (solo desde la página de gestión) ---

  /**
   * Da de alta varias canciones de golpe. Las que ya existían no se tocan, salvo que se indique categoría
   * (entonces se les cambia). Se escribe todo en una sola actualización multiruta.
   */
  async anadirVarias(datos: DatosCatalogo[], categoria: CategoriaCatalogo | null): Promise<ResultadoAltaMasiva> {
    const res: ResultadoAltaMasiva = { nuevas: 0, actualizadas: 0, sinCambios: 0 };
    const cambios: Record<string, unknown> = {};
    const existentes = new Map(this.lista().map(e => [e.videoId, e]));
    for (const d of datos) {
      if (!idValido(d.videoId) || cambios[d.videoId] !== undefined) continue;
      const actual = existentes.get(d.videoId);
      if (!actual) {
        const n = nueva(d, categoria);
        if (n) { cambios[d.videoId] = paraGuardar(n); res.nuevas++; }
      } else {
        const completa = completar(actual, d);
        const conCategoria = categoria && actual.categoria !== categoria ? { ...completa, categoria } : completa;
        if (JSON.stringify(paraGuardar(conCategoria)) !== JSON.stringify(paraGuardar(actual))) {
          cambios[d.videoId] = paraGuardar(conCategoria);
          res.actualizadas++;
        } else res.sinCambios++;
      }
    }
    await this.actualizarVarias(RUTA, cambios);
    return res;
  }

  /** Cambia (o quita, con null) la categoría de varias canciones a la vez. */
  async cambiarCategoriaVarias(videoIds: string[], categoria: CategoriaCatalogo | null): Promise<void> {
    const cambios: Record<string, unknown> = {};
    const existen = new Set(this.lista().map(e => e.videoId));
    for (const id of videoIds) if (idValido(id) && existen.has(id)) cambios[`${id}/categoria`] = categoria ?? null;
    await this.actualizarVarias(RUTA, cambios);
  }

  async eliminarVarias(videoIds: string[]): Promise<void> {
    const cambios: Record<string, unknown> = {};
    for (const id of videoIds) if (idValido(id)) cambios[id] = null;
    await this.actualizarVarias(RUTA, cambios);
  }

  /**
   * SUSTITUYE el catálogo entero por el contenido de un JSON con el formato de exportar().
   * Si el JSON trae categorías, también sustituye las categorías. Las claves de categoría que usen las
   * canciones y no existan se crean (con la clave como nombre) para que ninguna quede huérfana.
   * Devuelve cuántas canciones se han importado y cuántas se han descartado por no ser válidas.
   */
  async importar(json: any): Promise<{ canciones: number; descartadas: number }> {
    const brutas: any[] = Array.isArray(json) ? json : Array.isArray(json?.canciones) ? json.canciones : null as any;
    if (!brutas) throw new Error('El JSON no tiene la lista «canciones».');
    const catalogo: Record<string, unknown> = {};
    let descartadas = 0;
    for (const b of brutas) {
      const e = sanear(b);
      if (e) catalogo[e.videoId] = paraGuardar(e); else descartadas++;
    }
    const traidas: CategoriaDef[] = Array.isArray(json?.categorias)
      ? json.categorias.filter((c: any) => claveValida(c?.clave)).map((c: any) => ({ clave: c.clave, etiqueta: String(c.etiqueta || c.clave).slice(0, 60) }))
      : [...this.categorias()];
    const claves = new Set(traidas.map(c => c.clave));
    for (const v of Object.values(catalogo) as any[]) {
      if (v.categoria && !claves.has(v.categoria)) { traidas.push({ clave: v.categoria, etiqueta: v.categoria }); claves.add(v.categoria); }
    }
    const c = await this.conectar();
    if (!c) throw new Error('No hay conexión con Firebase.');
    await c.m.set(c.m.ref(c.db, RUTA), catalogo);
    await c.m.set(c.m.ref(c.db, RUTA_CATEGORIAS), categoriasParaGuardar(traidas));
    return { canciones: Object.keys(catalogo).length, descartadas };
  }

  // --- Categorías ---

  /** Crea una categoría y devuelve su clave (o la de una existente con el mismo nombre). */
  async crearCategoria(etiqueta: string): Promise<CategoriaCatalogo | null> {
    const limpia = (etiqueta || '').trim().slice(0, 60);
    if (!limpia) return null;
    const actuales = [...this.categorias()];
    const igual = actuales.find(c => c.etiqueta.toLowerCase() === limpia.toLowerCase());
    if (igual) return igual.clave;
    const clave = claveDesdeEtiqueta(limpia, actuales.map(c => c.clave));
    await this.guardarCategorias([...actuales, { clave, etiqueta: limpia }]);
    return clave;
  }

  async renombrarCategoria(clave: CategoriaCatalogo, etiqueta: string): Promise<void> {
    const limpia = (etiqueta || '').trim().slice(0, 60);
    if (!limpia) return;
    await this.guardarCategorias(this.categorias().map(c => c.clave === clave ? { ...c, etiqueta: limpia } : c));
  }

  /** Sube o baja una categoría en el orden de los desplegables. */
  async moverCategoria(clave: CategoriaCatalogo, delta: -1 | 1): Promise<void> {
    const lista = [...this.categorias()];
    const i = lista.findIndex(c => c.clave === clave);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= lista.length) return;
    [lista[i], lista[j]] = [lista[j], lista[i]];
    await this.guardarCategorias(lista);
  }

  /** Elimina la categoría; sus canciones pasan a «Sin clasificar» (no se borra ninguna canción). */
  async eliminarCategoria(clave: CategoriaCatalogo): Promise<void> {
    const ids = this.lista().filter(e => e.categoria === clave).map(e => e.videoId);
    await this.cambiarCategoriaVarias(ids, null);
    await this.guardarCategorias(this.categorias().filter(c => c.clave !== clave));
  }

  private async guardarCategorias(lista: ReadonlyArray<CategoriaDef>): Promise<void> {
    const c = await this.conectar();
    if (!c) throw new Error('No hay conexión con Firebase.');
    await c.m.set(c.m.ref(c.db, RUTA_CATEGORIAS), categoriasParaGuardar(lista));
    this.categorias.set(lista.length ? [...lista] : CATEGORIAS_CATALOGO);
  }

  /** Actualización multiruta (todo o nada). Lanza error si Firebase la rechaza. */
  private async actualizarVarias(ruta: string, cambios: Record<string, unknown>): Promise<void> {
    if (!Object.keys(cambios).length) return;
    const c = await this.conectar();
    if (!c) throw new Error('No hay conexión con Firebase.');
    await c.m.update(c.m.ref(c.db, ruta), cambios);
  }

  // --- Exportar ---

  /** Descarga el catálogo completo como JSON (para guardarlo o reconstruirlo en el futuro). */
  async exportar(): Promise<void> {
    let canciones: EntradaCatalogo[] = this.lista();
    const c = await this.conectar();
    if (c) {
      try {
        const snap = await c.m.get(c.m.ref(c.db, RUTA));
        const valor = snap.val() || {};
        canciones = Object.keys(valor).map(id => sanear(valor[id], id)).filter((e): e is EntradaCatalogo => !!e);
      } catch (e) { /* se exporta lo que ya había cargado */ }
    }
    canciones = [...canciones].sort((a, b) => a.titulo.localeCompare(b.titulo, 'es', { sensitivity: 'base' }));
    const fichero = { version: 1, exportadoEn: new Date().toISOString(), categorias: this.categorias(), canciones };
    const blob = new Blob([JSON.stringify(fichero, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = `karaoke-catalogo-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // --- Interno ---

  /** Transacción sobre una canción. Si la función devuelve undefined no se escribe nada. */
  private async transaccion(videoId: string, cambiar: (actual: any) => Record<string, unknown> | undefined): Promise<void> {
    const c = await this.conectar();
    if (!c) return;
    try {
      await c.m.runTransaction(c.m.ref(c.db, `${RUTA}/${videoId}`), (actual: any) => cambiar(actual));
    } catch (e) {
      console.warn('[Catálogo] No se pudo guardar:', (e as any)?.message || e);
    }
  }

  /** Reutiliza la misma configuración de Firebase que SalaService (initializeApp devuelve la app ya creada). */
  private conectar(): Promise<{ db: any; m: any } | null> {
    if (!this.conexion) {
      this.conexion = this.abrir().then(r => {
        if (!r) this.conexion = null; // se reintentará la próxima vez
        return r;
      });
    }
    return this.conexion;
  }

  private async abrir(): Promise<{ db: any; m: any } | null> {
    try {
      if (typeof window === 'undefined') return null;
      const config = (window as any).__env?.FIREBASE_CONFIG;
      if (!config) return null;
      const appMod: any = await import('firebase/app');
      const m: any = await import('firebase/database');
      const app = appMod.initializeApp(config);
      return { db: m.getDatabase(app), m };
    } catch (e) {
      console.warn('[Catálogo] Firebase no disponible:', (e as any)?.message || e);
      return null;
    }
  }
}
