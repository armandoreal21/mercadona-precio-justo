import { Injectable } from '@angular/core';
import { miniaturaYoutube } from './karaoke.logic';

export interface ResultadoYoutube {
  videoId: string;
  titulo: string;
  canal: string;
  descripcion: string;
  duracionSeg: number;
  publicadoEn: string;      // ISO
  vistas: number | null;
  miniatura: string;
  /** true si no se pudo leer el título (la pantalla lo completa al reproducir). */
  sinTitulo?: boolean;
  /** true si YouTube no permite reproducirlo fuera de su web: se puede añadir igualmente y se verá en YouTube. */
  bloqueado?: boolean;
}

export type CodigoErrorYoutube = 'sin_clave' | 'clave_invalida' | 'cuota' | 'red' | 'desconocido';

export class ErrorYoutube extends Error {
  constructor(public codigo: CodigoErrorYoutube, mensaje: string) {
    super(mensaje);
  }
}

const URL_API = 'https://www.googleapis.com/youtube/v3';
const CLAVE_CACHE = 'mpj_yt_cache_v1';
const TTL_CACHE_MS = 12 * 60 * 60 * 1000;
const MAX_ENTRADAS_CACHE = 40;
const MAX_RESULTADOS = 15;
/** Se descartan vídeos de más de 1 hora (recopilatorios, directos eternos). */
const MAX_DURACION_SEG = 3600;

/**
 * Búsqueda de vídeos con YouTube Data API v3 (solo lectura, sin cuenta de usuario). Es OPCIONAL: sin clave,
 * los enlaces de YouTube se añaden igualmente (ver KaraokeMetadatosService) y la búsqueda se hace en YouTube.
 * La clave de API se lee de window.__env.YOUTUBE_API_KEY (index.html) y debe estar restringida por dominio
 * y a la API de YouTube en Google Cloud. Cada búsqueda consume 100 unidades de la cuota diaria (10.000 por defecto),
 * y cada consulta de detalles 1 unidad; por eso los resultados se guardan en caché local varias horas.
 */
@Injectable({ providedIn: 'root' })
export class KaraokeYoutubeService {
  private clave(): string {
    try {
      return String((window as any).__env?.YOUTUBE_API_KEY || '').trim();
    } catch (e) {
      return '';
    }
  }

  /** true si hay una clave configurada. */
  disponible(): boolean {
    return !!this.clave();
  }

  /** Busca vídeos reproducibles incrustados. Con soloKaraoke se añade "karaoke" a la consulta. */
  async buscar(texto: string, soloKaraoke = true): Promise<ResultadoYoutube[]> {
    const consulta = (texto || '').trim().replace(/\s+/g, ' ');
    if (!consulta) return [];
    const q = soloKaraoke && !/karaoke/i.test(consulta) ? `${consulta} karaoke` : consulta;
    const claveCache = q.toLowerCase();
    const enCache = this.leerCache(claveCache);
    if (enCache) return enCache;

    const busqueda = await this.pedir('search', {
      part: 'snippet',
      type: 'video',
      q,
      maxResults: String(MAX_RESULTADOS),
      videoEmbeddable: 'true',
      videoSyndicated: 'true',
      safeSearch: 'moderate',
      regionCode: 'ES',
      relevanceLanguage: 'es'
    });
    const ids: string[] = (busqueda.items || []).map((i: any) => i?.id?.videoId).filter(Boolean);
    const resultados = await this.detalles(ids);
    this.guardarCache(claveCache, resultados);
    return resultados;
  }

