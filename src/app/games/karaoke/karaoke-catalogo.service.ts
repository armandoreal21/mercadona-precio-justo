import { Injectable, signal } from '@angular/core';

/**
 * Catálogo común de canciones del karaoke. Vive en Firebase Realtime Database, en su propio nodo
 * (/karaokeCatalogo/{videoId}), separado de /salas: es el mismo para todas las salas y dispositivos, y no
 * le afecta que se refresque la página, se cierre una sala o se borren todas las salas.
 *
 * Reglas del catálogo:
 * - Solo se puede eliminar una canción concreta (desde su detalle). No existe ninguna operación que borre
 *   el catálogo entero ni que escriba sobre el nodo raíz: todo se hace sobre /karaokeCatalogo/{videoId}.
 * - Se puede descargar completo con exportar() por si hay que reconstruirlo.
 */

/** Claves estables de las categorías (la etiqueta puede cambiar sin romper nada). Sin categoría = null. */
export type CategoriaCatalogo =
  | 'reguetonViejo' | 'bso' | 'clasicosIngles' | 'baladas' | 'rumbaVerbena'
  | 'topActual' | 'top2000' | 'popRock8090' | 'otros';

export const CATEGORIAS_CATALOGO: ReadonlyArray<{ clave: CategoriaCatalogo; etiqueta: string }> = [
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
const TITULO_PROVISIONAL = 'Vídeo de YouTube';
const CLAVES = new Set<string>(CATEGORIAS_CATALOGO.map(c => c.clave));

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
    categoria: CLAVES.has(bruto.categoria) ? bruto.categoria : null,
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

function nueva(d: DatosCatalogo): EntradaCatalogo | null {
  return sanear({
    videoId: d.videoId, titulo: d.titulo, canal: d.canal, duracionSeg: d.duracionSeg,
    reproducciones: 0, creadoEn: Date.now()
  });
}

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

  private conexion: Promise<{ db: any; m: any } | null> | null = null;
  private oyentes = 0;
  private cancelarEscucha: (() => void) | null = null;

  etiquetaCategoria(categoria: CategoriaCatalogo | null): string {
    return CATEGORIAS_CATALOGO.find(c => c.clave === categoria)?.etiqueta ?? ETIQUETA_SIN_CLASIFICAR;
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
    const fichero = { version: 1, exportadoEn: new Date().toISOString(), canciones };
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
