import { Injectable } from '@angular/core';
import { ResultadoYoutube } from './karaoke-youtube.service';
import { miniaturaYoutube } from './karaoke.logic';
import { cargarApiYoutube } from './youtube-api';

export type CodigoErrorVideo = 'bloqueado' | 'no_existe';

export class ErrorVideo extends Error {
  constructor(public codigo: CodigoErrorVideo, mensaje: string) {
    super(mensaje);
  }
}

const TIEMPO_MAX_MS = 12000;
// Tras leer el título se espera un poco: el error de «no se puede incrustar» llega después del título.
const ESPERA_ERROR_MS = 2500;

const MENSAJES: Record<CodigoErrorVideo, string> = {
  bloqueado: 'El propietario de ese vídeo no permite reproducirlo fuera de YouTube. Prueba con otra versión.',
  no_existe: 'Ese vídeo no existe o es privado.'
};

/**
 * Lee el título, el canal y la duración de un vídeo de YouTube SIN clave de API:
 * 1) con un reproductor oculto (da título, canal y duración, y avisa si el vídeo no se puede incrustar);
 * 2) si eso falla, con oEmbed (título y canal);
 * 3) si tampoco, devuelve el vídeo sin título y la pantalla lo completa al reproducirlo.
 */
@Injectable({ providedIn: 'root' })
export class KaraokeMetadatosService {
  async obtener(videoId: string): Promise<ResultadoYoutube> {
    try {
      return await this.viaReproductor(videoId);
    } catch (e) {
      if (e instanceof ErrorVideo) {
        if (e.codigo === 'no_existe') throw e;
        // Bloqueado para incrustar: se deja añadir igualmente (la pantalla ofrecerá verlo en YouTube).
        // Se intenta leer el título por oEmbed para mostrar la ficha completa.
        let base: ResultadoYoutube | null = null;
        try { base = await this.viaOembed(videoId); } catch (e2) { base = null; }
        return { ...(base ?? this.sinDatos(videoId)), bloqueado: true };
      }
    }
    const oembed = await this.viaOembed(videoId);
    return oembed ?? this.sinDatos(videoId);
  }

  /**
   * Versión rápida para altas masivas: solo oEmbed (una petición ligera, sin reproductor oculto).
   * No da duración (se completa la primera vez que suena). Si oEmbed no responde, usa obtener().
   * Lanza ErrorVideo('no_existe') si el vídeo no existe; marca bloqueado si no se puede incrustar.
   */
  async obtenerRapido(videoId: string): Promise<ResultadoYoutube> {
    try {
      const r = await this.viaOembed(videoId);
      if (r) return r;
    } catch (e) {
      if (e instanceof ErrorVideo) {
        if (e.codigo === 'no_existe') throw e;
        return { ...this.sinDatos(videoId), bloqueado: true };
      }
    }
    return this.obtener(videoId);
  }

  private resultado(videoId: string, titulo: string, canal: string, duracionSeg: number, sinTitulo = false): ResultadoYoutube {
    return {
      videoId, titulo, canal, descripcion: '', duracionSeg, publicadoEn: '', vistas: null,
      miniatura: miniaturaYoutube(videoId), ...(sinTitulo ? { sinTitulo: true } : {})
    };
  }

  private sinDatos(videoId: string): ResultadoYoutube {
    return this.resultado(videoId, 'Vídeo de YouTube', '', 0, true);
  }

  private async viaOembed(videoId: string): Promise<ResultadoYoutube | null> {
    try {
      const control = new AbortController();
      const t = setTimeout(() => control.abort(), 5000);
      const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + videoId)}`;
      const res = await fetch(url, { signal: control.signal });
      clearTimeout(t);
      if (res.status === 401 || res.status === 403) throw new ErrorVideo('bloqueado', MENSAJES.bloqueado);
      if (res.status === 404) throw new ErrorVideo('no_existe', MENSAJES.no_existe);
      if (!res.ok) return null;
      const datos = await res.json();
      return this.resultado(videoId, String(datos?.title || 'Vídeo de YouTube'), String(datos?.author_name || ''), 0, !datos?.title);
    } catch (e) {
      if (e instanceof ErrorVideo) throw e;
      return null; // sin red o CORS no permitido
    }
  }

  /** Carga el vídeo (sin reproducir) en un reproductor oculto y lee sus datos. */
  private async viaReproductor(videoId: string): Promise<ResultadoYoutube> {
    const YT = await cargarApiYoutube();
    return new Promise<ResultadoYoutube>((resolve, reject) => {
      const contenedor = document.createElement('div');
      // Fuera de la vista pero sin display:none (YouTube no carga en elementos ocultos) y de al menos 200x200
      contenedor.style.cssText = 'position:fixed;left:-9999px;top:0;width:320px;height:200px;opacity:0;pointer-events:none;';
      const hueco = document.createElement('div');
      contenedor.appendChild(hueco);
      document.body.appendChild(contenedor);

      let terminado = false;
      let player: any = null;
      let sondeo: any = null;
      let limite: any = null;
      let tituloVisto: { titulo: string; canal: string; desde: number } | null = null;

      const cerrar = (accion: () => void) => {
        if (terminado) return;
        terminado = true;
        clearInterval(sondeo);
        clearTimeout(limite);
        try { player?.destroy?.(); } catch (e) { /* ya destruido */ }
        contenedor.remove();
        accion();
      };

      limite = setTimeout(() => cerrar(() => reject(new Error('tiempo'))), TIEMPO_MAX_MS);

      const leer = () => {
        if (terminado || !player) return;
        const info = player.getVideoData?.() || {};
        const titulo = String(info.title || '').trim();
        if (!titulo) return;
        if (!tituloVisto) tituloVisto = { titulo, canal: String(info.author || ''), desde: Date.now() };
        const duracion = Math.round(Number(player.getDuration?.() || 0));
        if (Date.now() - tituloVisto.desde >= ESPERA_ERROR_MS) {
          cerrar(() => resolve(this.resultado(videoId, tituloVisto!.titulo, tituloVisto!.canal, duracion)));
        }
      };

      try {
        player = new YT.Player(hueco, {
          width: '320',
          height: '200',
          host: 'https://www.youtube-nocookie.com',
          playerVars: { autoplay: 0, controls: 0, disablekb: 1, fs: 0, playsinline: 1, rel: 0, origin: window.location.origin },
          events: {
            onReady: () => {
              try { player.cueVideoById({ videoId }); } catch (e) { /* se reintenta con el sondeo */ }
              sondeo = setInterval(leer, 250);
            },
            onError: (e: any) => {
              const c = Number(e?.data);
              if (c === 101 || c === 150) cerrar(() => reject(new ErrorVideo('bloqueado', MENSAJES.bloqueado)));
              else cerrar(() => reject(new Error('error del reproductor')));
            }
          }
        });
      } catch (e) {
        cerrar(() => reject(new Error('no se pudo crear el reproductor')));
      }
    });
  }
}
