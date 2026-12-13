/** Carga de la API de iframe de YouTube (no necesita clave) y motivos de error del reproductor. */

let promesaApiYoutube: Promise<any> | null = null;

/** Carga una sola vez la API de iframe de YouTube. Solo en el navegador. */
export function cargarApiYoutube(): Promise<any> {
  const w = window as any;
  if (w.YT && w.YT.Player) return Promise.resolve(w.YT);
  if (!promesaApiYoutube) {
    promesaApiYoutube = new Promise((resolve, reject) => {
      const anterior = w.onYouTubeIframeAPIReady;
      w.onYouTubeIframeAPIReady = () => {
        if (typeof anterior === 'function') anterior();
        resolve(w.YT);
      };
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.onerror = () => {
        promesaApiYoutube = null;
        reject(new Error('No se pudo cargar la API de YouTube'));
      };
      document.head.appendChild(tag);
    });
  }
  return promesaApiYoutube;
}

/** Códigos de error de onError del reproductor de YouTube. */
export const MOTIVOS_ERROR: Record<number, string> = {
  2: 'Enlace de vídeo no válido',
  5: 'Error del reproductor',
  100: 'El vídeo ya no está disponible',
  101: 'El propietario no permite reproducirlo fuera de YouTube',
  150: 'El propietario no permite reproducirlo fuera de YouTube',
  153: 'YouTube rechazó el reproductor (falta el origen de la página)'
};
