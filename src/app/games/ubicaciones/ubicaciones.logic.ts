/**
 * Lógica pura del minijuego de ubicaciones (distancia andando entre dos puntos).
 * No depende de Angular ni del estado de la sala. Sin registro ni claves:
 * usa los servidores públicos de OpenStreetMap (perfil a pie) y, si fallan,
 * una aproximación en línea recta.
 */

export interface Coordenada {
  lat: number;
  lng: number;
}

export interface UbicacionJugador {
  jugador: string;
  equipoId: string | null;
  coordenada: Coordenada;
  descripcion: string;
}

export interface ResultadoDistancia {
  metros: number;
  fuente: 'osrm-a-pie' | 'linea-recta';
}

/** Servidor público de OSRM de FOSSGIS con perfil a pie (prefijo routed-foot). */
const OSRM_A_PIE = 'https://routing.openstreetmap.de/routed-foot/route/v1/foot';

/** Factor de aproximación cuando no hay ruta a pie: la distancia real andando suele ser algo mayor que la recta. */
const FACTOR_LINEA_RECTA = 1.3;

/**
 * Lee una coordenada pegada por el jugador.
 * Acepta "40.4168, -3.7038", "40.4168 -3.7038" o una URL de Google Maps con "@lat,lng".
 * Devuelve null si no es válida.
 */
export function parsearCoordenada(texto: string): Coordenada | null {
  const t = (texto || '').trim();
  let m = t.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
  if (!m) {
    m = t.match(/(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)/);
  }
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

/** Distancia en línea recta (fórmula de Haversine), en metros. */
export function distanciaEnLineaRectaM(a: Coordenada, b: Coordenada): number {
  const R = 6371000;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.pow(Math.sin(dLat / 2), 2) +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.pow(Math.sin(dLng / 2), 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Distancia andando entre dos puntos.
 * Primero pide la ruta a pie a OSRM; si no responde a tiempo o no hay ruta,
 * usa la aproximación en línea recta.
 */
export async function distanciaAPieM(a: Coordenada, b: Coordenada, timeoutMs = 8000): Promise<ResultadoDistancia> {
  const url = `${OSRM_A_PIE}/${a.lng},${a.lat};${b.lng},${b.lat}?overview=false`;
  const controlador = new AbortController();
  const temporizador = setTimeout(() => controlador.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controlador.signal });
    if (res.ok) {
      const datos: any = await res.json();
      const metros = datos?.routes?.[0]?.distance;
      if (datos?.code === 'Ok' && typeof metros === 'number') {
        return { metros: Math.round(metros), fuente: 'osrm-a-pie' };
      }
    }
  } catch (e) {
    // Sin conexión, timeout o respuesta no válida: se usa la aproximación.
  } finally {
    clearTimeout(temporizador);
  }
  return {
    metros: Math.round(distanciaEnLineaRectaM(a, b) * FACTOR_LINEA_RECTA),
    fuente: 'linea-recta'
  };
}

/** Elige hasta `rondas` parejas de jugadores distintos, sin repetir jugador dentro de la misma tanda. */
export function elegirParejasAleatorias(ubicaciones: UbicacionJugador[], rondas: number): [UbicacionJugador, UbicacionJugador][] {
  const pool = [...ubicaciones];
  const parejas: [UbicacionJugador, UbicacionJugador][] = [];
  for (let r = 0; r < rondas && pool.length >= 2; r++) {
    const i = Math.floor(Math.random() * pool.length);
    const [a] = pool.splice(i, 1);
    const j = Math.floor(Math.random() * pool.length);
    const [b] = pool.splice(j, 1);
    parejas.push([a, b]);
  }
  return parejas;
}

/**
 * Ganadores de una ronda: las estimaciones más cercanas a la distancia real.
 * Si hay empate, ganan todos los empatados.
 */
export function ganadoresEstimacion(estimaciones: { jugador: string; metros: number }[], real: number): string[] {
  if (estimaciones.length === 0) return [];
  const mejor = Math.min(...estimaciones.map(e => Math.abs(e.metros - real)));
  return estimaciones
    .filter(e => Math.abs(e.metros - real) === mejor)
    .map(e => e.jugador);
}
