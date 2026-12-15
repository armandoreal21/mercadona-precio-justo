/**
 * Lógica pura del Karaoke (cola compartida de vídeos de YouTube).
 * No depende de Angular. Cada función modifica el estado recibido y devuelve true si ha cambiado algo
 * (así SalaService solo escribe cuando hace falta).
 *
 * Modelo: una sola lista 'cola' y un puntero 'indice'. Las canciones anteriores al puntero son las ya cantadas
 * y siguen en la lista para poder volver atrás. Todas las órdenes se identifican por 'uid', no por posición,
 * porque varios dispositivos pueden reordenar a la vez.
 *
 * Firebase no admite 'undefined' y elimina las listas vacías: no se guardan campos undefined y
 * normalizarEstadoKaraoke() restaura lo que falte.
 */
import { CancionKaraoke, EstadoKaraoke } from '../../core/models/sala.model';

/** Segundos de cuenta atrás entre una canción y la siguiente. */
export const PAUSA_ENTRE_CANCIONES_SEG = 6;
export const VOLUMEN_INICIAL = 80;
const MAX_HISTORIAL = 500;

export type DatosCancion = Pick<CancionKaraoke, 'videoId' | 'titulo' | 'canal' | 'duracionSeg' | 'anadidaPor'> & { sinTitulo?: boolean };

/** Duración que se supone para calcular tiempos cuando todavía no se conoce la de una canción. */
export const DURACION_ESTIMADA_SEG = 210;

export function estadoKaraokeInicial(): EstadoKaraoke {
  return { cola: [], indice: -1, fase: 'parado', inicioId: 0, comando: null, volumen: VOLUMEN_INICIAL, historial: [] };
}

/** Restaura los campos que Firebase elimina (listas vacías, null) y devuelve el mismo objeto. */
export function normalizarEstadoKaraoke(est: EstadoKaraoke): EstadoKaraoke {
  est.cola = est.cola || [];
  est.historial = est.historial || [];
  est.indice = typeof est.indice === 'number' ? est.indice : -1;
  est.fase = est.fase || 'parado';
  est.inicioId = est.inicioId || 0;
  est.comando = est.comando ?? null;
  est.volumen = typeof est.volumen === 'number' ? est.volumen : VOLUMEN_INICIAL;
  return est;
}

