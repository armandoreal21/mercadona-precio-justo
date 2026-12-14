import { Injectable, signal } from '@angular/core';
import semillaJson from './karaoke-catalogo.json';

/**
 * Catálogo común de canciones del karaoke (no depende de la sala ni de ninguna base de datos).
 *
 * - Partida: karaoke-catalogo.json, que se compila con la aplicación. Para que una lista nueva sea la base de la
 *   siguiente versión, basta con reemplazar ese archivo por el que se descarga con «Exportar».
 * - Cambios en uso (altas, contador, categorías, borrados): se guardan en el navegador de cada dispositivo
 *   (localStorage) y se superponen a la partida. Por eso el catálogo es propio de cada dispositivo.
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

interface FicheroCatalogo { version: number; canciones: unknown[]; }
interface AlmacenLocal { entradas: Record<string, EntradaCatalogo>; eliminados: string[]; }

const CLAVE_ALMACEN = 'mpj_karaoke_catalogo_v1';
const TITULO_PROVISIONAL = 'Vídeo de YouTube';
const CLAVES = new Set<string>(CATEGORIAS_CATALOGO.map(c => c.clave));

/** Valida una entrada venida de un JSON o del almacenamiento; devuelve null si no es utilizable. */
function sanear(bruto: any): EntradaCatalogo | null {
  if (!bruto || typeof bruto !== 'object') return null;
  const videoId = String(bruto.videoId || '');
  if (!/^[\w-]{11}$/.test(videoId)) return null;
  const num = (v: any): number => (typeof v === 'number' && isFinite(v) && v >= 0 ? Math.round(v) : 0);
  return {
    videoId,
    titulo: String(bruto.titulo || TITULO_PROVISIONAL).slice(0, 200),
    canal: String(bruto.canal || '').slice(0, 100),
    duracionSeg: num(bruto.duracionSeg),
    categoria: CLAVES.has(bruto.categoria) ? bruto.categoria : null,
    reproducciones: num(bruto.reproducciones),
    creadoEn: num(bruto.creadoEn) || Date.now(),
    ultimaReproduccion: num(bruto.ultimaReproduccion) || null
  };
}

@Injectable({ providedIn: 'root' })
export class KaraokeCatalogoService {
  /** Catálogo completo (partida + cambios locales). */
  readonly lista = signal<EntradaCatalogo[]>([]);

  private readonly semilla = new Map<string, EntradaCatalogo>();
  private almacen: AlmacenLocal;

  constructor() {
    const fichero = semillaJson as unknown as FicheroCatalogo;
    for (const bruto of fichero?.canciones || []) {
      const e = sanear(bruto);
      if (e) this.semilla.set(e.videoId, e);
    }
    this.almacen = this.leerAlmacen();
    this.recalcular();
  }

  etiquetaCategoria(categoria: CategoriaCatalogo | null): string {
    return CATEGORIAS_CATALOGO.find(c => c.clave === categoria)?.etiqueta ?? ETIQUETA_SIN_CLASIFICAR;
  }

  obtener(videoId: string): EntradaCatalogo | null {
    return this.lista().find(e => e.videoId === videoId) ?? null;
  }

  /** Da de alta una canción válida (sin categoría y con 0 reproducciones). Si ya existe, solo completa lo que falte. */
  registrar(d: DatosCatalogo): void {
    const actual = this.obtener(d.videoId);
    if (!actual) {
      const nueva = sanear({
        videoId: d.videoId, titulo: d.titulo, canal: d.canal, duracionSeg: d.duracionSeg,
        categoria: null, reproducciones: 0, creadoEn: Date.now(), ultimaReproduccion: null
      });
      if (nueva) this.guardar(nueva);
      return;
    }
    const cambios: Partial<EntradaCatalogo> = {};
    if (actual.titulo === TITULO_PROVISIONAL && !d.sinTitulo && d.titulo) cambios.titulo = d.titulo.slice(0, 200);
    if (!actual.canal && d.canal) cambios.canal = d.canal.slice(0, 100);
    if (!actual.duracionSeg && d.duracionSeg > 0) cambios.duracionSeg = Math.round(d.duracionSeg);
    if (Object.keys(cambios).length) this.guardar({ ...actual, ...cambios });
  }