  private async detalles(ids: string[]): Promise<ResultadoYoutube[]> {
    if (!ids.length) return [];
    const datos = await this.pedir('videos', { part: 'snippet,contentDetails,statistics,status', id: ids.join(',') });
    const porId = new Map<string, ResultadoYoutube>();
    for (const v of datos.items || []) {
      const duracion = this.duracionIso(v?.contentDetails?.duration || '');
      const reproducible = v?.status?.embeddable !== false && v?.status?.privacyStatus !== 'private'
        && v?.snippet?.liveBroadcastContent !== 'live' && v?.snippet?.liveBroadcastContent !== 'upcoming'
        && duracion > 0 && duracion <= MAX_DURACION_SEG;
      if (!reproducible) continue;
      porId.set(v.id, {
        videoId: v.id,
        titulo: String(v.snippet?.title || 'Sin título'),
        canal: String(v.snippet?.channelTitle || ''),
        descripcion: String(v.snippet?.description || '').slice(0, 2000),
        duracionSeg: duracion,
        publicadoEn: String(v.snippet?.publishedAt || ''),
        vistas: v.statistics?.viewCount != null ? Number(v.statistics.viewCount) : null,
        miniatura: v.snippet?.thumbnails?.medium?.url || miniaturaYoutube(v.id)
      });
    }
    // Mantiene el orden de relevancia de la búsqueda
    return ids.map(id => porId.get(id)).filter((r): r is ResultadoYoutube => !!r);
  }

  private async pedir(recurso: 'search' | 'videos', params: Record<string, string>): Promise<any> {
    const clave = this.clave();
    if (!clave) throw new ErrorYoutube('sin_clave', 'La búsqueda de YouTube no está configurada (falta YOUTUBE_API_KEY en index.html).');
    const url = new URL(`${URL_API}/${recurso}`);
    Object.entries({ ...params, key: clave }).forEach(([k, v]) => url.searchParams.set(k, v));
    let res: Response;
    try {
      res = await fetch(url.toString());
    } catch (e) {
      throw new ErrorYoutube('red', 'No se pudo conectar con YouTube. Revisa la conexión a internet.');
    }
    if (res.ok) return res.json();
    let motivo = '';
    try {
      const cuerpo = await res.json();
      motivo = String(cuerpo?.error?.errors?.[0]?.reason || cuerpo?.error?.status || '');
    } catch (e) { /* sin cuerpo */ }
    if (motivo === 'quotaExceeded' || motivo === 'dailyLimitExceeded' || motivo === 'rateLimitExceeded') {
      throw new ErrorYoutube('cuota', 'Se ha agotado la cuota diaria de búsquedas de YouTube. Mañana se renueva; mientras tanto puedes pegar el enlace del vídeo.');
    }
    if (res.status === 400 || res.status === 403) {
      throw new ErrorYoutube('clave_invalida', 'YouTube ha rechazado la clave de API (clave incorrecta, dominio no permitido o API no activada).');
    }
    throw new ErrorYoutube('desconocido', `YouTube devolvió un error (${res.status}).`);
  }

  /** Convierte una duración ISO 8601 (PT3M45S) en segundos. */
  private duracionIso(iso: string): number {
    const m = iso.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
    if (!m) return 0;
    return (Number(m[1] || 0) * 86400) + (Number(m[2] || 0) * 3600) + (Number(m[3] || 0) * 60) + Number(m[4] || 0);
  }

  // --- Caché local de búsquedas (ahorra cuota) ---

  private leerTodoCache(): Record<string, { t: number; r: ResultadoYoutube[] }> {
    try {
      return JSON.parse(localStorage.getItem(CLAVE_CACHE) || '{}') || {};
    } catch (e) {
      return {};
    }
  }

  private leerCache(clave: string): ResultadoYoutube[] | null {
    const e = this.leerTodoCache()[clave];
    return e && Date.now() - e.t < TTL_CACHE_MS ? e.r : null;
  }

  private guardarCache(clave: string, resultados: ResultadoYoutube[]): void {
    try {
      const todo = this.leerTodoCache();
      todo[clave] = { t: Date.now(), r: resultados };
      const claves = Object.keys(todo).sort((a, b) => todo[b].t - todo[a].t);
      claves.slice(MAX_ENTRADAS_CACHE).forEach(k => delete todo[k]);
      localStorage.setItem(CLAVE_CACHE, JSON.stringify(todo));
    } catch (e) { /* localStorage lleno o inaccesible: se ignora */ }
  }
}