export function nuevoUid(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

export function cancionActual(est: EstadoKaraoke): CancionKaraoke | null {
  return est.indice >= 0 && est.indice < est.cola.length ? est.cola[est.indice] : null;
}

// ---------------------------------------------------------------------------
// Transiciones internas
// ---------------------------------------------------------------------------

/** Arranca la canción indicada desde el principio. */
function empezar(est: EstadoKaraoke, indice: number): void {
  est.indice = indice;
  est.fase = 'reproduciendo';
  est.inicioId += 1;
  const c = est.cola[indice];
  if (c) {
    delete c.error;
    est.historial.push({ inicioId: est.inicioId, videoId: c.videoId, titulo: c.titulo, anadidaPor: c.anadidaPor, ts: Date.now(), completa: false });
    if (est.historial.length > MAX_HISTORIAL) est.historial.splice(0, est.historial.length - MAX_HISTORIAL);
  }
}

/** Deja la canción indicada como la próxima, con cuenta atrás antes de empezar. */
function prepararIntermedio(est: EstadoKaraoke, indice: number): void {
  est.indice = indice;
  est.fase = 'intermedio';
}

/** Pasa a la canción siguiente con cuenta atrás, o termina si no quedan más. */
function avanzarConPausa(est: EstadoKaraoke): void {
  if (est.indice + 1 < est.cola.length) prepararIntermedio(est, est.indice + 1);
  else est.fase = 'parado';
}

// ---------------------------------------------------------------------------
// Cola
// ---------------------------------------------------------------------------

/**
 * Añade una canción al final o justo después de la actual.
 * Si no estaba sonando nada y no había canciones pendientes, la nueva pasa a ser la próxima (con cuenta atrás).
 */
export function anadirCancion(est: EstadoKaraoke, datos: DatosCancion, posicion: 'final' | 'siguiente'): boolean {
  if (!datos.videoId) return false;
  const cancion: CancionKaraoke = {
    uid: nuevoUid(),
    videoId: datos.videoId,
    titulo: (datos.titulo || 'Sin título').slice(0, 200),
    canal: (datos.canal || '').slice(0, 100),
    duracionSeg: Math.max(0, Math.round(datos.duracionSeg || 0)),
    anadidaPor: datos.anadidaPor || '',
    ts: Date.now()
  };
  if (datos.sinTitulo) cancion.sinTitulo = true;
  const pendientes = est.indice >= 0 ? est.cola.length - 1 - est.indice : est.cola.length;
  const sinPendientes = est.fase === 'parado' && pendientes <= 0;
  const destino = posicion === 'siguiente' && est.indice >= 0 ? Math.min(est.indice + 1, est.cola.length) : est.cola.length;
  est.cola.splice(destino, 0, cancion);
  if (sinPendientes) prepararIntermedio(est, destino);
  return true;
}

export function eliminarCancion(est: EstadoKaraoke, uid: string): boolean {
  const idx = est.cola.findIndex(c => c.uid === uid);
  if (idx < 0) return false;
  const eraActual = idx === est.indice;
  est.cola.splice(idx, 1);
  if (est.cola.length === 0) {
    est.indice = -1;
    est.fase = 'parado';
    est.comando = null;
  } else if (idx < est.indice) {
    est.indice -= 1;
  } else if (eraActual) {
    if (est.indice < est.cola.length) {
      // La que venía detrás ocupa su hueco: queda como próxima
      if (est.fase !== 'parado') prepararIntermedio(est, est.indice);
    } else {
      est.indice = est.cola.length - 1;
      est.fase = 'parado';
    }
  }
  return true;
}

/**
 * Posición de la primera canción que se puede reordenar: la que suena (o la próxima, si hay cuenta atrás) y todas las
 * que vienen detrás. Las ya cantadas quedan fuera.
 */
export function primeraPendiente(est: EstadoKaraoke): number {
  if (est.indice < 0) return 0;
  return est.fase === 'parado' ? est.indice + 1 : est.indice;
}

/**
 * Reordena una canción pendiente (o la que suena). Las ya cantadas no se mueven ni se les puede pasar por delante, así
 * que el puntero (índice) no cambia. Si el cambio deja otra canción en el hueco de la que sonaba, la nueva pasa a ser
 * la próxima (con cuenta atrás) y la anterior vuelve a la cola sin contarse como cantada.
 */
export function moverCancion(est: EstadoKaraoke, uid: string, destino: number): boolean {
  const desde = est.cola.findIndex(c => c.uid === uid);
  if (desde < 0 || est.cola.length < 2) return false;
  const minimo = primeraPendiente(est);
  if (desde < minimo) return false;
  const hasta = Math.max(minimo, Math.min(est.cola.length - 1, Math.round(destino)));
  if (hasta === desde) return false;
  const uidEnHueco = est.indice >= 0 ? est.cola[est.indice]?.uid : null;
  const [item] = est.cola.splice(desde, 1);
  est.cola.splice(hasta, 0, item);
  const cambioElHueco = est.indice >= 0 && est.cola[est.indice]?.uid !== uidEnHueco;
  if (cambioElHueco && (est.fase === 'reproduciendo' || est.fase === 'pausado')) prepararIntermedio(est, est.indice);
  return true;
}

/** Coloca una canción justo después de la actual. */
export function ponerSiguiente(est: EstadoKaraoke, uid: string): boolean {
  const desde = est.cola.findIndex(c => c.uid === uid);
  if (desde < 0 || est.indice < 0 || desde === est.indice) return false;
  const destino = desde > est.indice ? est.indice + 1 : est.indice;
  return moverCancion(est, uid, destino);
}

/** Vuelve a añadir al final una canción (por ejemplo, una ya cantada). */
export function repetirCancion(est: EstadoKaraoke, uid: string, anadidaPor: string, posicion: 'final' | 'siguiente' = 'final'): boolean {
  const c = est.cola.find(x => x.uid === uid);
  if (!c) return false;
  return anadirCancion(est, { videoId: c.videoId, titulo: c.titulo, canal: c.canal, duracionSeg: c.duracionSeg, anadidaPor, sinTitulo: c.sinTitulo }, posicion);
}

/** Añade una canción justo después de la actual y la pone a sonar ya ("cantar ahora" desde el catálogo). */
export function anadirYCantar(est: EstadoKaraoke, datos: DatosCancion): boolean {
  const longitud = est.cola.length;
  const actual = est.indice;
  if (!anadirCancion(est, datos, 'siguiente')) return false;
  const destino = actual >= 0 ? Math.min(actual + 1, longitud) : longitud;
  empezar(est, destino);
  return true;
}

/** Quita de la lista las canciones ya cantadas. */
export function limpiarCantadas(est: EstadoKaraoke): boolean {
  if (est.indice <= 0) return false;
  est.cola.splice(0, est.indice);
  est.indice = 0;
  return true;
}

export function vaciarCola(est: EstadoKaraoke): boolean {
  if (est.cola.length === 0 && est.fase === 'parado') return false;
  est.cola = [];
  est.indice = -1;
  est.fase = 'parado';
  est.comando = null;
  return true;
}

// ---------------------------------------------------------------------------
// Reproducción
// ---------------------------------------------------------------------------

/** Descarta la canción actual y pone a sonar la seleccionada (el resto de la cola se mantiene). */
export function reproducirCancion(est: EstadoKaraoke, uid: string): boolean {
  const idx = est.cola.findIndex(c => c.uid === uid);
  if (idx < 0) return false;
  
  // Si hace click en la misma canción que está actual/siguiente, simplemente reiniciar
  if (idx === est.indice && est.indice >= 0) {
    empezar(est, est.indice);
    return true;
  }
  
  // Si hay algo sonando (no parado): quitar la actual, mover la target a posición 0, empezar
  if (est.indice >= 0 && est.indice < est.cola.length && est.fase !== 'parado') {
    // Paso 1: Extraer la canción que está sonando
    const actual = est.cola.splice(est.indice, 1)[0];
    
    // Paso 2: Incrementar inicioId ANTES de pushear al historial (como hace empezar)
    est.inicioId++;
    
    // Paso 3: Meter al historial con el nuevo inicioId (crear nuevo array para Firebase)
    const entrada = { inicioId: est.inicioId, videoId: actual.videoId, titulo: actual.titulo, anadidaPor: actual.anadidaPor, ts: Date.now(), completa: false };
    const nuevo_historial = [...est.historial, entrada];
    est.historial = nuevo_historial.length > 50 ? nuevo_historial.slice(nuevo_historial.length - 50) : nuevo_historial;
    
    // Paso 4: Encontrar dónde quedó la canción que queremos (su índice bajó si estaba después)
    const idxNuevo = est.cola.findIndex(c => c.uid === uid);
    if (idxNuevo < 0) return false;
    
    // Paso 5: Mover esa canción a posición 0 (será la próxima a sonar)
    const [cancion] = est.cola.splice(idxNuevo, 1);
    est.cola.unshift(cancion);
    
    // Paso 6: Establecer el estado sin llamar a empezar (que pushearía la canción equivocada)
    est.indice = 0;
    est.fase = 'reproduciendo';
  } else {
    // Si no hay nada sonando, simplemente poner a sonar
    empezar(est, idx);
  }
  return true;
}

export function siguienteCancion(est: EstadoKaraoke): boolean {
  if (est.indice + 1 < est.cola.length) {
    empezar(est, est.indice + 1);
    return true;
  }
  if (est.indice >= 0 && est.fase !== 'parado') {
    est.fase = 'parado';
    return true;
  }
  return false;
}

/** Vuelve a la canción anterior de la lista. Si ya terminó la cola, repite la última. */
export function cancionAnterior(est: EstadoKaraoke): boolean {
  if (est.indice < 0 || est.cola.length === 0) return false;
  if (est.fase === 'parado') {
    empezar(est, est.indice);
    return true;
  }
  empezar(est, Math.max(0, est.indice - 1));
  return true;
}

export function reiniciarCancion(est: EstadoKaraoke): boolean {
  if (!cancionActual(est) || est.fase === 'parado') return false;
  empezar(est, est.indice);
  return true;
}

export function alternarPausa(est: EstadoKaraoke): boolean {
  switch (est.fase) {
    case 'reproduciendo':
      est.fase = 'pausado';
      return true;
    case 'pausado':
      est.fase = 'reproduciendo';
      return true;
    case 'intermedio':
      empezar(est, est.indice);
      return true;
    default: {
      const siguiente = est.indice + 1;
      if (siguiente < est.cola.length) {
        empezar(est, siguiente);
        return true;
      }
      return false;
    }
  }
}

/** Adelanta o atrasa la canción (segundos). Lo aplica el dispositivo que reproduce. */
export function saltarTiempo(est: EstadoKaraoke, delta: number): boolean {
  if (est.fase !== 'reproduciendo' && est.fase !== 'pausado') return false;
  est.comando = { id: (est.comando?.id ?? 0) + 1, delta: Math.round(delta) };
  return true;
}

export function fijarVolumen(est: EstadoKaraoke, volumen: number): boolean {
  const v = Math.max(0, Math.min(100, Math.round(volumen)));
  if (v === est.volumen) return false;
  est.volumen = v;
  return true;
}

// ---------------------------------------------------------------------------
// Órdenes que envía el dispositivo que reproduce (idempotentes: si otro ya las envió, no hacen nada)
// ---------------------------------------------------------------------------

/** La canción llegó al final del vídeo. */
export function terminadaCancion(est: EstadoKaraoke, uid: string, inicioId: number): boolean {
  const c = cancionActual(est);
  if (!c || c.uid !== uid || est.inicioId !== inicioId || est.fase !== 'reproduciendo') return false;
  for (let i = est.historial.length - 1; i >= 0; i--) {
    if (est.historial[i].inicioId === inicioId) {
      est.historial[i].completa = true;
      break;
    }
  }
  avanzarConPausa(est);
  return true;
}

/** Terminó la cuenta atrás: empieza la canción que estaba como próxima. */
export function empezarTrasIntermedio(est: EstadoKaraoke, uid: string): boolean {
  const c = cancionActual(est);
  if (!c || c.uid !== uid || est.fase !== 'intermedio') return false;
  empezar(est, est.indice);
  return true;
}

/** La pantalla completa el título, el canal y la duración que no se pudieron leer al añadir la canción. */
export function completarDatosCancion(est: EstadoKaraoke, uid: string, datos: { titulo?: string; canal?: string; duracionSeg?: number }): boolean {
  const c = est.cola.find(x => x.uid === uid);
  if (!c) return false;
  let cambio = false;
  if (c.sinTitulo && datos.titulo) {
    c.titulo = datos.titulo.slice(0, 200);
    if (datos.canal) c.canal = datos.canal.slice(0, 100);
    delete c.sinTitulo;
    cambio = true;
  }
  if (!c.duracionSeg && datos.duracionSeg && datos.duracionSeg > 0) {
    c.duracionSeg = Math.round(datos.duracionSeg);
    cambio = true;
  }
  return cambio;
}

/**
 * YouTube no deja reproducir el vídeo: se marca con el motivo y se queda como canción actual,
 * para que la pantalla ofrezca ver en YouTube, reintentar o pasar a la siguiente (o se pase sola tras unos segundos).
 */
export function marcarErrorCancion(est: EstadoKaraoke, uid: string, motivo: string): boolean {
  const idx = est.cola.findIndex(c => c.uid === uid);
  if (idx < 0) return false;
  if (est.cola[idx].error === motivo) return false;
  est.cola[idx].error = motivo;
  return true;
}

/** Pasa a la siguiente si la canción actual sigue con error (idempotente: varios dispositivos pueden pedirlo). */
export function saltarCancionConError(est: EstadoKaraoke, uid: string): boolean {
  const c = cancionActual(est);
  if (!c || c.uid !== uid || !c.error || !(est.fase === 'reproduciendo' || est.fase === 'pausado')) return false;
  avanzarConPausa(est);
  return true;
}

/** Vuelve a cargar la canción actual quitándole el error. */
export function reintentarCancion(est: EstadoKaraoke, uid: string): boolean {
  const c = cancionActual(est);
  if (!c || c.uid !== uid || !c.error) return false;
  delete c.error;
  est.inicioId += 1;
  return true;
}

// ---------------------------------------------------------------------------
// Utilidades de presentación
// ---------------------------------------------------------------------------

/** Duración para listas: guiones si todavía no se conoce. */
export function duracionOGuion(seg: number): string {
  return seg > 0 ? formatearDuracion(seg) : '–:––';
}

/** Enlace a la búsqueda de YouTube (con "karaoke" si se pide) para elegir allí el vídeo y copiar su enlace. */
export function urlBusquedaYoutube(texto: string, soloKaraoke: boolean): string {
  const q = (texto || '').trim();
  const consulta = soloKaraoke && !/karaoke/i.test(q) ? `${q} karaoke` : q;
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(consulta)}`;
}

export function formatearDuracion(seg: number): string {
  const total = Math.max(0, Math.round(seg || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = s < 10 ? '0' + s : String(s);
  if (h > 0) return `${h}:${m < 10 ? '0' + m : m}:${ss}`;
  return `${m}:${ss}`;
}

export function miniaturaYoutube(videoId: string, calidad: 'default' | 'mqdefault' | 'hqdefault' = 'mqdefault'): string {
  return `https://i.ytimg.com/vi/${videoId}/${calidad}.jpg`;
}