  /** Suma una reproducción (da de alta la canción si todavía no estaba). */
  registrarReproduccion(d: DatosCatalogo): void {
    this.registrar(d);
    const actual = this.obtener(d.videoId);
    if (!actual) return;
    this.guardar({ ...actual, reproducciones: actual.reproducciones + 1, ultimaReproduccion: Date.now() });
  }

  cambiarCategoria(videoId: string, categoria: CategoriaCatalogo | null): void {
    const actual = this.obtener(videoId);
    if (actual && actual.categoria !== categoria) this.guardar({ ...actual, categoria });
  }

  renombrar(videoId: string, titulo: string): void {
    const limpio = (titulo || '').trim().slice(0, 200);
    const actual = this.obtener(videoId);
    if (actual && limpio && actual.titulo !== limpio) this.guardar({ ...actual, titulo: limpio });
  }

  eliminar(videoId: string): void {
    delete this.almacen.entradas[videoId];
    if (this.semilla.has(videoId) && !this.almacen.eliminados.includes(videoId)) this.almacen.eliminados.push(videoId);
    this.persistir();
    this.recalcular();
  }

  /** Descarga el catálogo completo como JSON (mismo formato que karaoke-catalogo.json). */
  exportar(): void {
    const canciones = [...this.lista()].sort((a, b) => a.titulo.localeCompare(b.titulo, 'es', { sensitivity: 'base' }));
    const fichero = { version: 1, canciones };
    const blob = new Blob([JSON.stringify(fichero, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = 'karaoke-catalogo.json';
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // --- Interno ---

  private guardar(entrada: EntradaCatalogo): void {
    this.almacen.entradas[entrada.videoId] = entrada;
    this.almacen.eliminados = this.almacen.eliminados.filter(id => id !== entrada.videoId);
    this.persistir();
    this.recalcular();
  }

  /** Partida + cambios locales: lo local manda, salvo el contador, que conserva el mayor. */
  private recalcular(): void {
    const eliminados = new Set(this.almacen.eliminados);
    const mapa = new Map<string, EntradaCatalogo>();
    this.semilla.forEach((e, id) => { if (!eliminados.has(id)) mapa.set(id, e); });
    for (const local of Object.values(this.almacen.entradas)) {
      const base = this.semilla.get(local.videoId);
      mapa.set(local.videoId, base ? {
        ...local,
        reproducciones: Math.max(base.reproducciones, local.reproducciones),
        ultimaReproduccion: Math.max(base.ultimaReproduccion ?? 0, local.ultimaReproduccion ?? 0) || null
      } : local);
    }
    this.lista.set(Array.from(mapa.values()));
  }

  private leerAlmacen(): AlmacenLocal {
    const vacio: AlmacenLocal = { entradas: {}, eliminados: [] };
    try {
      const bruto = JSON.parse(localStorage.getItem(CLAVE_ALMACEN) || 'null');
      if (!bruto) return vacio;
      for (const valor of Object.values(bruto.entradas || {})) {
        const e = sanear(valor);
        if (e) vacio.entradas[e.videoId] = e;
      }
      vacio.eliminados = Array.isArray(bruto.eliminados) ? bruto.eliminados.filter((x: unknown) => typeof x === 'string') : [];
    } catch (e) { /* sin localStorage o datos dañados: se parte de la lista compilada */ }
    return vacio;
  }

  private persistir(): void {
    try { localStorage.setItem(CLAVE_ALMACEN, JSON.stringify(this.almacen)); } catch (e) { /* sin localStorage */ }
  }
}