/** Minutos aproximados hasta que empiece la canción en la posición indicada (cuenta la actual entera). */
export function minutosHasta(est: EstadoKaraoke, posicion: number): number {
  if (est.indice < 0 || posicion <= est.indice) return 0;
  let seg = 0;
  for (let i = est.indice; i < posicion && i < est.cola.length; i++) seg += est.cola[i].duracionSeg || DURACION_ESTIMADA_SEG;
  return Math.max(1, Math.round(seg / 60));
}

/** Canciones y segundos que quedan por cantar (incluye la actual). */
export function resumenPendiente(est: EstadoKaraoke): { canciones: number; segundos: number } {
  const desde = est.indice < 0 ? 0 : (est.fase === 'parado' ? est.indice + 1 : est.indice);
  let segundos = 0;
  let canciones = 0;
  for (let i = desde; i < est.cola.length; i++) {
    canciones++;
    segundos += est.cola[i].duracionSeg || DURACION_ESTIMADA_SEG;
  }
  return { canciones, segundos };
}

/** Extrae el id de un enlace de YouTube (watch, youtu.be, shorts, embed, music). Devuelve null si no es un enlace. */
export function extraerVideoId(texto: string): string | null {
  const bruto = (texto || '').trim();
  if (!bruto) return null;
  // Se prueba el texto tal cual y decodificado (enlaces de atribución o compartidos codificados)
  const variantes = [bruto];
  try {
    const dec = decodeURIComponent(bruto);
    if (dec !== bruto) variantes.push(dec);
  } catch (e) { /* texto con % suelto: se ignora la variante */ }
  // El enlace puede venir dentro de un texto más largo ("Mira esto https://youtu.be/…")
  const reEnlace = /(?:https?:\/\/)?(?:[\w-]+\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)\/[^\s<>"']*/gi;
  const patrones = [
    /[?&]v=([\w-]{11})(?![\w-])/,
    /youtu\.be\/([\w-]{11})(?![\w-])/i,
    /\/(?:shorts|embed|live|v)\/([\w-]{11})(?![\w-])/i
  ];
  for (const t of variantes) {
    const enlaces = t.match(reEnlace) || [];
    for (const enlace of enlaces) {
      for (const p of patrones) {
        const m = enlace.match(p);
        if (m) return m[1];
      }
    }
  }
  return null;
}
