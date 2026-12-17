import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { Sala, Jugador, ResultadoRonda, HistorialRonda, Equipo, EstadoPalabraMasLarga, PalabraAportada, SeleccionEquipoPalabra, ModoPuntuacionPalabras, DificultadPalabras, EstadoSubastaRespuestas, EstadoCodigoSecreto, EstadoPreguntasAnonimas, RespuestaAgrupada, EstadoMinijuegos, TipoMinijuego } from './core/models/sala.model';
import { ModoJuego } from './core/models/game.model';
import { EstadoUbicaciones, UbicacionAportada, RondaUbicaciones, EstimacionUbicacion } from './core/models/sala.model';
import { EstadoKaraoke } from './core/models/sala.model';
import { estadoKaraokeInicial, normalizarEstadoKaraoke } from './games/karaoke/karaoke.logic';
import { TIPOS_MINIJUEGO, generarPuzle, validarRespuesta, barajar, masAntiguo, PENALIZACION_ERROR_MS, SEG_TURNO_DEFAULT, aplicarAccionJuego, comprobarJuego, aplicarControlReactor, aplicarAccionPuntero, aplicarSemaforo, aplicarBarco, aplicarCocina, aplicarGrua, aplicarQuienVaPrimero, nuevaEtapaQVP, aplicarSimon, generarLetrasPalabras, validarLetrasPalabras, ganadoresRondaPalabras } from './games/minijuegos-equipos/minijuegos.logic';

export { Sala, Jugador, ResultadoRonda, HistorialRonda, Equipo, EstadoPalabraMasLarga, PalabraAportada, SeleccionEquipoPalabra, ModoPuntuacionPalabras, DificultadPalabras };

@Injectable({ providedIn: 'root' })
export class SalaService {
  private http = inject(HttpClient);
  private storageKey = 'mpj_salas_v1';
  private templatePath = 'assets/sala-data.json';

  // runtime flag to disable websocket
  private useWebsocket: boolean = true;
  private useFirebase: boolean = false;
  private firebaseApp: any = null;
  private firebaseDb: any = null;
  private firebaseRefPath = '/salas';

  private hasLocalStorage = typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
  private memoryCache: { salasActivas: Sala[] } | null = null;

  private ws: WebSocket | null = null;
  private clientId = Math.random().toString(36).slice(2);
  private suppressBroadcast = false;
  private pendingSync = false;
  /** Firma de cada sala tal como está en Firebase: sirve para escribir solo lo que cambia. */
  private firmasEnviadas: Record<string, string> = {};

  constructor() {
    try {
      const env = (window as any).__env;
      if (env && (env.USE_WS === 'false' || env.USE_WS === false)) {
        this.useWebsocket = false;
      }
      if (env && env.FIREBASE_CONFIG) {
        // initialize but don't await - initFirebase handles async work
        this.initFirebase(env.FIREBASE_CONFIG);
      }
    } catch (e) {
      // ignore
    }

    // CRÍTICO: Siempre inicializar localStorage sincronicamente para evitar race conditions
    if (this.hasLocalStorage) {
      let mustInit = false;
      try {
        const existing = localStorage.getItem(this.storageKey);
        if (!existing) {
          mustInit = true;
        }
      } catch (e) {
        // localStorage inaccesible, usar memory
        mustInit = false;
        this.hasLocalStorage = false;
      }

      if (mustInit) {
        // Inicializar inmediatamente con estructura vacía
        localStorage.setItem(this.storageKey, JSON.stringify({ salasActivas: [] }));
        
        // OPCIONALMENTE cargar desde template en background
        this.http
          .get(this.templatePath)
          .pipe(catchError(() => of(null)))
          .subscribe((res: any) => {
            if (res && Array.isArray(res.salasActivas) && res.salasActivas.length > 0) {
              // Solo actualizar si template tiene datos válidos
              try {
                localStorage.setItem(this.storageKey, JSON.stringify(res));
              } catch (e) {
                // ignore
              }
            }
          });
      }
    } else {
      // En servidor o entornos sin localStorage, inicializar memoria vacía
      this.memoryCache = { salasActivas: [] };
    }

    // iniciar websocket solo si está habilitado en runtime y el navegador soporta WebSocket
    if (!this.useFirebase && this.useWebsocket && typeof window !== 'undefined' && typeof WebSocket !== 'undefined') {
      this.initWebsocket();
    }
  }

  // ---------- Firebase integration (optional, modular v9 via dynamic import) ----------
  private async initFirebase(config: any) {
    try {
      const firebaseAppMod = await import('firebase/app');
      const databaseMod = await import('firebase/database');
      const initializeApp = (firebaseAppMod as any).initializeApp || (firebaseAppMod as any).default?.initializeApp;
      const getDatabase = (databaseMod as any).getDatabase;
      const ref = (databaseMod as any).ref;
      const onValue = (databaseMod as any).onValue;
      const get = (databaseMod as any).get;
      const set = (databaseMod as any).set;
      if (!initializeApp || !getDatabase) {
        console.warn('Firebase modular APIs not found');
        return;
      }
      this.firebaseApp = initializeApp(config);
      this.firebaseDb = getDatabase(this.firebaseApp);
      this.useFirebase = true;

      // If we accumulated local changes before Firebase was ready, push them now
      try {
        if (this.pendingSync) {
          const local = this.readAll();
          await this.broadcastStateToFirebase(local);
          this.pendingSync = false;
        }
      } catch (e) {
        // ignore
      }

      const stateRef = ref(this.firebaseDb, this.firebaseRefPath);

      // listen for changes
      onValue(stateRef, (snapshot: any) => {
        try {
          const val = snapshot && typeof snapshot.val === 'function' ? snapshot.val() : snapshot;
          const state = this.estadoDesdeSalas(val);
          console.debug('[SalaService] firebase onValue, state snapshot:', state);
          this.firmasEnviadas = this.firmasDe(state.salasActivas);
          this.suppressBroadcast = true;
          
          // IMPORTANTE: No sobrescribir localStorage si está más actualizado que Firebase
          // Esto evita que salas recién creadas en local se pierdan cuando Firebase aún está vacío
          const local = this.readAll();
          const serverEmpty = !state?.salasActivas || state.salasActivas.length === 0;
          const localHasRooms = false; // el servidor es la única fuente de verdad
          
          if (serverEmpty && localHasRooms) {
            // Firebase vacío pero tenemos salas locales → NO sobrescribir, mantener locales
            console.debug('[SalaService] Firebase vacío pero hay salas locales. Manteniendo estado local.');
          } else {
            // Firebase tiene datos o ambos están vacíos → usar Firebase
            if (this.hasLocalStorage) {
              localStorage.setItem(this.storageKey, JSON.stringify(state));
            } else {
              this.memoryCache = state;
            }
          }
          
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('mpj_state_updated', { detail: { source: 'firebase' } }));
          }
        } catch (e) {
          // ignore
        } finally {
          this.suppressBroadcast = false;
        }
      });

      // initialize DB if empty using local
      try {
        const snap = await get(stateRef);
        const dbVal = snap && typeof snap.val === 'function' ? snap.val() : snap;
        const local = this.readAll();
        const serverHas = dbVal && Array.isArray(dbVal.salasActivas) && dbVal.salasActivas.length > 0;
        if (!serverHas && Array.isArray(local) && local.length > 0) {
          // Sin siembra desde local: las copias locales ya no pueden resucitar salas
        }
      } catch (e) {
        // ignore
      }
    } catch (e) {
      console.warn('Firebase init failed:', (e as any)?.message || e);
      this.useFirebase = false;
      this.firebaseApp = null;
      this.firebaseDb = null;
    }
  }

  // ---------- WebSocket fallback (kept for compatibility) ----------
  private initWebsocket() {
    if (!this.useWebsocket) return;
    try {
      const host = (typeof window !== 'undefined' && (window as any).location && (window as any).location.hostname) ? (window as any).location.hostname : 'localhost';
      const url = (window as any).__env?.WS_URL || `ws://${host}:3001`;
      console.log('[SalaService] initializing websocket to', url);
      this.ws = new WebSocket(url);
      this.ws.addEventListener('open', () => {
        console.log('[SalaService] websocket open to', url);
        const msg = { type: 'requestState', clientId: this.clientId };
        try { this.ws?.send(JSON.stringify(msg)); } catch (e) { }
        if (this.pendingSync) {
          try {
            const local = this.readAll();
            this.ws?.send(JSON.stringify({ type: 'syncState', clientId: this.clientId, state: { salasActivas: local } }));
            this.pendingSync = false;
          } catch (e) { /* ignore */ }
        }
      });

      this.ws.addEventListener('message', (ev) => {
        try {
          const data = JSON.parse(String(ev.data));
          if (data?.type === 'state' && data?.state) {
            if (data.clientId === this.clientId) return;
            this.suppressBroadcast = true;
            try {
              const state = data.state as { salasActivas: Sala[] };
              const local = this.readAll();
              const serverHas = Array.isArray(state?.salasActivas) && state.salasActivas.length > 0;
              if (!serverHas && Array.isArray(local) && local.length > 0) {
                try { this.ws?.send(JSON.stringify({ type: 'syncState', clientId: this.clientId, state: { salasActivas: local } })); } catch (e) { }
              }
              if (this.hasLocalStorage) {
                localStorage.setItem(this.storageKey, JSON.stringify(state));
              } else {
                this.memoryCache = state;
              }
              if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('mpj_state_updated', { detail: { source: data.clientId } }));
              }
            } catch (e) { /* ignore */ }
            this.suppressBroadcast = false;
          }
        } catch (e) { console.error('WS parse error', e); }
      });

      this.ws.addEventListener('close', () => { console.log('[SalaService] websocket closed'); this.ws = null; if (this.useWebsocket) setTimeout(() => this.tryReconnect(), 2000); });
      this.ws.addEventListener('error', (err) => { console.error('[SalaService] websocket error', err); });
    } catch (e) {
      this.ws = null;
      setTimeout(() => this.tryReconnect(), 2000);
    }
  }

  private tryReconnect() {
    if (!this.useWebsocket) return;
    if (this.ws) return;
    try { this.initWebsocket(); } catch (e) { setTimeout(() => this.tryReconnect(), 2000); }
  }

  // request server state: uses Firebase when enabled, otherwise return local state
  async requestServerState(): Promise<any> {
    if (this.useFirebase && this.firebaseDb) {
      try {
        const databaseMod = await import('firebase/database');
        const ref = (databaseMod as any).ref;
        const get = (databaseMod as any).get;
        const stateRef = ref(this.firebaseDb, this.firebaseRefPath);
        const snap = await get(stateRef);
        return snap && typeof snap.val === 'function' ? snap.val() : snap;
      } catch (e) { return null; }
    }
    // fallback: return local stored state
    return { salasActivas: this.readAll() };
  }

  private async broadcastStateToFirebase(salas: Sala[]) {
    if (!this.useFirebase || !this.firebaseDb) return;
    try {
      const databaseMod = await import('firebase/database');
      const ref = (databaseMod as any).ref;
      const set = (databaseMod as any).set;
      const stateRef = ref(this.firebaseDb, this.firebaseRefPath);
      console.debug('[SalaService] writing state to firebase, salas count:', salas.length);
      // Sanitize structure: JSON.stringify removes undefined properties which RTDB rejects
      const safe = JSON.parse(JSON.stringify({ salasActivas: salas }));
      await this.sincronizarSalas(salas);
    } catch (e) {
      console.error('[SalaService] broadcastStateToFirebase error', e);
    }
  }

  private broadcastState(salas: Sala[]) {
    // don't broadcast if we're suppressing
    if (this.suppressBroadcast) return;

    // If using Firebase, write to DB
    if (this.useFirebase && this.firebaseDb) {
      this.broadcastStateToFirebase(salas);
      this.pendingSync = false;
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('mpj_state_updated', { detail: { source: 'firebase-write' } }));
      return;
    }

    if (!this.useWebsocket) return;
    const ws = this.ws as WebSocket | null;
    if (!ws) return;
    const ready = (ws as any).readyState;
    if (ready !== (WebSocket as any).OPEN) return;
    try { ws.send(JSON.stringify({ type: 'syncState', clientId: this.clientId, state: { salasActivas: salas } })); } catch (e) { }
  }

  private readAll(): Sala[] {
    if (this.hasLocalStorage) {
      try {
        const raw = localStorage.getItem(this.storageKey);
        if (!raw) {
          console.debug('[SalaService] readAll: localStorage vacío, retornando memoryCache');
          return this.memoryCache?.salasActivas || [];
        }
        const parsed = JSON.parse(raw);
        const salas: Sala[] = parsed?.salasActivas || [];
        let changed = false;
        const now = Date.now();
        const twoDaysAgo = now - (2 * 24 * 60 * 60 * 1000);
        salas.forEach(s => {
          if (s.createdAt === undefined && s.updatedAt === undefined) {
            s.createdAt = twoDaysAgo;
            s.updatedAt = twoDaysAgo;
            changed = true;
          }
          if (!s.tipoJuego) { s.tipoJuego = 'precio-justo'; changed = true; }
          if (!s.modoJuego) { s.modoJuego = 'individual'; changed = true; }
          if (s.rondasTotales === undefined || s.rondasTotales === null) { s.rondasTotales = 5; changed = true; }
          if (!Array.isArray(s.historialRondas)) s.historialRondas = [];
          if (s.rondaActual === undefined || s.rondaActual === null) { s.rondaActual = 0; changed = true; }
          // ensure jugadores exists and has sane defaults
          if (!Array.isArray(s.jugadores)) { s.jugadores = []; changed = true; }
          else {
            s.jugadores = s.jugadores.map(j => ({
              nombre: (j && j.nombre) ? String(j.nombre) : '',
              apuesta: (j && typeof j.apuesta !== 'undefined') ? j.apuesta : undefined,
              esAdmin: !!(j && j.esAdmin),
              puntuacion: (j && typeof j.puntuacion !== 'undefined') ? j.puntuacion : 0,
              equipoId: j?.equipoId || undefined
            }));
          }
        });
        if (changed) {
          try {
            localStorage.setItem(this.storageKey, JSON.stringify({ salasActivas: salas }));
          } catch (e) {
            // ignore si no puedo escribir los cambios
            console.debug('[SalaService] readAll: no puedo escribir cambios a localStorage');
          }
        }
        return salas;
      } catch (e: any) {
        console.warn('[SalaService] readAll: ERROR leyendo localStorage, fallback a memoryCache:', e?.message);
        this.hasLocalStorage = false;
        return this.memoryCache?.salasActivas || [];
      }
    }
    // fallback memoria: ensure we always return an array
    if (this.memoryCache && Array.isArray(this.memoryCache.salasActivas)) {
      return this.memoryCache.salasActivas;
    }
    return [];
  }

  private writeAll(salas: Sala[]) {
    if (this.hasLocalStorage) {
      try {
        const serialized = JSON.stringify({ salasActivas: salas });
        console.debug('[SalaService] writeAll: intentando escribir', serialized.length, 'bytes en localStorage');
        localStorage.setItem(this.storageKey, serialized);
        console.debug('[SalaService] writeAll: escritura exitosa');
      } catch (e: any) {
        console.warn('[SalaService] writeAll: ERROR escribiendo localStorage (posiblemente lleno o inaccesible), fallback a memory:', e?.message);
        this.hasLocalStorage = false;
        if (!this.memoryCache) this.memoryCache = { salasActivas: [] };
        this.memoryCache.salasActivas = salas;
      }
    } else {
      if (!this.memoryCache) this.memoryCache = { salasActivas: [] };
      this.memoryCache.salasActivas = salas;
    }

    console.debug('[SalaService] writeAll: wrote local state, salas count:', salas.length, 'pendingSync:', this.pendingSync, 'useFirebase:', this.useFirebase, 'firebaseDb:', !!this.firebaseDb);

    if (this.useFirebase && this.firebaseDb) {
      this.broadcastStateToFirebase(salas);
      this.pendingSync = false;
    } else if (this.useWebsocket && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.broadcastState(salas);
      this.pendingSync = false;
    } else {
      this.pendingSync = true;
      this.enviarPorHttp(salas);
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('mpj_state_updated', { detail: { source: this.clientId } }));
    }
  }

  generarCodigo(longitud = 5): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';  // Solo MAYÚSCULAS (sin I, O, 1, L para evitar confusión)
    let codigo = '';
    for (let i = 0; i < longitud; i++) codigo += chars[Math.floor(Math.random() * chars.length)];
    return codigo;
  }

  async crearSala(
    nombre: string,
    rondas = 5,
    tipoJuego = 'precio-justo',
    modoJuego: ModoJuego = 'individual',
    equipos?: Equipo[],
    configPalabras?: { numLetras?: number; dificultad?: DificultadPalabras }
  ): Promise<{ sala: Sala; creado: boolean; error?: string }> {
    const upName = nombre.trim();
    const upNameLower = upName.toLowerCase();

    // 1. Siempre creamos la sala localmente primero para disponibilidad instantánea en este dispositivo
    const localSalas = this.readAll();
    if (localSalas.some(s => s.nombre.toLowerCase() === upNameLower)) {
      return { sala: null as any, creado: false, error: 'Ya existe una sala con ese nombre' };
    }

    let codigo = this.generarCodigo();
    while (localSalas.some(s => s.codigo === codigo)) {
      codigo = this.generarCodigo();
    }

    const now = Date.now();
    const estadoPalabrasInicial: EstadoPalabraMasLarga | undefined = tipoJuego === 'palabra-mas-larga' ? {
      fase: 'esperando',
      letras: [],
      numLetras: configPalabras?.numLetras || 10,
      tiempoLimite: 45,
      dificultad: configPalabras?.dificultad || 'facil',
      palabrasAportadas: [],
      selecciones: {},
      modoPuntuacion: 'por_letras'
    } : undefined;

    // Estado inicial de La Subasta de Respuestas (solo para ese tipo de juego)
    const estadoSubastaInicial: EstadoSubastaRespuestas | null = tipoJuego === 'subasta-respuestas' ? {
      fase: 'esperando',
      dificultad: configPalabras?.dificultad || 'facil',
      tiempoLimite: 45,
      puntosPorRespuesta: configPalabras?.dificultad === 'dificil' ? 2 : 1,
      categoriasUsadas: [],
      respuestasAportadas: [],
      selecciones: {}
    } : null;

    const nueva: Sala = {
      codigo,
      nombre: upName,
      tipoJuego: tipoJuego || 'precio-justo',
      modoJuego: modoJuego || 'individual',
      equipos: equipos || undefined,
      productoActualId: null,
      productoActual: null,
      estado: 'esperando_jugadores',
      jugadores: [],
      rondasTotales: typeof rondas === 'number' && rondaSaneable(rondas) ? Math.max(1, Math.floor(rondas)) : 5,
      rondaActual: 0,
      historialRondas: [],
      lastResults: null,
      estadoPalabras: estadoPalabrasInicial,
      estadoSubasta: estadoSubastaInicial,
      estadoCodigoSecreto: tipoJuego === 'codigo-secreto' ? this.estadoCodigoInicial([]) : null,
      createdAt: now,
      updatedAt: now
    };

    localSalas.push(nueva);
    this.writeAll(localSalas);
    
    // VERIFICAR que la sala está disponible localmente antes de retornar
    const verified = this.obtenerSalaPorCodigo(codigo);
    if (!verified) {
      // Esto no debería pasar, pero si pasa, significaría fallo crítico en localStorage
      console.error('[SalaService] CRITICAL: Sala creada pero no verificable inmediatamente');
      return { sala: null as any, creado: false, error: 'Error crítico: sala no verificable' };
    }

    // 2. Si Firebase está activo o conectándose, sincronizamos remotamente (en background, no bloqueante)
    if (this.useFirebase && this.firebaseDb) {
      // NO esperamos aquí - Fire base se sincroniza en background
      this.applyTransaction((state) => {
        const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
        const yaExiste = salas.find(s => s.codigo === codigo);
        if (yaExiste) {
          return state;
        }
        salas.push(nueva);
        return { salasActivas: salas };
      }).catch(err => {
        console.warn('[SalaService] Error sincronizando nueva sala con Firebase:', err);
      });
    }

    return { sala: verified, creado: true };
  }

  obtenerSalaPorCodigo(codigo: string): Sala | null {
    const salas = this.readAll();
    return salas.find(s => s.codigo === (codigo || '').toUpperCase()) || null;
  }

  // ---------- Firebase transaction helper to avoid lost updates ----------
  // ---------- Escritura por salas: un nodo por sala en /salas ----------

  private colaEscrituras: Promise<unknown> = Promise.resolve();

  /** Ejecuta las escrituras de una en una. Si una se queda colgada, la cola sigue a los 15 s. */
  private enCola<T>(tarea: () => Promise<T>, maxMs = 15000): Promise<T> {
    const limite = new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout escritura Firebase')), maxMs));
    const r = this.colaEscrituras.then(() => Promise.race([tarea(), limite]));
    this.colaEscrituras = r.catch(() => undefined);
    return r;
  }

  /** Forma canónica para comparar: ignora el orden de claves, los vacíos y null/undefined (como hace RTDB). */
  private canonico(v: any): string | undefined {
    if (v === null || v === undefined || typeof v === 'function') return undefined;
    if (Array.isArray(v)) {
      const items = v.map(x => this.canonico(x)).filter((x): x is string => x !== undefined);
      return items.length ? '[' + items.join(',') + ']' : undefined;
    }
    if (typeof v === 'object') {
      const partes: string[] = [];
      Object.keys(v).sort().forEach(k => {
        const c = this.canonico(v[k]);
        if (c !== undefined) partes.push(JSON.stringify(k) + ':' + c);
      });
      return partes.length ? '{' + partes.join(',') + '}' : undefined;
    }
    if (typeof v === 'number' && !isFinite(v)) return undefined;
    return JSON.stringify(v);
  }

  /** Firma de una sala. Ignora updatedAt: un cambio que solo toca la marca de tiempo no se escribe. */
  private firmaSala(s: Sala): string {
    return this.canonico({ ...s, updatedAt: undefined }) || '';
  }

  private firmasDe(salas: Sala[]): Record<string, string> {
    const out: Record<string, string> = {};
    (salas || []).forEach(s => { if (s && s.codigo) out[s.codigo] = this.firmaSala(s); });
    return out;
  }

  /** Lista de salas a partir del nodo /salas (un hijo por sala). */
  private estadoDesdeSalas(val: any): { salasActivas: Sala[]; borradas: Record<string, number> } {
    const lista = val && typeof val === 'object' ? (Object.values(val).filter(Boolean) as Sala[]) : [];
    return { salasActivas: lista, borradas: {} };
  }

  private guardarLocal(salas: Sala[]): void {
    if (this.hasLocalStorage) {
      try {
        localStorage.setItem(this.storageKey, JSON.stringify({ salasActivas: salas }));
        return;
      } catch (e) { /* sin localStorage: se usa memoria */ }
    }
    this.memoryCache = { salasActivas: salas };
  }

  /** Escribe solo las salas que cambian respecto a lo que hay en Firebase, y borra las que desaparecen. */
  private async sincronizarSalas(salas: Sala[]): Promise<void> {
    const databaseMod = await import('firebase/database');
    const ref = (databaseMod as any).ref;
    const update = (databaseMod as any).update;
    await this.enCola(async () => {
      const nuevas = this.firmasDe(salas);
      const cambios: Record<string, any> = {};
      salas.forEach(s => {
        if (s && s.codigo && this.firmasEnviadas[s.codigo] !== nuevas[s.codigo]) cambios[s.codigo] = JSON.parse(JSON.stringify(s));
      });
      Object.keys(this.firmasEnviadas).forEach(codigo => {
        if (!(codigo in nuevas)) cambios[codigo] = null;
      });
      if (Object.keys(cambios).length === 0) return;
      await update(ref(this.firebaseDb, this.firebaseRefPath), cambios);
      this.firmasEnviadas = nuevas;
    });
  }

  /** Lee /salas, aplica la mutación y escribe solo las salas que cambian. */
  /** Transacción sobre varias salas: cada sala que cambia se escribe con su propia transacción y se vuelve a aplicar sobre la versión actual, así no se pisan cambios de otros jugadores. */
  private async applyTransactionNueva(mutator: (state: { salasActivas: Sala[] }) => { salasActivas: Sala[] } | null): Promise<{ salasActivas: Sala[] } | null> {
    if (!this.useFirebase || !this.firebaseDb) return null;
    try {
      const databaseMod = await import('firebase/database');
      const ref = (databaseMod as any).ref;
      const get = (databaseMod as any).get;
      const runTransaction = (databaseMod as any).runTransaction;
      const snap: any = await get(ref(this.firebaseDb, this.firebaseRefPath));
      const val = snap && typeof snap.val === 'function' ? snap.val() : null;
      const actual: Sala[] = this.estadoDesdeSalas(val).salasActivas;
      // Ensayo para saber qué salas cambia la mutación
      const resultado = mutator({ salasActivas: JSON.parse(JSON.stringify(actual)) as Sala[] });
      if (resultado === null) return null;
      const antes = this.firmasDe(actual);
      const cambiadas = resultado.salasActivas.filter(s => s && s.codigo && antes[s.codigo] !== this.firmaSala(s));
      // Cada sala cambiada: transacción propia, con la mutación aplicada sobre su versión actual
      for (const s of cambiadas) {
        const codigo = s.codigo;
        const existia = actual.some(x => x.codigo === codigo);
        await runTransaction(ref(this.firebaseDb, `${this.firebaseRefPath}/${codigo}`), (current: any) => {
          // Copia local vacía de una sala que ya existe: devolver null hace que Firebase pida la versión real y reintente
          if ((current === null || current === undefined) && existia) return null;
          const lista: Sala[] = current ? [JSON.parse(JSON.stringify(current))] : [];
          const r = mutator({ salasActivas: lista });
          return r?.salasActivas?.find(x => x.codigo === codigo) ?? undefined;
        });
      }
      this.firmasEnviadas = this.firmasDe(resultado.salasActivas);
      this.guardarLocal(resultado.salasActivas);
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('mpj_state_updated', { detail: { source: 'firebase-transaction' } }));
      return { salasActivas: resultado.salasActivas };
    } catch (e) {
      console.error('[SalaService] applyTransaction error', e);
      return null;
    }
  }

  private async applyTransaction(mutator: (state: { salasActivas: Sala[] }) => { salasActivas: Sala[] } | null): Promise<{ salasActivas: Sala[] } | null> {
    if (!this.useFirebase || !this.firebaseDb) return null;
    try {
      const databaseMod = await import('firebase/database');
      const ref = (databaseMod as any).ref;
      const get = (databaseMod as any).get;
      const update = (databaseMod as any).update;
      return await this.enCola(async () => {
        const snap: any = await get(ref(this.firebaseDb, this.firebaseRefPath));
        const val = snap && typeof snap.val === 'function' ? snap.val() : null;
        const actual: Sala[] = this.estadoDesdeSalas(val).salasActivas;
        const resultado = mutator({ salasActivas: JSON.parse(JSON.stringify(actual)) as Sala[] });
        if (resultado === null) return null;
        const nuevas = this.firmasDe(resultado.salasActivas);
        const antes = this.firmasDe(actual);
        const cambios: Record<string, any> = {};
        resultado.salasActivas.forEach(s => {
          if (antes[s.codigo] !== nuevas[s.codigo]) cambios[s.codigo] = JSON.parse(JSON.stringify(s));
        });
        actual.forEach(s => {
          if (!(s.codigo in nuevas)) cambios[s.codigo] = null;
        });
        if (Object.keys(cambios).length > 0) {
          await update(ref(this.firebaseDb, this.firebaseRefPath), cambios);
        }
        this.firmasEnviadas = nuevas;
        this.guardarLocal(resultado.salasActivas);
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('mpj_state_updated', { detail: { source: 'firebase-transaction' } }));
        return { salasActivas: resultado.salasActivas };
      });
    } catch (e) {
      console.error('[SalaService] applyTransaction error', e);
      return null;
    }
  }

  /** Versión anterior (transacción sobre todo el estado). Sin uso: se elimina tras probar. */
  private async applyTransactionAntigua(mutator: (state: { salasActivas: Sala[] }) => { salasActivas: Sala[] } | null) {
    if (!this.useFirebase || !this.firebaseDb) return null;
    try {
      const databaseMod = await import('firebase/database');
      const ref = (databaseMod as any).ref;
      const runTransaction = (databaseMod as any).runTransaction;
      const stateRef = ref(this.firebaseDb, this.firebaseRefPath);
      const result = await runTransaction(stateRef, (current: any) => {
        const state = (current && typeof current === 'object') ? current : { salasActivas: [] };
        try {
          const next = mutator(state);
          // If mutator returns null, abort transaction (no change)
          return next === null ? undefined : next;
        } catch (e) {
          return state;
        }
      });
      // result may contain snapshot
      const snap = result && (result as any).snapshot;
      const val = snap && typeof snap.val === 'function' ? snap.val() : snap;
      const newState = (val && typeof val === 'object' && Array.isArray(val.salasActivas)) ? val : { salasActivas: [] };
      // persist locally and notify clients
      if (this.hasLocalStorage) {
        localStorage.setItem(this.storageKey, JSON.stringify(newState));
      } else {
        this.memoryCache = newState;
      }
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('mpj_state_updated', { detail: { source: 'firebase-transaction' } }));
      return newState;
    } catch (e) {
      console.error('[SalaService] applyTransaction error', e);
      return null;
    }
  }

  async unirASala(codigo: string, nombreJugador: string, equipoId?: string): Promise<{ sala?: Sala; success: boolean; error?: string }> {
    if (!nombreJugador || !nombreJugador.trim()) return { success: false, error: 'Nombre inválido' };
    const upCode = (codigo || '').toUpperCase();
    const trimmedNombre = nombreJugador.trim();
    const trimmedNombreLower = trimmedNombre.toLowerCase();

    // 1. Intentar transacción en Firebase si está activo
    if (this.useFirebase && this.firebaseDb) {
      let playerExists = false;

      try {
        const newState = await this.applyTransaction((state) => {
          const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
          const sala = salas.find(s => s.codigo === upCode);
          if (!sala) {
            return null; // Sala no encontrada en Firebase
          }

          const exists = sala.jugadores && sala.jugadores.some((j: any) => (j.nombre || '').toLowerCase() === trimmedNombreLower);
          if (exists) {
            playerExists = true;
            return null;
          }
          const jugador: Jugador = { nombre: trimmedNombre, esAdmin: false, puntuacion: 0, equipoId };
          sala.jugadores = Array.isArray(sala.jugadores) ? sala.jugadores : [];
          sala.jugadores.push(jugador);
          sala.updatedAt = Date.now();
          return { salasActivas: salas };
        });

        if (newState) {
          // Firebase tuvo éxito, pero verifica localmente para garantizar
          const sala = this.obtenerSalaPorCodigo(upCode);
          if (sala) {
            return { sala, success: true };
          }
        }

        if (playerExists) {
          return { success: false, error: 'Ya existe un jugador con ese nombre en la sala' };
        }
      } catch (e) {
        console.warn('[SalaService] Error en transacción unirASala:', e);
      }
    }

    // 2. Fallback local / lectura de caché sincronizada
    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala) return { success: false, error: 'Sala no encontrada' };
    if (sala.jugadores.find(j => j.nombre.toLowerCase() === trimmedNombreLower)) {
      return { success: false, error: 'Ya existe un jugador con ese nombre en la sala' };
    }
    const jugador: Jugador = { nombre: trimmedNombre, esAdmin: false, puntuacion: 0, equipoId };
    sala.jugadores.push(jugador);
    sala.updatedAt = Date.now();
    this.writeAll(salas);
    return { sala, success: true };
  }

  async unirComoAdmin(codigo: string, nombreJugador: string, equipoId?: string): Promise<{ sala?: Sala; success: boolean; error?: string }> {
    if (!nombreJugador || !nombreJugador.trim()) return { success: false, error: 'Nombre inválido' };
    const upCode = (codigo || '').toUpperCase();
    const trimmedNombre = nombreJugador.trim();
    const trimmedNombreLower = trimmedNombre.toLowerCase();

    // 1. Intentar transacción en Firebase si está activo
    if (this.useFirebase && this.firebaseDb) {
      try {
        const newState = await this.applyTransaction((state) => {
          const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
          const sala = salas.find(s => s.codigo === upCode);
          if (!sala) {
            return null;
          }

          let jugador = sala.jugadores && sala.jugadores.find((j: any) => (j.nombre || '').toLowerCase() === trimmedNombreLower);
          if (!jugador) {
            jugador = { nombre: trimmedNombre, esAdmin: true, puntuacion: 0, equipoId };
            sala.jugadores = Array.isArray(sala.jugadores) ? sala.jugadores : [];
            sala.jugadores.push(jugador);
          } else {
            jugador.esAdmin = true;
            if (equipoId) jugador.equipoId = equipoId;
          }
          sala.updatedAt = Date.now();
          return { salasActivas: salas };
        });

        if (newState) {
          const sala = this.obtenerSalaPorCodigo(upCode);
          if (sala) {
            return { sala, success: true };
          }
        }
      } catch (e) {
        console.warn('[SalaService] Error en transacción unirComoAdmin:', e);
      }
    }

    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala) return { success: false, error: 'Sala no encontrada' };

    let jugador = sala.jugadores.find(j => j.nombre.toLowerCase() === trimmedNombreLower);
    if (!jugador) {
      jugador = { nombre: trimmedNombre, esAdmin: true, puntuacion: 0, equipoId };
      sala.jugadores.push(jugador);
    } else {
      jugador.esAdmin = true;
      if (equipoId) jugador.equipoId = equipoId;
    }

    sala.updatedAt = Date.now();
    this.writeAll(salas);
    return { sala, success: true };
  }

  cambiarEquipoJugador(codigo: string, nombreJugador: string, nuevoEquipoId: string): boolean {
    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === (codigo || '').toUpperCase());
    if (!sala) return false;
    const jugador = sala.jugadores.find(j => j.nombre.toLowerCase() === nombreJugador.trim().toLowerCase());
    if (!jugador) return false;
    jugador.equipoId = nuevoEquipoId;
    sala.updatedAt = Date.now();
    this.writeAll(salas);
    return true;
  }

  removePlayer(codigo: string, nombreJugador: string): boolean {
    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === (codigo || '').toUpperCase());
    if (!sala) return false;
    const idx = sala.jugadores.findIndex(j => j.nombre.toLowerCase() === nombreJugador.trim().toLowerCase());
    if (idx === -1) return false;
    sala.jugadores.splice(idx, 1);
    sala.updatedAt = Date.now();
    this.writeAll(salas);
    return true;
  }

  // reiniciar sala para nueva partida: limpiar historial, resetear puntuaciones, rondas y producto
  reiniciarSala(codigo: string) {
    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === (codigo || '').toUpperCase());
    if (!sala) return false;
    sala.historialRondas = [];
    sala.rondaActual = 0;
    sala.productoActual = null;
    sala.lastResults = null;
    sala.estadoPalabras = null;
    sala.estadoSubasta = null;
    // Las palabras ya jugadas se conservan para que no se repitan en esta sala
    sala.estadoCodigoSecreto = sala.tipoJuego === 'codigo-secreto'
      ? this.estadoCodigoInicial(sala.estadoCodigoSecreto?.palabrasUsadas || [])
      : null;
    sala.jugadores.forEach(j => { j.puntuacion = 0; delete j.apuesta; });
    sala.updatedAt = Date.now();
    this.writeAll(salas);
    return true;
  }

  eliminarSala(codigo: string) {
    const salas = this.readAll();
    const idx = salas.findIndex(s => s.codigo === (codigo || '').toUpperCase());
    if (idx === -1) return false;
    salas.splice(idx, 1);
    this.writeAll(salas);
    return true;
  }

  // elimina salas inactivas creadas o sin actualización hace más de `days` días
  eliminarSalasInactivas(days = 1): number {
    const salas = this.readAll();
    const now = Date.now();
    const cutoff = days * 24 * 60 * 60 * 1000;
    const inicial = salas.length;
    const filtradas = salas.filter(s => {
      const last = s.updatedAt ?? s.createdAt ?? 0;
      // keep salas with no timestamp (conservativa) or recently actualizado
      if (!last) return true;
      return (now - last) <= cutoff;
    });
    const eliminadas = inicial - filtradas.length;
    if (eliminadas > 0) this.writeAll(filtradas);
    return eliminadas;
  }

  // preview helper
  previewEliminarSalasInactivas(days = 1) {
    const salas = this.readAll();
    const now = Date.now();
    const cutoff = days * 24 * 60 * 60 * 1000;
    const removed: any[] = [];
    const kept: any[] = [];
    salas.forEach(s => {
      const last = s.updatedAt ?? s.createdAt ?? 0;
      if (!last) { kept.push(s); return; }
      if ((now - last) > cutoff) removed.push(s); else kept.push(s);
    });
    return { eliminadas: removed.length, removedCodes: removed.map(r => r.codigo), removed, kept };
  }

  actualizarProductoObjeto(codigo: string, producto: any) {
    const upCode = (codigo || '').toUpperCase();
    const pid = productoidOrNull(producto?.id ?? producto?.idProducto ?? null);

    if (this.useFirebase && this.firebaseDb) {
      this.applyTransaction((state) => {
        const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
        const sala = salas.find(s => s.codigo === upCode);
        if (!sala) return null;
        sala.productoActual = producto;
        sala.productoActualId = pid;
        // Limpiar apuestas de los jugadores para el nuevo producto
        if (Array.isArray(sala.jugadores)) {
          sala.jugadores.forEach(j => { delete j.apuesta; });
        }
        sala.lastResults = null;
        sala.updatedAt = Date.now();
        return { salasActivas: salas };
      });
    }

    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala) return false;
    sala.productoActual = producto;
    sala.productoActualId = pid;
    if (Array.isArray(sala.jugadores)) {
      sala.jugadores.forEach(j => { delete j.apuesta; });
    }
    sala.lastResults = null;
    sala.updatedAt = Date.now();
    this.writeAll(salas);
    return true;
  }

  actualizarProductoActual(codigo: string, productoId: number) {
    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === (codigo || '').toUpperCase());
    if (!sala) return false;
    sala.productoActualId = productoidOrNull(productoId);
    sala.updatedAt = Date.now();
    this.writeAll(salas);
    return true;
  }

  actualizarPuntuacion(codigo: string, nombreJugador: string, delta: number) {
    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === (codigo || '').toUpperCase());
    if (!sala) return false;
    const jugador = sala.jugadores.find(j => j.nombre === nombreJugador);
    if (!jugador) return false;
    jugador.puntuacion = (jugador.puntuacion || 0) + delta;
    sala.updatedAt = Date.now();
    this.writeAll(salas);
    return true;
  }

  async setApuesta(codigo: string, nombreJugador: string, apuesta: number): Promise<boolean> {
    const upCode = (codigo || '').toUpperCase();
    const cleanNombre = nombreJugador.trim();
    const cleanNombreLower = cleanNombre.toLowerCase();
    const cleanApuesta = Number(apuesta);

    // 1. If Firebase available, perform atomic transaction directly on the room
    if (this.useFirebase && this.firebaseDb) {
      let retries = 3;
      while (retries > 0) {
        try {
          const newState = await this.applyTransaction((state) => {
            const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
            const sala = salas.find(s => s.codigo === upCode);
            if (!sala) return null;
            sala.jugadores = Array.isArray(sala.jugadores) ? sala.jugadores : [];
            const jugador = sala.jugadores.find((j: any) => (j.nombre || '').toLowerCase() === cleanNombreLower);
            if (!jugador) return null;
            jugador.apuesta = cleanApuesta;
            sala.updatedAt = Date.now();
            return { salasActivas: salas };
          });

          if (newState) {
            const sala = (newState.salasActivas || []).find(s => s.codigo === upCode);
            const jugador = sala?.jugadores?.find((j: any) => (j.nombre || '').toLowerCase() === cleanNombreLower);
            if (jugador && typeof jugador.apuesta !== 'undefined') {
              return true;
            }
          }
        } catch (e) {
          console.warn('[SalaService] Error en setApuesta transaction, reintentando...', e);
        }
        retries--;
        if (retries > 0) {
          await new Promise(r => setTimeout(r, 60 + Math.random() * 80));
        }
      }
    }

    // 2. fallback: local-only flow
    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala) return false;
    const jugador = sala.jugadores.find(j => j.nombre.toLowerCase() === cleanNombreLower);
    if (!jugador) return false;
    jugador.apuesta = cleanApuesta;
    sala.updatedAt = Date.now();
    this.writeAll(salas);
    return true;
  }

  async calcularPuntuacionesRonda(codigo: string): Promise<{ nombre: string; puntos: number; delta: number; apuesta?: number }[] | null> {
    const upCode = (codigo || '').toUpperCase();
    // If Firebase available, perform atomic transaction so scores/history/lastResults update atomically
    if (this.useFirebase && this.firebaseDb) {
      const newState = await this.applyTransaction((state) => {
        const salas = Array.isArray(state.salasActivas) ? state.salasActivas : [];
        const sala = salas.find(s => s.codigo === upCode);
        if (!sala) return null;
        const precioReal = Number(sala.productoActual?.precio ?? sala.productoActual?.price ?? sala.productoActual?.unit_price);
        if (!precioReal || isNaN(precioReal)) return null;

        const jugadoresConApuesta = (sala.jugadores || []).map((j: any) => ({ nombre: j.nombre, apuesta: Number(j.apuesta ?? NaN), puntuacion: j.puntuacion || 0 })).filter((j: any) => !isNaN(j.apuesta));
        if (jugadoresConApuesta.length === 0) {
          // still update timestamps
          sala.updatedAt = Date.now();
          return { salasActivas: salas };
        }
        const resultados = jugadoresConApuesta.map((j: any) => ({ nombre: j.nombre, delta: Math.abs(j.apuesta - precioReal), apuesta: j.apuesta }));
        resultados.sort((a: any, b: any) => a.delta - b.delta);
        const puntosPorPos = [10, 7, 5];
        const asignaciones: any[] = [];
        let idx = 0;
        while (idx < resultados.length) {
          const currentDelta = resultados[idx].delta;
          let j = idx + 1;
          while (j < resultados.length && resultados[j].delta === currentDelta) j++;
          const basePuntos = idx < puntosPorPos.length ? puntosPorPos[idx] : 3;
          for (let k = idx; k < j; k++) {
            const apuestaVal = resultados[k].apuesta;
            const exactBonus = (typeof apuestaVal === 'number' && apuestaVal === precioReal) ? 5 : 0;
            const puntos = basePuntos + exactBonus;
            asignaciones.push({ nombre: resultados[k].nombre, puntos, delta: resultados[k].delta, apuesta: resultados[k].apuesta });
            const jugador = sala.jugadores.find((p: any) => p.nombre === resultados[k].nombre);
            if (jugador) jugador.puntuacion = (jugador.puntuacion || 0) + puntos;
          }
          idx = j;
        }
        if (!sala.historialRondas) sala.historialRondas = [];
        sala.historialRondas.push({ ronda: sala.rondaActual ?? 0, producto: sala.productoActual ? { ...sala.productoActual } : undefined, resultados: asignaciones.map(a => ({ nombre: a.nombre, puntos: a.puntos, delta: a.delta, apuesta: a.apuesta })), ts: Date.now() });
        sala.lastResults = { ts: Date.now(), price: precioReal, results: asignaciones.map(a => ({ nombre: a.nombre, puntos: a.puntos, delta: a.delta, apuesta: a.apuesta })) };
        sala.updatedAt = Date.now();
        return { salasActivas: salas };
      });
      if (!newState) return null;
      const sala = (newState.salasActivas || []).find(s => s.codigo === upCode);
      return sala?.lastResults?.results || [];
    }
    // fallback local flow
    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala) return null;
    const precioReal = Number(sala.productoActual?.precio ?? sala.productoActual?.price ?? sala.productoActual?.unit_price);
    if (!precioReal || isNaN(precioReal)) return null;
    const jugadoresConApuesta = sala.jugadores.map(j => ({ nombre: j.nombre, apuesta: Number(j.apuesta ?? NaN), puntuacion: j.puntuacion || 0 })).filter(j => !isNaN(j.apuesta));
    if (jugadoresConApuesta.length === 0) return [];
    const resultados = jugadoresConApuesta.map(j => ({ nombre: j.nombre, delta: Math.abs(j.apuesta - precioReal), apuesta: j.apuesta }));
    resultados.sort((a, b) => a.delta - b.delta);
    const puntosPorPos = [10, 7, 5];
    const asignaciones: { nombre: string; puntos: number; delta: number; apuesta?: number }[] = [];
    let idx = 0;
    while (idx < resultados.length) {
      const currentDelta = resultados[idx].delta;
      let j = idx + 1;
      while (j < resultados.length && resultados[j].delta === currentDelta) j++;
      const basePuntos = idx < puntosPorPos.length ? puntosPorPos[idx] : 3;
      for (let k = idx; k < j; k++) {
        const apuestaVal = resultados[k].apuesta;
        const exactBonus = (typeof apuestaVal === 'number' && apuestaVal === precioReal) ? 5 : 0;
        const puntos = basePuntos + exactBonus;
        asignaciones.push({ nombre: resultados[k].nombre, puntos, delta: resultados[k].delta, apuesta: resultados[k].apuesta });
        const jugador = sala.jugadores.find(p => p.nombre === resultados[k].nombre);
        if (jugador) jugador.puntuacion = (jugador.puntuacion || 0) + puntos;
      }
      idx = j;
    }
    if (!sala.historialRondas) sala.historialRondas = [];
    sala.historialRondas.push({ ronda: sala.rondaActual ?? 0, producto: sala.productoActual ? { ...sala.productoActual } : undefined, resultados: asignaciones.map(a => ({ nombre: a.nombre, puntos: a.puntos, delta: a.delta, apuesta: a.apuesta })), ts: Date.now() });
    sala.lastResults = { ts: Date.now(), price: precioReal, results: asignaciones.map(a => ({ nombre: a.nombre, puntos: a.puntos, delta: a.delta, apuesta: a.apuesta })) };
    sala.updatedAt = Date.now();
    this.writeAll(salas);
    return asignaciones;
  }

  clearApuestas(codigo: string) {
    const upCode = (codigo || '').toUpperCase();
    if (this.useFirebase && this.firebaseDb) {
      this.applyTransaction((state) => {
        const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
        const sala = salas.find(s => s.codigo === upCode);
        if (!sala) return null;
        if (Array.isArray(sala.jugadores)) {
          sala.jugadores.forEach(j => { delete j.apuesta; });
        }
        sala.updatedAt = Date.now();
        return { salasActivas: salas };
      });
    }

    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala) return false;
    sala.jugadores.forEach(j => delete j.apuesta);
    sala.updatedAt = Date.now();
    this.writeAll(salas);
    return true;
  }

  // elimina lastResults del estado para que el modal deje de mostrarse en todos los clientes
  clearLastResults(codigo: string) {
    const upCode = (codigo || '').toUpperCase();
    if (this.useFirebase && this.firebaseDb) {
      this.applyTransaction((state) => {
        const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
        const sala = salas.find(s => s.codigo === upCode);
        if (!sala) return null;
        sala.lastResults = null;
        sala.updatedAt = Date.now();
        return { salasActivas: salas };
      });
    }

    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala) return false;
    sala.lastResults = null;
    sala.updatedAt = Date.now();
    this.writeAll(salas);
    return true;
  }

  avanzarRonda(codigo: string) {
    const upCode = (codigo || '').toUpperCase();
    if (this.useFirebase && this.firebaseDb) {
      this.applyTransaction((state) => {
        const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
        const sala = salas.find(s => s.codigo === upCode);
        if (!sala) return null;
        sala.rondaActual = (sala.rondaActual || 0) + 1;
        if ((sala.rondaActual || 0) >= (sala.rondasTotales || 10)) sala.estado = 'finalizada';
        if (Array.isArray(sala.jugadores)) {
          sala.jugadores.forEach(j => { delete j.apuesta; });
        }
        sala.lastResults = null;
        sala.updatedAt = Date.now();
        return { salasActivas: salas };
      });
    }

    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala) return false;
    sala.rondaActual = (sala.rondaActual || 0) + 1;
    if ((sala.rondaActual || 0) >= (sala.rondasTotales || 10)) sala.estado = 'finalizada';
    if (Array.isArray(sala.jugadores)) {
      sala.jugadores.forEach(j => { delete j.apuesta; });
    }
    sala.lastResults = null;
    sala.updatedAt = Date.now();
    this.writeAll(salas);
    return true;
  }

  // ==========================================
  // GESTIÓN DE EQUIPOS EN VIVO (Admin)
  // ==========================================
  agregarEquipoASala(codigo: string, nombreEquipo: string): boolean {
    const upCode = (codigo || '').toUpperCase();
    const cleanNombre = (nombreEquipo || '').trim();
    if (!cleanNombre) return false;

    const mutator = (s: Sala) => {
      s.equipos = Array.isArray(s.equipos) ? s.equipos : [];
      const id = 'eq_' + Math.random().toString(36).slice(2, 7);
      s.equipos.push({ id, nombre: cleanNombre });
      s.updatedAt = Date.now();
    };

    if (this.useFirebase && this.firebaseDb) {
      this.applyTransaction((state) => {
        const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
        const sala = salas.find(s => s.codigo === upCode);
        if (!sala) return null;
        mutator(sala);
        return { salasActivas: salas };
      });
    }

    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala) return false;
    mutator(sala);
    this.writeAll(salas);
    return true;
  }

  eliminarEquipoDeSala(codigo: string, equipoId: string): boolean {
    const upCode = (codigo || '').toUpperCase();
    const mutator = (s: Sala): boolean => {
      if (!Array.isArray(s.equipos)) return false;
      // No permitir si hay jugadores asignados a ese equipo
      const hasPlayers = (s.jugadores || []).some(j => j.equipoId === equipoId);
      if (hasPlayers) return false;
      const idx = s.equipos.findIndex(e => e.id === equipoId);
      if (idx === -1) return false;
      s.equipos.splice(idx, 1);
      s.updatedAt = Date.now();
      return true;
    };

    if (this.useFirebase && this.firebaseDb) {
      this.applyTransaction((state) => {
        const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
        const sala = salas.find(s => s.codigo === upCode);
        if (!sala) return null;
        const ok = mutator(sala);
        return ok ? { salasActivas: salas } : null;
      });
    }

    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala) return false;
    const ok = mutator(sala);
    if (ok) this.writeAll(salas);
    return ok;
  }

  // ==========================================
  // JUEGO: LA PALABRA MÁS LARGA (Cifras y Letras)
  // ==========================================

  async iniciarRondaPalabras(codigo: string, letras: string[], tiempoSegundos = 45, modoPuntuacion: ModoPuntuacionPalabras = 'por_letras', dificultad: DificultadPalabras = 'facil') {
    const upCode = (codigo || '').toUpperCase();
    const now = Date.now();
    const tiempoFin = now + (tiempoSegundos * 1000);

    const nuevoEstado: EstadoPalabraMasLarga = {
      fase: 'jugando',
      letras: letras.map(l => l.toUpperCase()),
      numLetras: letras.length,
      tiempoLimite: tiempoSegundos,
      tiempoFin,
      dificultad,
      palabrasAportadas: [],
      selecciones: {},
      modoPuntuacion
    };

    if (this.useFirebase && this.firebaseDb) {
      await this.applyTransaction((state) => {
        const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
        const sala = salas.find(s => s.codigo === upCode);
        if (!sala) return null;
        sala.estadoPalabras = nuevoEstado;
        sala.updatedAt = Date.now();
        return { salasActivas: salas };
      });
    }

    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala) return false;
    sala.estadoPalabras = nuevoEstado;
    sala.updatedAt = Date.now();
    this.writeAll(salas);
    return true;
  }

  actualizarConfigPalabras(codigo: string, config: { dificultad: DificultadPalabras; numLetras: number; tiempoSegundos: number }) {
    const upCode = (codigo || '').toUpperCase();
    const mutator = (s: Sala) => {
      if (!s.estadoPalabras) {
        s.estadoPalabras = {
          fase: 'esperando',
          letras: [],
          numLetras: config.numLetras,
          tiempoLimite: config.tiempoSegundos,
          dificultad: config.dificultad,
          palabrasAportadas: [],
          selecciones: {},
          modoPuntuacion: 'por_letras'
        };
      } else {
        // Preservar la fase actual si ya estaba jugando/seleccion/etc.
        s.estadoPalabras.dificultad = config.dificultad;
        s.estadoPalabras.numLetras = config.numLetras;
        s.estadoPalabras.tiempoLimite = config.tiempoSegundos;
      }
      s.updatedAt = Date.now();
    };

    if (this.useFirebase && this.firebaseDb) {
      this.applyTransaction((state) => {
        const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
        const sala = salas.find(s => s.codigo === upCode);
        if (!sala) return null;
        mutator(sala);
        return { salasActivas: salas };
      });
    }

    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala) return false;
    mutator(sala);
    this.writeAll(salas);
    return true;
  }

  cambiarModoPuntuacionPalabras(codigo: string, modo: ModoPuntuacionPalabras) {
    const upCode = (codigo || '').toUpperCase();
    if (this.useFirebase && this.firebaseDb) {
      this.applyTransaction((state) => {
        const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
        const sala = salas.find(s => s.codigo === upCode);
        if (!sala || !sala.estadoPalabras) return null;
        sala.estadoPalabras.modoPuntuacion = modo;
        sala.updatedAt = Date.now();
        return { salasActivas: salas };
      });
    }

    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala || !sala.estadoPalabras) return false;
    sala.estadoPalabras.modoPuntuacion = modo;
    sala.updatedAt = Date.now();
    this.writeAll(salas);
    return true;
  }

  async pasarAFaseSeleccionPalabras(codigo: string) {
    const upCode = (codigo || '').toUpperCase();
    if (this.useFirebase && this.firebaseDb) {
      this.applyTransaction((state) => {
        const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
        const sala = salas.find(s => s.codigo === upCode);
        if (!sala || !sala.estadoPalabras) return null;
        if (sala.estadoPalabras.fase === 'jugando') {
          sala.estadoPalabras.fase = 'seleccion';
          sala.updatedAt = Date.now();
        }
        return { salasActivas: salas };
      });
    }

    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala || !sala.estadoPalabras) return false;
    if (sala.estadoPalabras.fase === 'jugando') {
      sala.estadoPalabras.fase = 'seleccion';
      sala.updatedAt = Date.now();
      this.writeAll(salas);
    }
    return true;
  }

  async enviarPalabraJugador(codigo: string, jugadorNombre: string, equipoId: string | undefined, palabra: string): Promise<boolean> {
    const upCode = (codigo || '').toUpperCase();
    const cleanPalabra = (palabra || '').trim().toUpperCase();
    if (!cleanPalabra) return false;

    const mutator = (sala: Sala): boolean => {
      if (!sala.estadoPalabras || (sala.estadoPalabras.fase !== 'jugando' && sala.estadoPalabras.fase !== 'esperando')) return false;
      if (!Array.isArray(sala.estadoPalabras.palabrasAportadas)) {
        sala.estadoPalabras.palabrasAportadas = [];
      }
      const yaExiste = sala.estadoPalabras.palabrasAportadas.some(
        p => p.palabra === cleanPalabra && p.jugador.toLowerCase() === jugadorNombre.toLowerCase()
      );
      if (yaExiste) return false;

      sala.estadoPalabras.palabrasAportadas.push({
        jugador: jugadorNombre,
        equipoId: equipoId || null,  // Firebase rechaza undefined, usar null
        palabra: cleanPalabra,
        longitud: cleanPalabra.length,
        ts: Date.now()
      });
      sala.updatedAt = Date.now();
      return true;
    };

    if (this.useFirebase && this.firebaseDb) {
      const res = await this.applyTransaction((state) => {
        const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
        const sala = salas.find(s => s.codigo === upCode);
        if (!sala) return null;
        const ok = mutator(sala);
        return ok ? { salasActivas: salas } : null;
      });
      return !!res;
    }

    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala) return false;
    const ok = mutator(sala);
    if (ok) this.writeAll(salas);
    return ok;
  }

  async seleccionarPalabraEquipo(codigo: string, claveGrupo: string, nombreEquipo: string, palabra: string, seleccionador: string): Promise<boolean> {
    const upCode = (codigo || '').toUpperCase();
    const cleanPalabra = (palabra || '').trim().toUpperCase();

    const mutator = (sala: Sala): boolean => {
      if (!sala.estadoPalabras) return false;
      if (!sala.estadoPalabras.selecciones) sala.estadoPalabras.selecciones = {};

      sala.estadoPalabras.selecciones[claveGrupo] = {
        equipoId: claveGrupo,
        nombreEquipo,
        palabra: cleanPalabra,
        longitud: cleanPalabra.length,
        seleccionadaPor: seleccionador,
        descartada: false
      };

      // Si todos los grupos esperados ya tienen selección, pasar automáticamente a revelación
      const gruposEsperados = sala.modoJuego === 'individual'
        ? (sala.jugadores || []).map(j => j.nombre)
        : (sala.equipos || []).map(e => e.id);

      const todasListas = gruposEsperados.length > 0 && gruposEsperados.every(gId => !!sala.estadoPalabras?.selecciones[gId]);
      if (todasListas) {
        sala.estadoPalabras.fase = 'revelacion';
      }

      sala.updatedAt = Date.now();
      return true;
    };

    if (this.useFirebase && this.firebaseDb) {
      const res = await this.applyTransaction((state) => {
        const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
        const sala = salas.find(s => s.codigo === upCode);
        if (!sala) return null;
        const ok = mutator(sala);
        return ok ? { salasActivas: salas } : null;
      });
      return !!res;
    }

    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala) return false;
    const ok = mutator(sala);
    if (ok) this.writeAll(salas);
    return ok;
  }

  toggleDescartePalabraAdmin(codigo: string, claveGrupo: string): boolean {
    const upCode = (codigo || '').toUpperCase();
    const mutator = (sala: Sala): boolean => {
      if (!sala.estadoPalabras?.selecciones?.[claveGrupo]) return false;
      const cur = sala.estadoPalabras.selecciones[claveGrupo];
      cur.descartada = !cur.descartada;
      sala.updatedAt = Date.now();
      return true;
    };

    if (this.useFirebase && this.firebaseDb) {
      this.applyTransaction((state) => {
        const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
        const sala = salas.find(s => s.codigo === upCode);
        if (!sala) return null;
        const ok = mutator(sala);
        return ok ? { salasActivas: salas } : null;
      });
    }

    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala) return false;
    const ok = mutator(sala);
    if (ok) this.writeAll(salas);
    return ok;
  }

  async pasarARevelacionManual(codigo: string): Promise<boolean> {
    const upCode = (codigo || '').toUpperCase();
    if (this.useFirebase && this.firebaseDb) {
      this.applyTransaction((state) => {
        const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
        const sala = salas.find(s => s.codigo === upCode);
        if (!sala || !sala.estadoPalabras) return null;
        sala.estadoPalabras.fase = 'revelacion';
        sala.updatedAt = Date.now();
        return { salasActivas: salas };
      });
    }

    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala || !sala.estadoPalabras) return false;
    sala.estadoPalabras.fase = 'revelacion';
    sala.updatedAt = Date.now();
    this.writeAll(salas);
    return true;
  }

  async entregarPuntosPalabras(codigo: string): Promise<{ ganadores: string[]; puntos: number } | null> {
    const upCode = (codigo || '').toUpperCase();

    const calcular = (sala: Sala): { ganadores: string[]; puntos: number } | null => {
      if (!sala.estadoPalabras || !sala.estadoPalabras.selecciones) return null;
      const seleccionesValidas = Object.entries(sala.estadoPalabras.selecciones)
        .map(([id, s]) => ({ id, ...s }))
        .filter(s => !s.descartada && s.palabra && s.longitud > 0);

      if (seleccionesValidas.length === 0) {
        // Todas descartadas o nadie eligió
        return { ganadores: [], puntos: 0 };
      }

      // Ordenar por longitud descendente para conocer a los ganadores de la ronda
      seleccionesValidas.sort((a, b) => b.longitud - a.longitud);
      const maxLen = seleccionesValidas[0].longitud;
      const ganadoresEmpatados = seleccionesValidas.filter(s => s.longitud === maxLen);

      const modo = sala.estadoPalabras.modoPuntuacion || 'por_letras';

      // Asignar puntos a cada grupo/jugador con palabra válida (no invalidada)
      // En modo 'por_letras', cada equipo/jugador suma el número de letras de su palabra válida.
      // En modo 'por_ganar', solo el/los ganadores reciben 10 puntos (o sus letras).
      if (sala.modoJuego === 'individual') {
        seleccionesValidas.forEach(sel => {
          const pts = modo === 'por_letras' ? sel.longitud : (sel.longitud === maxLen ? 10 : 0);
          if (pts > 0) {
            const j = sala.jugadores.find(jug => jug.nombre === sel.id);
            if (j) j.puntuacion = (j.puntuacion || 0) + pts;
          }
        });
      } else {
        // Sumar puntos a todos los jugadores que pertenezcan a los equipos con palabras válidas
        seleccionesValidas.forEach(sel => {
          const pts = modo === 'por_letras' ? sel.longitud : (sel.longitud === maxLen ? 10 : 0);
          if (pts > 0) {
            sala.jugadores.forEach(j => {
              if (j.equipoId && j.equipoId === sel.id) {
                j.puntuacion = (j.puntuacion || 0) + pts;
              }
            });
          }
        });
      }

      sala.updatedAt = Date.now();
      return {
        ganadores: ganadoresEmpatados.map(g => g.nombreEquipo || g.id),
        puntos: modo === 'por_letras' ? maxLen : 10
      };
    };

    if (this.useFirebase && this.firebaseDb) {
      this.applyTransaction((state) => {
        const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
        const sala = salas.find(s => s.codigo === upCode);
        if (!sala) return null;
        calcular(sala);
        return { salasActivas: salas };
      });
    }

    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala) return null;
    const res = calcular(sala);
    this.writeAll(salas);
    return res;
  }

  // ==========================================
  // JUEGO: LA SUBASTA DE RESPUESTAS
  // ==========================================

  /** Clave normalizada para deduplicar respuestas (sin tildes, minúsculas, espacios colapsados). */
  claveRespuesta(texto: string): string {
    return (texto || '').trim().replace(/\s+/g, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  /** Aplica una mutación a la sala: transacción en Firebase o escritura local. Devuelve si se aplicó. */
  /** Aplica una mutación a la sala con reintentos: si Firebase no la confirma por choques con otros jugadores, se repite tras una espera aleatoria. */
  private async mutarSala(codigo: string, mutator: (sala: Sala) => boolean): Promise<boolean> {
    for (let intento = 0; intento < 4; intento++) {
      if (await this.mutarSalaUnaVez(codigo, mutator)) return true;
      await new Promise(r => setTimeout(r, 150 + Math.random() * 400 * (intento + 1)));
    }
    return false;
  }

  /** URL HTTP del servidor de sincronización (la misma que el WebSocket, con http). */
  private urlServidorHttp(): string {
    const host = (typeof window !== 'undefined' && window.location) ? window.location.hostname : 'localhost';
    const ws = String((window as any).__env?.WS_URL || `ws://${host}:3001`);
    return ws.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:');
  }

  /**
   * Antes de escribir, trae el estado más reciente del servidor. El servidor guarda la sala entera:
   * si se escribe con una copia vieja, se pisan los cambios de los demás (por ejemplo, puntos de Ubicaciones).
   */
  /** Envía el estado al servidor por HTTP cuando no hay WebSocket abierto (si no, el cambio solo quedaría en local). */
  private enviarPorHttp(salas: Sala[]): void {
    try {
      fetch(`${this.urlServidorHttp()}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: this.clientId, state: { salasActivas: salas } })
      }).catch(() => { /* sin servidor */ });
    } catch (e) {
      // sin servidor
    }
  }

  /** true si el servidor ya ha respondido en esta sesión (si cae, la copia local puede estar vieja). */
  private servidorRespondio = false;

  /**
   * Devuelve false cuando el servidor ya respondió antes y ahora no contesta: en ese caso no se escribe
   * con una copia vieja (por ejemplo, un móvil que vuelve de segundo plano). Sin servidor desde el principio, sigue en local.
   */
  private async sincronizarAntesDeEscribir(): Promise<boolean> {
    if (this.useFirebase || !this.useWebsocket) return true;
    try {
      const controlador = new AbortController();
      const temporizador = setTimeout(() => controlador.abort(), 1500);
      const res = await fetch(`${this.urlServidorHttp()}/state`, { signal: controlador.signal });
      clearTimeout(temporizador);
      if (!res.ok) return !this.servidorRespondio;
      const estado: any = await res.json();
      this.servidorRespondio = true;
      if (estado && Array.isArray(estado.salasActivas)) {
        this.guardarLocal(estado.salasActivas);
      }
      return true;
    } catch (e) {
      return !this.servidorRespondio;
    }
  }

  private async mutarSalaUnaVez(codigo: string, mutator: (sala: Sala) => boolean): Promise<boolean> {
    if (!(await this.sincronizarAntesDeEscribir())) return false;
    const upCode = (codigo || '').toUpperCase();
    if (this.useFirebase && this.firebaseDb) {
      let aplicado = false;
      await this.applyTransaction((state) => {
        const salas = Array.isArray(state?.salasActivas) ? state.salasActivas : [];
        const sala = salas.find(s => s.codigo === upCode);
        if (!sala) return null;
        aplicado = mutator(sala);
        return aplicado ? { salasActivas: salas } : null;
      });
      return aplicado;
    }
    const salas = this.readAll();
    const sala = salas.find(s => s.codigo === upCode);
    if (!sala) return false;
    const ok = mutator(sala);
    if (ok) this.writeAll(salas);
    return ok;
  }

  async iniciarRondaSubasta(
    codigo: string,
    cat: { id: string; categoria: string; descripcion?: string },
    tiempoSegundos: number,
    dificultad: DificultadPalabras,
    categoriasUsadas: string[]
  ): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      sala.estadoSubasta = {
        fase: 'respondiendo',
        dificultad,
        categoriaId: cat.id,
        categoria: cat.categoria,
        descripcion: cat.descripcion || null,
        tiempoLimite: tiempoSegundos,
        tiempoFin: Date.now() + tiempoSegundos * 1000,
        puntosPorRespuesta: dificultad === 'dificil' ? 2 : 1,
        puntosEntregados: false,
        categoriasUsadas,
        respuestasAportadas: [],
        selecciones: {}
      };
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Descarta la categoría actual sin contar como usada, y carga una nueva con el tiempo reiniciado. */
  async descartarCategoriaSubasta(
    codigo: string,
    cat: { id: string; categoria: string; descripcion?: string },
    tiempoSegundos: number,
    dificultad: DificultadPalabras,
    categoriasUsadas: string[]  // NO incluye la actual (que se rechaza)
  ): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = sala.estadoSubasta;
      if (!est || est.fase !== 'esperando') return false;
      // Recargar con nueva categoría, reiniciando tiempo y respuestas
      est.fase = 'esperando';  // Mantener en esperando
      est.categoriaId = cat.id;
      est.categoria = cat.categoria;
      est.descripcion = cat.descripcion || null;
      est.tiempoFin = undefined;  // Reiniciar tiempo
      est.respuestasAportadas = [];
      est.selecciones = {};
      est.puntosEntregados = false;
      est.categoriasUsadas = categoriasUsadas;  // Sin la anterior
      sala.updatedAt = Date.now();
      return true;
    });
  }

  actualizarConfigSubasta(codigo: string, config: { dificultad: DificultadPalabras; tiempoSegundos: number }): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      if (!sala.estadoSubasta) {
        sala.estadoSubasta = {
          fase: 'esperando',
          dificultad: config.dificultad,
          tiempoLimite: config.tiempoSegundos,
          puntosPorRespuesta: config.dificultad === 'dificil' ? 2 : 1
        };
      } else {
        sala.estadoSubasta.dificultad = config.dificultad;
        sala.estadoSubasta.tiempoLimite = config.tiempoSegundos;
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

  async enviarRespuestaSubasta(codigo: string, jugador: string, equipoId: string | undefined, texto: string): Promise<boolean> {
    const clave = this.claveRespuesta(texto);
    if (!clave) return false;
    return this.mutarSala(codigo, (sala) => {
      const est = sala.estadoSubasta;
      if (!est || est.fase !== 'respondiendo') return false;
      est.respuestasAportadas = est.respuestasAportadas || [];
      const repetida = est.respuestasAportadas.some(
        r => r.clave === clave && r.jugador.toLowerCase() === jugador.toLowerCase()
      );
      if (repetida) return false;
      est.respuestasAportadas.push({
        jugador,
        equipoId: equipoId || null,
        respuesta: texto.trim().replace(/\s+/g, ' '),
        clave,
        ts: Date.now()
      });
      sala.updatedAt = Date.now();
      return true;
    });
  }

  async pasarASeleccionSubasta(codigo: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = sala.estadoSubasta;
      if (!est || est.fase !== 'respondiendo') return false;
      est.fase = 'seleccion';
      sala.updatedAt = Date.now();
      return true;
    });
  }

  async pasarARevelacionSubasta(codigo: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = sala.estadoSubasta;
      if (!est || (est.fase !== 'respondiendo' && est.fase !== 'seleccion')) return false;
      est.fase = 'revelacion';
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Añade o quita una respuesta de la selección del grupo (mientras no esté confirmada). */
  async toggleEleccionSubasta(codigo: string, grupoId: string, nombreGrupo: string, texto: string, usuario: string): Promise<boolean> {
    const clave = this.claveRespuesta(texto);
    if (!clave) return false;
    return this.mutarSala(codigo, (sala) => {
      const est = sala.estadoSubasta;
      if (!est || est.fase !== 'seleccion') return false;
      est.selecciones = est.selecciones || {};
      const sel = est.selecciones[grupoId] || {
        grupoId, nombreGrupo, elegidas: [], invalidas: [], confirmada: false, seleccionadaPor: usuario
      };
      if (sel.confirmada) return false;
      sel.elegidas = sel.elegidas || [];
      const idx = sel.elegidas.findIndex(e => e.clave === clave);
      if (idx >= 0) sel.elegidas.splice(idx, 1);
      else sel.elegidas.push({ clave, texto: texto.trim().replace(/\s+/g, ' ') });
      sel.seleccionadaPor = usuario;
      est.selecciones[grupoId] = sel;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** El grupo da por cerrada su selección. Cuando todos confirman, pasa a revelación. */
  async confirmarSeleccionSubasta(codigo: string, grupoId: string, nombreGrupo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = sala.estadoSubasta;
      if (!est || est.fase !== 'seleccion') return false;
      est.selecciones = est.selecciones || {};
      const sel = est.selecciones[grupoId] || {
        grupoId, nombreGrupo, elegidas: [], invalidas: [], confirmada: false, seleccionadaPor: usuario
      };
      sel.confirmada = true;
      sel.seleccionadaPor = usuario;
      est.selecciones[grupoId] = sel;

      const gruposEsperados = sala.modoJuego === 'individual'
        ? (sala.jugadores || []).map(j => j.nombre)
        : (sala.equipos || []).map(e => e.id);
      const sels = est.selecciones;
      const todosConfirmados = gruposEsperados.length > 0 && gruposEsperados.every(g => !!sels[g]?.confirmada);
      if (todosConfirmados) est.fase = 'revelacion';

      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Árbitro: marca o desmarca una respuesta presentada como inválida. */
  async toggleInvalidaSubasta(codigo: string, grupoId: string, clave: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = sala.estadoSubasta;
      if (!est || est.puntosEntregados) return false;
      const sel = est.selecciones?.[grupoId];
      if (!sel) return false;
      sel.invalidas = sel.invalidas || [];
      const idx = sel.invalidas.indexOf(clave);
      if (idx >= 0) sel.invalidas.splice(idx, 1);
      else sel.invalidas.push(clave);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Suma puntos: 1 (o 2 en difícil) por cada respuesta válida presentada. Solo una vez por ronda. */
  async entregarPuntosSubasta(codigo: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = sala.estadoSubasta;
      if (!est || est.puntosEntregados) return false;
      const pts = est.puntosPorRespuesta || 1;

      Object.values(est.selecciones || {}).forEach(sel => {
        const invalidas = new Set(sel.invalidas || []);
        const validas = (sel.elegidas || []).filter(e => !invalidas.has(e.clave)).length;
        const total = validas * pts;
        if (total <= 0) return;

        if (sala.modoJuego === 'individual') {
          const j = sala.jugadores.find(x => x.nombre === sel.grupoId);
          if (j) j.puntuacion = (j.puntuacion || 0) + total;
        } else {
          sala.jugadores.forEach(j => {
            if (j.equipoId && j.equipoId === sel.grupoId) j.puntuacion = (j.puntuacion || 0) + total;
          });
        }
      });

      est.puntosEntregados = true;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  // ==========================================
  // JUEGO: EL CÓDIGO SECRETO (2 equipos + capitanes)
  // ==========================================

  private estadoCodigoInicial(palabrasUsadas: string[]): EstadoCodigoSecreto {
    return {
      fase: 'esperando',
      casillas: [],
      equipoInicialId: '',
      turnoEquipoId: '',
      capitanes: {},
      pista: null,
      palabrasUsadas,
      ganadorEquipoId: null,
      motivoFin: null
    };
  }

  /** Garantiza que el estado existe con sus campos. Firebase elimina arrays, objetos y nulls vacíos. */
  private asegurarEstadoCodigo(sala: Sala): EstadoCodigoSecreto {
    if (!sala.estadoCodigoSecreto) sala.estadoCodigoSecreto = this.estadoCodigoInicial([]);
    const est = sala.estadoCodigoSecreto;
    est.casillas = est.casillas || [];
    est.capitanes = est.capitanes || {};
    est.palabrasUsadas = est.palabrasUsadas || [];
    return est;
  }

  private idsEquiposCodigo(sala: Sala): string[] {
    return (sala.equipos || []).slice(0, 2).map(e => e.id);
  }

  private barajar<T>(lista: T[]): T[] {
    const a = [...lista];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /** Devuelve el equipo que ya ha descubierto todas sus casillas, o null. */
  private comprobarGanadorCodigo(est: EstadoCodigoSecreto, equipos: string[]): string | null {
    for (const id of equipos) {
      const restantes = est.casillas.filter(c => c.bando === id && !c.descubierta).length;
      if (restantes === 0) return id;
    }
    return null;
  }

  private terminarCodigo(est: EstadoCodigoSecreto, ganadorId: string, motivo: 'todas_descubiertas' | 'negra'): void {
    est.fase = 'terminado';
    est.ganadorEquipoId = ganadorId;
    est.motivoFin = motivo;
    est.pista = null;
  }

  private pasarTurnoCodigo(est: EstadoCodigoSecreto, nuevoEquipoId: string): void {
    est.turnoEquipoId = nuevoEquipoId;
    est.pista = null;
  }

  /** Admin: asigna el capitán de cada equipo. Solo antes de empezar la partida. */
  async asignarCapitanesCodigo(codigo: string, capitanes: Record<string, string>): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoCodigo(sala);
      if (est.fase !== 'esperando') return false;
      const equipos = this.idsEquiposCodigo(sala);
      if (equipos.length !== 2) return false;
      const limpio: Record<string, string> = {};
      equipos.forEach(id => { if (capitanes[id]) limpio[id] = capitanes[id]; });
      est.capitanes = limpio;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Admin: arranca la partida con 25 palabras aleatorias que no se hayan usado antes en esta sala. */
  async iniciarPartidaCodigo(codigo: string, catalogo: { id: string; palabra: string }[]): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoCodigo(sala);
      const equipos = this.idsEquiposCodigo(sala);
      if (est.fase !== 'esperando' || equipos.length !== 2) return false;
      if (!equipos.every(id => !!est.capitanes[id])) return false;

      const usadas = new Set(est.palabrasUsadas);
      const pool = this.barajar(catalogo.filter(p => !usadas.has(p.id)));
      if (pool.length < 25) return false;
      const elegidas = pool.slice(0, 25);

      // Equipo inicial: 9 casillas. El otro: 8. Además 7 neutras y 1 negra.
      const inicial = equipos[Math.floor(Math.random() * 2)];
      const otro = equipos.find(id => id !== inicial) as string;
      const bandos: string[] = [
        ...Array(9).fill(inicial),
        ...Array(8).fill(otro),
        ...Array(7).fill('neutra'),
        'negra'
      ];
      const bandosBarajados = this.barajar(bandos);

      est.casillas = elegidas.map((p, i) => ({
        idPalabra: p.id,
        palabra: p.palabra,
        bando: bandosBarajados[i],
        descubierta: false
      }));
      est.equipoInicialId = inicial;
      est.turnoEquipoId = inicial;
      est.pista = null;
      est.ganadorEquipoId = null;
      est.motivoFin = null;
      est.palabrasUsadas = [...est.palabrasUsadas, ...elegidas.map(p => p.id)];
      est.fase = 'jugando';
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Capitán del equipo en turno: da la pista (palabra y número). */
  async darPistaCodigo(codigo: string, usuario: string, texto: string, numero: number): Promise<boolean> {
    const limpio = (texto || '').trim().replace(/\s+/g, ' ');
    if (!limpio || numero < 0 || numero > 9) return false;
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoCodigo(sala);
      if (est.fase !== 'jugando' || est.pista) return false;
      if (est.capitanes[est.turnoEquipoId] !== usuario) return false;
      est.pista = {
        texto: limpio,
        numero,
        intentosRestantes: Math.max(1, numero),
        equipoId: est.turnoEquipoId
      };
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Miembro del equipo en turno (no capitán) toca una casilla. */
  async tocarCasillaCodigo(codigo: string, usuario: string, idPalabra: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoCodigo(sala);
      if (est.fase !== 'jugando' || !est.pista) return false;
      const equipoTurno = est.turnoEquipoId;
      const jugador = sala.jugadores.find(j => j.nombre.toLowerCase() === usuario.toLowerCase());
      if (!jugador || jugador.equipoId !== equipoTurno) return false;
      if (Object.values(est.capitanes).includes(usuario)) return false;
      const casilla = est.casillas.find(c => c.idPalabra === idPalabra);
      if (!casilla || casilla.descubierta) return false;

      casilla.descubierta = true;
      est.pista.intentosRestantes -= 1;
      const equipos = this.idsEquiposCodigo(sala);
      const otro = equipos.find(id => id !== equipoTurno) as string;

      if (casilla.bando === 'negra') {
        this.terminarCodigo(est, otro, 'negra');
      } else {
        const ganadorPorCartas = this.comprobarGanadorCodigo(est, equipos);
        if (ganadorPorCartas) {
          this.terminarCodigo(est, ganadorPorCartas, 'todas_descubiertas');
        } else if (casilla.bando !== equipoTurno || est.pista.intentosRestantes <= 0) {
          this.pasarTurnoCodigo(est, otro);
        }
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

  // ====================================================================
  // JUEGO: MINIJUEGOS POR EQUIPOS
  // ====================================================================

  private estadoInicialMinijuegos(): EstadoMinijuegos {
    return {
      fase: 'esperando', ronda: 1, totalRondas: 5, tiempoTurnoSeg: SEG_TURNO_DEFAULT, tiposRonda: [], equiposOrden: [],
      capitanes: {}, turno: null, resultados: [], puntos: {}, aciertosTotales: {}, ganadorEquipoId: null
    };
  }

  private asegurarEstadoMinijuegos(sala: Sala): EstadoMinijuegos {
    if (!sala.estadoMinijuegos) sala.estadoMinijuegos = this.estadoInicialMinijuegos();
    const est = sala.estadoMinijuegos;
    est.capitanes = est.capitanes || {};
    est.tiposRonda = est.tiposRonda || [];
    est.equiposOrden = est.equiposOrden || [];
    est.resultados = est.resultados || [];
    est.puntos = est.puntos || {};
    est.aciertosTotales = est.aciertosTotales || {};
    est.tiempoTurnoSeg = est.tiempoTurnoSeg || SEG_TURNO_DEFAULT;
    (est as any).usoBancos = (est as any).usoBancos || {};
    (est as any).usoSeq = (est as any).usoSeq || 0;
    return est;
  }

  private miembrosDeEquipo(sala: Sala, equipoId: string): string[] {
    return sala.jugadores.filter(j => j.equipoId === equipoId).map(j => j.nombre);
  }

  private ayudantesDe(sala: Sala, est: EstadoMinijuegos, equipoId: string): number {
    const capitan = est.capitanes[equipoId];
    // Si el capitán es el único del equipo, él recibe todas las pistas
    return Math.max(1, this.miembrosDeEquipo(sala, equipoId).filter(n => n !== capitan).length);
  }

  /** Contador de salidas por banco: cuántas veces ha salido cada elemento y en qué orden. Vive en la sala y no se reinicia al empezar otra partida. */
  private usoDe(est: EstadoMinijuegos): Record<string, Record<string, { n: number; u: number }>> {
    (est as any).usoBancos = (est as any).usoBancos || {};
    return (est as any).usoBancos;
  }

  /** Clave segura para Firebase (no admite . # $ [ ] /). */
  private claveUso(id: any): string {
    return String(id).replace(/[.#$\[\]\/]/g, '_');
  }

  /** Devuelve cuándo salió por última vez un elemento del banco (0 = nunca). Se pasa a los generadores. */
  private usoFn(est: EstadoMinijuegos, banco: string): (id: string) => number {
    return (id: string) => this.usoDe(est)[banco]?.[this.claveUso(id)]?.u || 0;
  }

  /** Suma una salida al contador del elemento y lo marca como el más reciente. */
  private registrarUso(est: EstadoMinijuegos, banco: string, id: any): void {
    if (id === undefined || id === null || id === '') return;
    const U = this.usoDe(est);
    const b = (U[banco] = U[banco] || {});
    const clave = this.claveUso(id);
    (est as any).usoSeq = ((est as any).usoSeq || 0) + 1;
    const previo = b[clave];
    b[clave] = { n: (previo?.n || 0) + 1, u: (est as any).usoSeq };
  }

  /** Registra en el contador todo lo que ha salido en un puzle. */
  private registrarPuzleUso(est: EstadoMinijuegos, tipo: string, p: any): void {
    if (tipo === 'palabra') this.registrarUso(est, 'palabra', p.solucion);
    else if (tipo === 'linea' || tipo === 'ranking') (p.estadoInicial?.ids || []).forEach((id: string) => this.registrarUso(est, tipo, id));
    else if (tipo === 'dibujo' || tipo === 'mimica' || tipo === 'vof') this.registrarUso(est, tipo, p.panel?.id);
  }

  /** Crea el turno simultáneo de La Palabra Más Larga con la configuración que eligió el admin. */
  private crearTurnoPalabras(sala: Sala, est: EstadoMinijuegos): void {
    const cfg = (est as any).palabrasCfg || { rondas: 3, tiempoSeg: 45, numLetras: 10, dificultad: 'facil' };
    const ahora = Date.now();
    est.turno = {
      equipoId: 'todos', ronda: est.ronda, tipo: 'palabras', nivel: 1, panel: {}, pistas: [], solucion: null,
      aciertos: 0, errores: 0, inicioMs: ahora, finMs: Number.MAX_SAFE_INTEGER, iniciado: false,
      palabras: {
        ronda: 1, total: cfg.rondas, numLetras: cfg.numLetras, dificultad: cfg.dificultad, tiempoSeg: cfg.tiempoSeg,
        letras: generarLetrasPalabras(cfg.numLetras, cfg.dificultad), tiempoFin: ahora + cfg.tiempoSeg * 1000,
        fase: 'jugando', aportes: [], selecciones: {}, ganadas: {}
      }
    } as any;
  }

  private abrirTurnoMinijuego(sala: Sala, est: EstadoMinijuegos, equipoId: string): void {
    // Dibújalo: no se crea el turno del siguiente equipo mientras la validación no esté confirmada
    const anterior: any = est.turno;
    if (anterior && (anterior.tipo === 'dibujo' || anterior.tipo === 'mimica') && anterior.validando && !anterior.validado) return;
    const tipo: TipoMinijuego = est.tiposRonda[est.ronda - 1];
    // Verdadero o falso: una ronda global contiene N minirondas (cada una, una pregunta por equipo)
    if (tipo === 'vof' && !(est as any).vofCiclo) (est as any).vofCiclo = { interna: 1, total: Math.max(1, Number((est as any).vofCfg?.rondas) || 3), jugoEnRonda: [], acum: {} };
    if (tipo === 'palabras') { this.crearTurnoPalabras(sala, est); return; }
    if (tipo === 'subasta') { this.crearTurnoSubasta(sala, est); return; }
    if (tipo === 'precio') { this.crearTurnoPrecio(sala, est); return; }
    if (tipo === 'ubicaciones') { this.crearTurnoUbicaciones(sala, est); return; }
    const p = generarPuzle(tipo, 1, this.ayudantesDe(sala, est, equipoId), this.usoFn(est, tipo), tipo === 'linea' ? ((est as any).lineaCfg?.eventos || []) : tipo === 'ranking' ? ((est as any).rankingCfg?.banco || []) : tipo === 'vof' ? ((est as any).vofCfg?.banco || []) : tipo === 'mimica' ? ((est as any).mimicaCfg?.banco || []) : tipo === 'dibujo' ? ((est as any).dibujoCfg?.banco || []) : ((est as any).palabrasCfg?.catalogo || []));
    this.registrarPuzleUso(est, tipo, p);
    const ahora = Date.now();
    est.turno = {
      equipoId, ronda: est.ronda, tipo, nivel: 1, panel: p.panel, pistas: p.pistas, solucion: p.solucion,
      aciertos: 0, errores: 0, inicioMs: ahora, finMs: Number.MAX_SAFE_INTEGER, iniciado: false
    };
    if (p.estadoInicial !== undefined) est.turno.estadoJ = JSON.stringify(p.estadoInicial);
    if (tipo === 'vof') {
      const V = (est as any).vofCiclo;
      (est.turno as any).interna = V.interna;
      (est.turno as any).internas = V.total;
    }
  }

  /** Tras un acierto, sustituye el puzle por otro del siguiente nivel. */
  private siguientePuzleMinijuego(sala: Sala, est: EstadoMinijuegos): void {
    const t = est.turno!;
    const p = generarPuzle(t.tipo, t.nivel + 1, this.ayudantesDe(sala, est, t.equipoId), this.usoFn(est, t.tipo), t.tipo === 'linea' ? ((est as any).lineaCfg?.eventos || []) : t.tipo === 'ranking' ? ((est as any).rankingCfg?.banco || []) : t.tipo === 'mimica' ? ((est as any).mimicaCfg?.banco || []) : t.tipo === 'dibujo' ? ((est as any).dibujoCfg?.banco || []) : ((est as any).palabrasCfg?.catalogo || []));
    this.registrarPuzleUso(est, t.tipo, p);
    t.nivel += 1;
    t.panel = p.panel;
    t.pistas = p.pistas;
    t.solucion = p.solucion;
    (t as any).puzzleId = ((t as any).puzzleId || 0) + 1;
    delete (t as any).revelado;
    delete (t as any).escritura;
    t.recorrido = [];
    if (p.estadoInicial !== undefined) t.estadoJ = JSON.stringify(this.conTiempo(p.estadoInicial));
    else delete t.estadoJ;
  }

  private cerrarTurnoMinijuego(sala: Sala, est: EstadoMinijuegos): void {
    const t = est.turno!;
    // Dibújalo: no se cierra el turno hasta que el capitán rival valide los aciertos pendientes
    if (((t as any).tipo === 'dibujo' || (t as any).tipo === 'mimica') && !(t as any).validado) return;
    // El turno de palabras se cierra con su propio flujo (cerrarMinijuegoPalabras)
    if ((t as any).tipo === 'palabras' || (t as any).tipo === 'subasta' || (t as any).tipo === 'precio' || (t as any).tipo === 'ubicaciones') return;
    // Verdadero o falso: los turnos de sus minirondas se gestionan en su propio bloque
    if ((t as any).tipo === 'vof') { this.cerrarTurnoVof(sala, est); return; }
    est.resultados.push({ ronda: t.ronda, equipoId: t.equipoId, tipo: t.tipo, aciertos: t.aciertos, errores: t.errores });
    est.aciertosTotales[t.equipoId] = (est.aciertosTotales[t.equipoId] || 0) + t.aciertos;

    const equipos = est.equiposOrden;
    const delaRonda = est.resultados.filter(r => r.ronda === est.ronda);
    const pendiente = equipos.find(e => !delaRonda.some(r => r.equipoId === e));
    if (pendiente) {
      this.abrirTurnoMinijuego(sala, est, pendiente);
      return;
    }

    // Ronda completa: gana el equipo con más aciertos; si empatan, el de menos errores
    if (equipos.length === 1) {
      if (delaRonda[0].aciertos >= 1) est.puntos[equipos[0]] = (est.puntos[equipos[0]] || 0) + 1;
    } else {
      const [a, b] = [...delaRonda].sort((x, y) => (y.aciertos - x.aciertos) || (x.errores - y.errores));
      if (a.aciertos !== b.aciertos || a.errores !== b.errores) {
        est.puntos[a.equipoId] = (est.puntos[a.equipoId] || 0) + 1;
      } else {
        // Empate total en aciertos y errores: ambos equipos suman punto
        est.puntos[b.equipoId] = (est.puntos[b.equipoId] || 0) + 1;
      }
    }

    if (est.ronda >= est.totalRondas) {
      est.fase = 'terminado';
      est.turno = null;
      this.determinarGanadorMinijuegos(est);
      return;
    }
    est.ronda += 1;
    // Empieza el equipo que no empezó la ronda anterior
    this.abrirTurnoMinijuego(sala, est, equipos[(est.ronda - 1) % equipos.length]);
  }

  /** Verdadero o falso: cada turno suma a su equipo; cuando han jugado todos los equipos en la minironda, pasa a la siguiente. Al completar las N minirondas se cierra la ronda global (un punto al mejor equipo). */
  private cerrarTurnoVof(sala: Sala, est: EstadoMinijuegos): void {
    const t: any = est.turno!;
    const V: any = (est as any).vofCiclo || { interna: 1, total: 1 };
    // Firebase elimina los objetos y listas vacíos: se restauran aquí
    V.jugoEnRonda = V.jugoEnRonda || [];
    V.acum = V.acum || {};
    V.acum[t.equipoId] = V.acum[t.equipoId] || { aciertos: 0, errores: 0 };
    V.acum[t.equipoId].aciertos += t.aciertos;
    V.acum[t.equipoId].errores += t.errores;
    est.aciertosTotales[t.equipoId] = (est.aciertosTotales[t.equipoId] || 0) + t.aciertos;
    V.jugoEnRonda = [...(V.jugoEnRonda || []), t.equipoId];
    (est as any).vofCiclo = V;
    const equipos = est.equiposOrden;
    const pendiente = equipos.find(e => !V.jugoEnRonda.includes(e));
    if (pendiente) { this.abrirTurnoMinijuego(sala, est, pendiente); return; }
    if (V.interna < V.total) {
      V.interna += 1;
      V.jugoEnRonda = [];
      (est as any).vofCiclo = V;
      this.abrirTurnoMinijuego(sala, est, equipos[0]);
      return;
    }
    // Bloque completo: se registra y suma el punto de la ronda global
    const resumen = equipos.map(e => ({ equipoId: e, aciertos: V.acum[e]?.aciertos || 0, errores: V.acum[e]?.errores || 0 }));
    resumen.forEach(r => est.resultados.push({ ronda: est.ronda, equipoId: r.equipoId, tipo: 'vof' as any, aciertos: r.aciertos, errores: r.errores }));
    const [a, b] = [...resumen].sort((x, y) => (y.aciertos - x.aciertos) || (x.errores - y.errores));
    console.log('[VoF] cierre de bloque ' + JSON.stringify({ resumen, puntosAntes: est.puntos }));
    if (equipos.length === 1) {
      if (a.aciertos >= 1) est.puntos[a.equipoId] = (est.puntos[a.equipoId] || 0) + 1;
    } else if (a.aciertos !== b.aciertos || a.errores !== b.errores) {
      est.puntos[a.equipoId] = (est.puntos[a.equipoId] || 0) + 1;
    } else {
      // Empate total en aciertos y errores: ambos equipos suman punto
      est.puntos[b.equipoId] = (est.puntos[b.equipoId] || 0) + 1;
    }
    delete (est as any).vofCiclo;
    est.turno = null;
    if (est.ronda >= est.totalRondas) {
      est.fase = 'terminado';
      this.determinarGanadorMinijuegos(est);
      return;
    }
    est.ronda += 1;
    this.abrirTurnoMinijuego(sala, est, equipos[(est.ronda - 1) % equipos.length]);
  }

  /** Aciertos de cada equipo en la ronda global en curso: turnos ya cerrados más el turno o bloque abierto. Solo informativo; no toca puntos ni el total. */
  aciertosRondaMinijuegos(est: EstadoMinijuegos): Record<string, number> {
    const res: Record<string, number> = {};
    (est.equiposOrden || []).forEach(e => { res[e] = 0; });
    (est.resultados || []).filter(r => r.ronda === est.ronda).forEach(r => { res[r.equipoId] = (res[r.equipoId] || 0) + (r.aciertos || 0); });
    const t: any = est.turno;
    if (t && t.equipoId !== 'todos') {
      // Verdadero o falso: los turnos cerrados del bloque están en su acumulador hasta que el bloque termina
      if (t.tipo === 'vof') {
        Object.entries((est as any).vofCiclo?.acum || {}).forEach(([e, a]: [string, any]) => { res[e] = (res[e] || 0) + (a.aciertos || 0); });
      }
      res[t.equipoId] = (res[t.equipoId] || 0) + (t.aciertos || 0);
    }
    return res;
  }

  private determinarGanadorMinijuegos(est: EstadoMinijuegos): void {
    const equipos = est.equiposOrden;
    const maxPuntos = Math.max(0, ...equipos.map(e => est.puntos[e] || 0));
    const empatados = equipos.filter(e => (est.puntos[e] || 0) === maxPuntos);
    if (empatados.length === 1) {
      est.ganadorEquipoId = empatados[0];
      return;
    }
    const [x, y] = [...empatados].sort((a, b) => (est.aciertosTotales[b] || 0) - (est.aciertosTotales[a] || 0));
    est.ganadorEquipoId = (est.aciertosTotales[x] || 0) === (est.aciertosTotales[y] || 0) ? null : x;
  }

  async asignarCapitanesMinijuegos(codigo: string, capitanes: Record<string, string>): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      if (est.fase !== 'esperando') return false;
      est.capitanes = { ...capitanes };
      sala.updatedAt = Date.now();
      return true;
    });
  }

  async iniciarMinijuegos(codigo: string, capitanes: Record<string, string>, tiempoSeg: number, juegos: TipoMinijuego[], mostrarMeta = false, configPalabras?: { rondas: number; tiempoSeg: number; numLetras: number; dificultad: string; catalogo?: string[] }, configSubasta?: { rondas: number; tiempoSeg: number; dificultad: string; catalogo: { id: string; categoria: string; descripcion: string }[] }, configPrecio?: { rondas: number; tiempoSeg: number; productos: any[] }, penalizacionSimonSeg = 5, eventosLinea: any[] = [], bancoDibujo: any[] = [], bancoRanking: any[] = [], bancoMimica: any[] = [], bancoVof: any[] = [], rondasVof = 3): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      if (est.fase !== 'esperando') return false;
      const equipos = (sala.equipos || []).filter(eq => this.miembrosDeEquipo(sala, eq.id).length > 0).map(eq => eq.id);
      // Cada equipo necesita un capitán que sea miembro de ese equipo
      const valido = equipos.length > 0 && ((juegos || []).every(j => j === 'palabras' || j === 'subasta' || j === 'precio') || equipos.every(id =>
        !!capitanes[id] && this.miembrosDeEquipo(sala, id).includes(capitanes[id])));
      if (!valido) return false;
      est.capitanes = { ...capitanes };
      est.equiposOrden = equipos;
      est.tiempoTurnoSeg = Math.min(300, Math.max(15, Math.round(tiempoSeg || SEG_TURNO_DEFAULT)));
      (est as any).mostrarMetaAyudantes = !!mostrarMeta;
      (est as any).penalizacionSimonMs = Math.round(Math.min(30, Math.max(0, Number(penalizacionSimonSeg) || 0)) * 1000);
      (est as any).lineaCfg = { eventos: eventosLinea };
      (est as any).rankingCfg = { banco: bancoRanking };
      (est as any).dibujoCfg = { banco: bancoDibujo };
      (est as any).mimicaCfg = { banco: bancoMimica };
      (est as any).vofCfg = { banco: bancoVof, rondas: Math.min(20, Math.max(1, Math.round(Number(rondasVof)) || 3)) };
      (est as any).juegosElegidos = [...juegos];
      (est as any).palabrasCfg = configPalabras || (est as any).palabrasCfg || { rondas: 3, tiempoSeg: 45, numLetras: 10, dificultad: 'facil' };
      (est as any).subastaCfg = configSubasta || (est as any).subastaCfg || { rondas: 3, tiempoSeg: 45, dificultad: 'facil', catalogo: [] };
      (est as any).precioCfg = configPrecio || (est as any).precioCfg || { rondas: 3, tiempoSeg: 45, productos: [] };
      const elegidos = (juegos || []).filter(j => TIPOS_MINIJUEGO.includes(j));
      if (elegidos.length === 0) return false;
      est.tiposRonda = this.tiposParaRondas(elegidos, est.totalRondas);
      est.puntos = {};
      est.aciertosTotales = {};
      equipos.forEach(id => { est.puntos[id] = 0; est.aciertosTotales[id] = 0; });
      est.resultados = [];
      est.ronda = 1;
      est.ganadorEquipoId = null;
      est.fase = 'jugando';
      this.abrirTurnoMinijuego(sala, est, equipos[0]);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Verdadero o falso: el capitán responde la afirmación. Se revela la respuesta y suma 1 punto si acierta. */
  async responderVofMinijuego(codigo: string, usuario: string, verdadero: boolean): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || t.tipo !== 'vof') return false;
      if (est.capitanes[t.equipoId] !== usuario) return false;
      const previo = t.estadoJ ? JSON.parse(t.estadoJ) : null;
      if (previo?.resuelto) return false;
      const acierto = verdadero === (t.solucion === true);
      if (acierto) t.aciertos += 1; else t.errores += 1;
      t.estadoJ = JSON.stringify({ resuelto: true, eleccion: verdadero, acierto });
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Verdadero o falso: el capitán (o el admin) pasa al siguiente equipo. El admin puede saltarla sin resolver. */
  async avanzarVofMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (est.fase !== 'jugando' || !t || !t.iniciado || t.tipo !== 'vof') return false;
      if (est.capitanes[t.equipoId] !== usuario && !esAdmin) return false;
      const resuelto = !!(t.estadoJ && JSON.parse(t.estadoJ).resuelto);
      if (!resuelto && !esAdmin) return false;
      this.cerrarTurnoMinijuego(sala, est);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Las rondas salen de los juegos marcados. Con 5 o más marcados no se repite ninguno; con menos, se repiten sin dos seguidos cuando se puede. */
  private tiposParaRondas(elegidos: TipoMinijuego[], rondas: number): TipoMinijuego[] {
    if (elegidos.length >= rondas) return barajar(elegidos).slice(0, rondas);
    const res: TipoMinijuego[] = [...barajar(elegidos)];
    while (res.length < rondas) {
      const ultimo = res[res.length - 1];
      const candidatos = elegidos.length > 1 ? elegidos.filter(t => t !== ultimo) : elegidos;
      res.push(barajar(candidatos)[0]);
    }
    return res.slice(0, rondas);
  }

  /** Cuenta cuándo un jugador sale del navegador durante un turno de minijuego: pestaña oculta o ventana sin foco. Solo es indicativo. */
  async registrarSalidaMinijuego(codigo: string, usuario: string, tipo: 'pestana' | 'ventana'): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      if (est.fase !== 'jugando' || !est.turno || !est.turno.iniciado) return false;
      const salidas: Record<string, { pestana: number; ventana: number }> = { ...((est as any).salidas || {}) };
      const actual = salidas[usuario] || { pestana: 0, ventana: 0 };
      salidas[usuario] = { ...actual, [tipo]: actual[tipo] + 1 };
      (est as any).salidas = salidas;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Línea de tiempo: el capitán cambia de sitio un evento (dir -1 sube, 1 baja). */
  async moverLineaMinijuego(codigo: string, usuario: string, idx: number, dir: number): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || !t.estadoJ || t.tipo !== 'linea') return false;
      if (Date.now() >= t.finMs) {
        this.cerrarTurnoMinijuego(sala, est);
        sala.updatedAt = Date.now();
        return true;
      }
      if (est.capitanes[t.equipoId] !== usuario) return false;
      const e = JSON.parse(t.estadoJ);
      if (e.resuelto) return false;
      const j = idx + dir;
      if (j < 0 || j >= e.items.length) return false;
      [e.items[idx], e.items[j]] = [e.items[j], e.items[idx]];
      e.estado = null;
      t.estadoJ = JSON.stringify(e);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Dibújalo: el capitán añade un trazo del dibujo (se ve en todas las pantallas). */
  async anadirTrazoDibujo(codigo: string, usuario: string, trazo: { c: string; g?: number; p: number[][] }): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t: any = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || t.tipo !== 'dibujo' || t.validando) return false;
      if (est.capitanes[t.equipoId] !== usuario) return false;
      if (!trazo || typeof trazo.c !== 'string' || !Array.isArray(trazo.p) || trazo.p.length < 2 || trazo.p.length > 300) return false;
      t.panel.trazos = [...(t.panel.trazos || []), trazo].slice(-400);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Dibújalo: el capitán rival (o el admin) marca o desmarca una frase. Se guarda en la partida para que todos lo vean. */
  async marcarValidacionDibujo(codigo: string, usuario: string, idx: number, valor: boolean): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t: any = est.turno;
      if (est.fase !== 'jugando' || !t || (t.tipo !== 'dibujo' && t.tipo !== 'mimica') || !t.validando || t.validado) return false;
      const rival = Object.keys(est.capitanes).find(e => e !== t.equipoId);
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!(rival && est.capitanes[rival] === usuario) && !esAdmin) return false;
      const lista: any[] = t.reclamadas || [];
      if (idx < 0 || idx >= lista.length) return false;
      lista[idx] = { ...lista[idx], valida: !!valor };
      t.reclamadas = [...lista];
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Dibújalo: pasa a validación. Se listan todas las frases del turno: las acertadas (marcadas) y la que estaba en pantalla (sin marcar). */
  private iniciarValidacionDibujo(t: any): void {
    t.reclamadas = [...(t.reclamadas || []), { categoria: String(t.panel?.categoria || ''), texto: String(t.solucion || ''), acertada: false }];
    t.validando = true;
  }

  /** Dibújalo: el admin termina el tiempo del turno. Si hay aciertos pendientes, pasan a validación; si no, el turno se cierra. */
  async terminarTiempoDibujoAdmin(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t: any = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || (t.tipo !== 'dibujo' && t.tipo !== 'mimica') || t.validando) return false;
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!esAdmin) return false;
      t.finMs = Math.min(t.finMs, Date.now());
      this.iniciarValidacionDibujo(t);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Dibújalo: el capitán deshace el último trazo. */
  async deshacerTrazoDibujo(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t: any = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || t.tipo !== 'dibujo' || t.validando) return false;
      if (est.capitanes[t.equipoId] !== usuario) return false;
      t.panel.trazos = (t.panel.trazos || []).slice(0, -1);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Dibújalo: el capitán borra el dibujo actual. */
  async limpiarDibujo(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t: any = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || t.tipo !== 'dibujo' || t.validando) return false;
      if (est.capitanes[t.equipoId] !== usuario) return false;
      t.panel.trazos = [];
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Dibújalo: el equipo no lo adivina y se pasa a otra frase. Penalización: -1 punto. */
  async pasarDibujo(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t: any = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || (t.tipo !== 'dibujo' && t.tipo !== 'mimica') || t.validando) return false;
      if (est.capitanes[t.equipoId] !== usuario) return false;
      t.aciertos -= 1;
      this.siguientePuzleMinijuego(sala, est);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Dibújalo: el equipo ha acertado. Queda pendiente de validar por el capitán rival; cambia de frase. */
  async marcarAciertoDibujo(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t: any = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || (t.tipo !== 'dibujo' && t.tipo !== 'mimica') || t.validando) return false;
      if (est.capitanes[t.equipoId] !== usuario) return false;
      if (Date.now() >= t.finMs) return false;
      t.reclamadas = [...(t.reclamadas || []), { categoria: String(t.panel?.categoria || ''), texto: String(t.solucion), acertada: true }];
      this.siguientePuzleMinijuego(sala, est);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Dibújalo: termina el turno. Si hay aciertos pendientes, los valida el capitán rival (o el admin). */
  async terminarDibujo(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t: any = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || (t.tipo !== 'dibujo' && t.tipo !== 'mimica') || t.validando) return false;
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (est.capitanes[t.equipoId] !== usuario && !esAdmin) return false;
      this.iniciarValidacionDibujo(t);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Dibújalo: el capitán rival (o el admin) marca qué aciertos son válidos. +2 por válido. Luego pasa el turno. */
  async validarDibujo(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t: any = est.turno;
      if (est.fase !== 'jugando' || !t || (t.tipo !== 'dibujo' && t.tipo !== 'mimica') || !(t.validando || Date.now() >= t.finMs) || Date.now() < t.finMs + 1500 || t.validado) return false;
      const rival = Object.keys(est.capitanes).find(e => e !== t.equipoId);
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!(rival && est.capitanes[rival] === usuario) && !esAdmin) return false;
      const reclamadas: any[] = t.reclamadas || [];
      const validas = reclamadas.filter(r => (r.valida ?? r.acertada)).length;
      t.aciertos += validas;
      t.validado = true;
      this.cerrarTurnoMinijuego(sala, est);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Línea de tiempo: el admin cierra el turno del equipo si el capitán no puede seguir. La etapa en curso no suma puntos; los ya resueltos se mantienen. */
  async terminarTurnoLineaAdmin(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (est.fase !== 'jugando' || !t || t.tipo !== 'linea' || !esAdmin) return false;
      this.cerrarTurnoMinijuego(sala, est);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Línea de tiempo: arrastrar un evento de una posición a otra (solo el capitán, antes de resolver). */
  async reordenarLineaMinijuego(codigo: string, usuario: string, desde: number, hasta: number): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || !t.estadoJ || t.tipo !== 'linea') return false;
      if (est.capitanes[t.equipoId] !== usuario) return false;
      const e = JSON.parse(t.estadoJ);
      if (e.resuelto) return false;
      if (desde < 0 || hasta < 0 || desde >= e.items.length || hasta >= e.items.length || desde === hasta) return false;
      const [it] = e.items.splice(desde, 1);
      e.items.splice(hasta, 0, it);
      e.estado = null;
      t.estadoJ = JSON.stringify(e);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Línea de tiempo: el capitán resuelve la etapa. Cada evento bien colocado suma 1 punto; se muestran los puntos. */
  async resolverLineaMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || !t.estadoJ || t.tipo !== 'linea') return false;
      if (est.capitanes[t.equipoId] !== usuario) return false;
      const e = JSON.parse(t.estadoJ);
      if (e.resuelto) return false;
      const estado: boolean[] = e.items.map((it: any, i: number) => it.id === e.correctos[i]);
      const aciertos = estado.filter(Boolean).length;
      e.resuelto = true;
      e.estado = estado;
      e.aciertosEtapa = aciertos;
      t.aciertos += aciertos;
      t.estadoJ = JSON.stringify(e);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Línea de tiempo: el capitán pasa a la siguiente etapa (3 -> 4 -> 5 eventos). Tras la 3.ª, termina el turno del equipo. */
  async avanzarLineaMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || !t.estadoJ || t.tipo !== 'linea') return false;
      if (est.capitanes[t.equipoId] !== usuario) return false;
      const e = JSON.parse(t.estadoJ);
      if (!e.resuelto) return false;
      if (t.nivel >= 3) {
        this.cerrarTurnoMinijuego(sala, est);
      } else {
        this.siguientePuzleMinijuego(sala, est);
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Ranking consensuado: solo el capitán mueve un elemento. Los demás ven y debaten en voz alta. */
  async reordenarRankingMinijuego(codigo: string, usuario: string, desde: number, hasta: number): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || !t.estadoJ || t.tipo !== 'ranking') return false;
      if (est.capitanes[t.equipoId] !== usuario) return false;
      const e = JSON.parse(t.estadoJ);
      if (e.resuelto) return false;
      if (desde < 0 || hasta < 0 || desde >= e.items.length || hasta >= e.items.length || desde === hasta) return false;
      const [it] = e.items.splice(desde, 1);
      e.items.splice(hasta, 0, it);
      e.estado = null;
      t.estadoJ = JSON.stringify(e);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Ranking consensuado: solo el capitán resuelve la etapa. Cada elemento bien colocado suma 1 punto. */
  async resolverRankingMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || !t.estadoJ || t.tipo !== 'ranking') return false;
      if (est.capitanes[t.equipoId] !== usuario) return false;
      const e = JSON.parse(t.estadoJ);
      if (e.resuelto) return false;
      const estado: boolean[] = e.items.map((it: any, i: number) => it.id === e.correctos[i]);
      const aciertos = estado.filter(Boolean).length;
      e.resuelto = true;
      e.estado = estado;
      e.aciertosEtapa = aciertos;
      t.aciertos += aciertos;
      t.estadoJ = JSON.stringify(e);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Ranking consensuado: el capitán pasa a la siguiente etapa (3, 4 y 5 elementos). Tras la 3.ª, termina el turno. */
  async avanzarRankingMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || !t.estadoJ || t.tipo !== 'ranking') return false;
      if (est.capitanes[t.equipoId] !== usuario) return false;
      const e = JSON.parse(t.estadoJ);
      if (!e.resuelto) return false;
      if (t.nivel >= 3) {
        this.cerrarTurnoMinijuego(sala, est);
      } else {
        this.siguientePuzleMinijuego(sala, est);
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Ranking consensuado: el admin cierra el turno del equipo. La etapa en curso no suma puntos. */
  async terminarTurnoRankingAdmin(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (est.fase !== 'jugando' || !t || t.tipo !== 'ranking' || !esAdmin) return false;
      this.cerrarTurnoMinijuego(sala, est);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Admin: activa o desactiva los avisos de salida para todos. */
  async setNotificarSalidas(codigo: string, usuario: string, activo: boolean): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!esAdmin) return false;
      const est = this.asegurarEstadoMinijuegos(sala);
      (est as any).notificarSalidas = activo;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Pone a cero los contadores de salidas de todos los jugadores. Solo el admin. */
  async reiniciarSalidasMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!esAdmin) return false;
      const est = this.asegurarEstadoMinijuegos(sala);
      const a0: Record<string, { pestana: number; ventana: number }> = {};
      for (const j of sala.jugadores) a0[j.nombre] = { pestana: 0, ventana: 0 };
      (est as any).salidas = a0;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** El capitán del equipo en turno (o el admin, como respaldo) pulsa Empezar: arranca el reloj del turno. */
  async empezarTurnoMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || t.iniciado) return false;
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (est.capitanes[t.equipoId] !== usuario && !esAdmin) return false;
      t.iniciado = true;
      t.inicioMs = Date.now();
      t.finMs = t.inicioMs + est.tiempoTurnoSeg * 1000;
      if (t.tipo === 'linea' || t.tipo === 'ranking') t.finMs = Number.MAX_SAFE_INTEGER; // línea de tiempo: sin cronómetro
      if (t.tipo === 'ubicaciones') t.finMs = Number.MAX_SAFE_INTEGER; // ubicaciones: sin cronómetro
      if (t.tipo === 'vof') t.finMs = Number.MAX_SAFE_INTEGER; // verdadero o falso: sin cronómetro
      // Palabras, subasta y precio: el reloj de su ronda arranca al pulsar Empezar, no al crearse
      if (t.tipo === 'palabras' && (t as any).palabras) (t as any).palabras.tiempoFin = t.inicioMs + (t as any).palabras.tiempoSeg * 1000;
      if (t.tipo === 'subasta' && (t as any).subasta) (t as any).subasta.tiempoFin = t.inicioMs + (t as any).subasta.tiempoSeg * 1000;
      if (t.tipo === 'precio' && (t as any).precio) (t as any).precio.tiempoFin = t.inicioMs + (t as any).precio.tiempoSeg * 1000;
      if (t.tipo === 'reactor' && t.estadoJ) {
        const st = JSON.parse(t.estadoJ);
        if (st.t0 === null) { st.t0 = t.inicioMs; t.estadoJ = JSON.stringify(st); }
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Un ayudante gira uno de SUS controles del reactor. El capitán no toca controles. */
  async accionControlMinijuego(codigo: string, usuario: string, controlId: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || !t.estadoJ || t.tipo !== 'reactor') return false;
      if (Date.now() >= t.finMs) {
        this.cerrarTurnoMinijuego(sala, est);
        sala.updatedAt = Date.now();
        return true;
      }
      const capitan = est.capitanes[t.equipoId];
      const ayudantes = this.miembrosDeEquipo(sala, t.equipoId).filter(nombre => nombre !== capitan);
      const duenos = ayudantes.length ? ayudantes : [capitan];
      const owner = duenos.indexOf(usuario);
      if (owner < 0) return false;
      const res = aplicarControlReactor(JSON.parse(t.estadoJ), controlId, owner, Date.now());
      if (!res.ok) return false;
      t.estadoJ = JSON.stringify(res.estado);
      if (res.completado) {
        t.aciertos += 1;
        this.siguientePuzleMinijuego(sala, est);
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Solo en el reactor: las alertas aparecen respecto al momento en que empieza cada puzle. */
  private conTiempo(estado: any): any {
    return estado && estado.t0 === null ? { ...estado, t0: Date.now() } : estado;
  }

  /** Un compañero mueve el control que tiene en este momento (eje X, eje Y o potencia) del puntero láser. */
  async accionPunteroMinijuego(codigo: string, usuario: string, mov: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || !t.estadoJ || t.tipo !== 'puntero') return false;
      if (Date.now() >= t.finMs) {
        this.cerrarTurnoMinijuego(sala, est);
        sala.updatedAt = Date.now();
        return true;
      }
      const capitan = est.capitanes[t.equipoId];
      const ayudantes = this.miembrosDeEquipo(sala, t.equipoId).filter(nombre => nombre !== capitan);
      const duenos = ayudantes.length ? ayudantes : [capitan];
      const owner = duenos.indexOf(usuario);
      if (owner < 0) return false;
      const res = aplicarAccionPuntero(JSON.parse(t.estadoJ), mov, owner, duenos.length);
      if (!res.ok) return false;
      if (res.completado) {
        // Diana alcanzada: suma acierto, pasa al siguiente puzle y los controles rotan a otras personas
        const rot = (res.estado.rot || 0) + 1;
        t.aciertos += 1;
        this.siguientePuzleMinijuego(sala, est);
        const sig = JSON.parse(t.estadoJ || '{}');
        sig.rot = rot;
        t.estadoJ = JSON.stringify(sig);
      } else {
        t.estadoJ = JSON.stringify(res.estado);
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

/** Un compañero cambia la luz de su semáforo. Cada cambio avanza el tráfico un paso. */
  async accionSemaforoMinijuego(codigo: string, usuario: string, a: number): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || !t.estadoJ || t.tipo !== 'semaforo') return false;
      if (Date.now() >= t.finMs) {
        this.cerrarTurnoMinijuego(sala, est);
        sala.updatedAt = Date.now();
        return true;
      }
      const capitan = est.capitanes[t.equipoId];
      const ayudantes = this.miembrosDeEquipo(sala, t.equipoId).filter(nombre => nombre !== capitan);
      const duenos = ayudantes.length ? ayudantes : [capitan];
      const owner = duenos.indexOf(usuario);
      if (owner < 0) return false;
      const res = aplicarSemaforo(JSON.parse(t.estadoJ), a, owner, duenos.length);
      if (!res.ok) return false;
      if (res.choque) {
        t.errores += 1;
        t.finMs -= PENALIZACION_ERROR_MS;
      }
      if (res.completado) {
        // Ronda terminada: acierto solo si no hubo ningún choque. Los semáforos rotan.
        const rot = (res.estado.rot || 0) + 1;
        if ((res.estado.choques || 0) === 0) t.aciertos += 1;
        this.siguientePuzleMinijuego(sala, est);
        const sig = JSON.parse(t.estadoJ || '{}');
        sig.rot = rot;
        t.estadoJ = JSON.stringify(sig);
      } else {
        t.estadoJ = JSON.stringify(res.estado);
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

/** Un compañero rema con su remo (babor o estribor). Una roca o una orilla bloquea la remada. */
  async accionBarcoMinijuego(codigo: string, usuario: string, lado: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || !t.estadoJ || t.tipo !== 'barco') return false;
      if (Date.now() >= t.finMs) {
        this.cerrarTurnoMinijuego(sala, est);
        sala.updatedAt = Date.now();
        return true;
      }
      const capitan = est.capitanes[t.equipoId];
      const ayudantes = this.miembrosDeEquipo(sala, t.equipoId).filter(nombre => nombre !== capitan);
      const duenos = ayudantes.length ? ayudantes : [capitan];
      const owner = duenos.indexOf(usuario);
      if (owner < 0) return false;
      const res = aplicarBarco(JSON.parse(t.estadoJ), lado, owner, duenos.length);
      if (!res.ok) return false;
      if (res.bloqueo) {
        t.errores += 1;
        t.finMs -= PENALIZACION_ERROR_MS;
      }
      if (res.completado) {
        // Puerto alcanzado: acierto y los remos rotan a otras personas
        const rot = (res.estado.rot || 0) + 1;
        t.aciertos += 1;
        this.siguientePuzleMinijuego(sala, est);
        const sig = JSON.parse(t.estadoJ || '{}');
        sig.rot = rot;
        t.estadoJ = JSON.stringify(sig);
      } else {
        t.estadoJ = JSON.stringify(res.estado);
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

/** Un compañero añade un ingrediente o ajusta un fuego. El plato sale solo cuando está listo. */
  async accionCocinaMinijuego(codigo: string, usuario: string, accion: any): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || !t.estadoJ || t.tipo !== 'cocina') return false;
      if (Date.now() >= t.finMs) {
        this.cerrarTurnoMinijuego(sala, est);
        sala.updatedAt = Date.now();
        return true;
      }
      const capitan = est.capitanes[t.equipoId];
      const ayudantes = this.miembrosDeEquipo(sala, t.equipoId).filter(nombre => nombre !== capitan);
      const duenos = ayudantes.length ? ayudantes : [capitan];
      const owner = duenos.indexOf(usuario);
      if (owner < 0) return false;
      const res = aplicarCocina(JSON.parse(t.estadoJ), accion, owner, duenos.length);
      if (!res.ok) return false;
      if (res.error) {
        t.errores += 1;
        t.finMs -= PENALIZACION_ERROR_MS;
      }
      if (res.completado) {
        // Plato servido en su punto: acierto y se prepara una receta nueva con los controles rotados
        const rot = (res.estado.rot || 0) + 1;
        t.aciertos += 1;
        this.siguientePuzleMinijuego(sala, est);
        const sig = JSON.parse(t.estadoJ || '{}');
        sig.rot = rot;
        t.estadoJ = JSON.stringify(sig);
      } else {
        t.estadoJ = JSON.stringify(res.estado);
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

/** Un compañero mueve su control de la grúa. Un error (chocar con un edificio o soltar fuera) resta 5 segundos. */
  async accionGruaMinijuego(codigo: string, usuario: string, accion: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || !t.estadoJ || t.tipo !== 'grua') return false;
      if (Date.now() >= t.finMs) {
        this.cerrarTurnoMinijuego(sala, est);
        sala.updatedAt = Date.now();
        return true;
      }
      const capitan = est.capitanes[t.equipoId];
      const ayudantes = this.miembrosDeEquipo(sala, t.equipoId).filter(nombre => nombre !== capitan);
      const duenos = ayudantes.length ? ayudantes : [capitan];
      const owner = duenos.indexOf(usuario);
      if (owner < 0) return false;
      const res = aplicarGrua(JSON.parse(t.estadoJ), accion, owner, duenos.length);
      if (!res.ok) return false;
      if (res.error) {
        t.errores += 1;
        t.finMs -= PENALIZACION_ERROR_MS;
      }
      if (res.completado) {
        // Caja entregada: acierto y los controles rotan a otras personas
        const rot = (res.estado.rot || 0) + 1;
        t.aciertos += 1;
        this.siguientePuzleMinijuego(sala, est);
        const sig = JSON.parse(t.estadoJ || '{}');
        sig.rot = rot;
        t.estadoJ = JSON.stringify(sig);
      } else {
        t.estadoJ = JSON.stringify(res.estado);
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

/** El capitán pulsa un botón del módulo. Un fallo resta 5 segundos. */
  async accionQuienVaPrimeroMinijuego(codigo: string, usuario: string, boton: number): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || !t.estadoJ || t.tipo !== 'quien') return false;
      if (Date.now() >= t.finMs) {
        this.cerrarTurnoMinijuego(sala, est);
        sala.updatedAt = Date.now();
        return true;
      }
      if (est.capitanes[t.equipoId] !== usuario) return false;
      const nDuenos = Math.max(1, this.miembrosDeEquipo(sala, t.equipoId).filter(nombre => nombre !== est.capitanes[t.equipoId]).length);
      const res = aplicarQuienVaPrimero(JSON.parse(t.estadoJ), boton);
      if (!res.ok) return false;
      if (res.error) {
        t.errores += 1;
        t.finMs -= PENALIZACION_ERROR_MS;
      }
      if (res.acierto) {
        // Módulo resuelto: acierto, el manual se reparte de otra forma y aparece un módulo nuevo
        const e = res.estado;
        e.rot = (e.rot || 0) + 1;
        const nueva = nuevaEtapaQVP(nDuenos);
        e.etapa = nueva.etapa;
        e.manual1 = nueva.manual1;
        e.manual2 = nueva.manual2;
        e.exito = { t: Date.now(), boton };
        t.aciertos += 1;
        t.estadoJ = JSON.stringify(e);
      } else {
        t.estadoJ = JSON.stringify(res.estado);
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

/** El capitán pulsa un color. Un error resta 5 segundos y reinicia la secuencia. */
  async accionSimonMinijuego(codigo: string, usuario: string, color: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || !t.iniciado || !t.estadoJ || t.tipo !== 'simon') return false;
      if (Date.now() >= t.finMs) {
        this.cerrarTurnoMinijuego(sala, est);
        sala.updatedAt = Date.now();
        return true;
      }
      if (est.capitanes[t.equipoId] !== usuario) return false;
      const previo = JSON.parse(t.estadoJ);
      const nDuenos = Math.max(1, this.miembrosDeEquipo(sala, t.equipoId).filter(nombre => nombre !== est.capitanes[t.equipoId]).length);
      const res = aplicarSimon(previo, color, nDuenos);
      if (!res.ok) return false;
      if (res.error) {
        t.errores += 1;
        t.finMs -= (est as any).penalizacionSimonMs ?? PENALIZACION_ERROR_MS;
      }
      if (res.acierto) {
        // Secuencia completa: módulo nuevo y el reparto de la tabla gira
        res.estado.rot = (previo.rot || 0) + 1;
        t.aciertos += 1;
      }
      t.estadoJ = JSON.stringify(res.estado);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  // ====================================================================
  // MINIJUEGO: LA PALABRA MÁS LARGA (todos los equipos a la vez)
  // Las rondas internas son el juego original; el minijuego suma 1 punto al final.
  // ====================================================================

  private palabrasDe(est: EstadoMinijuegos): any | null {
    const t: any = est.turno;
    if (!t || t.tipo !== 'palabras' || !t.palabras) return null;
    // Firebase elimina las listas y objetos vacíos al guardar: se restauran aquí
    t.palabras.aportes = t.palabras.aportes || {};
    t.palabras.selecciones = t.palabras.selecciones || {};
    t.palabras.ganadas = t.palabras.ganadas || {};
    return t.palabras;
  }

  /** Abre el turno de palabras (todos los equipos juegan a la vez). Solo admin. */
  async abrirTurnoPalabrasMinijuego(codigo: string, usuario: string, rondasPalabras: number, tiempoSeg: number, numLetras: number, dificultad: 'facil' | 'media' | 'dificil'): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!esAdmin || est.fase !== 'jugando') return false;
      const ahora = Date.now();
      const tiempo = Math.min(120, Math.max(15, Math.round(tiempoSeg || 45)));
      const letras = Math.min(16, Math.max(8, Math.round(numLetras || 10)));
      const total = Math.min(10, Math.max(1, Math.round(rondasPalabras || 3)));
      (est as any).palabrasCfg = { rondas: total, tiempoSeg: tiempo, numLetras: letras, dificultad };
      est.turno = {
        equipoId: 'todos', ronda: est.ronda, tipo: 'palabras', nivel: 1, panel: {}, pistas: [], solucion: null,
        aciertos: 0, errores: 0, inicioMs: ahora, finMs: Number.MAX_SAFE_INTEGER, iniciado: false,
        palabras: {
          ronda: 1, total, numLetras: letras, dificultad, tiempoSeg: tiempo,
          letras: generarLetrasPalabras(letras, dificultad), tiempoFin: ahora + tiempo * 1000,
          fase: 'jugando', aportes: [], selecciones: {}, ganadas: {}
        }
      } as any;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Aportaciones de la ronda como lista (sirve tanto si están guardadas como registro como si son lista). */
  private aportesPalabras(P: any): any[] {
    return Object.values(P?.aportes || {});
  }

  /** Una aportación por jugador y palabra: cada jugador escribe solo la suya, sin transacción. */
  private claveAportePalabra(usuario: string, palabra: string): string {
    return `${this.claveJugador(usuario)}__${palabra}`;
  }

  private palabrasPath(upCode: string): string {
    return `${this.firebaseRefPath}/${upCode}/estadoMinijuegos/turno/palabras`;
  }

  async aportarPalabraMinijuego(codigo: string, usuario: string, palabra: string): Promise<boolean> {
    if (!(this.useFirebase && this.firebaseDb)) return this.aportarPalabraSalaLocal(codigo, usuario, palabra);
    const clean = (palabra || '').trim().toUpperCase();
    const upCode = (codigo || '').toUpperCase();
    const local = this.obtenerSalaPorCodigo(upCode);
    if (!local) return false;
    const P = this.palabrasDe(this.asegurarEstadoMinijuegos(local));
    if (!P || P.fase !== 'jugando' || Date.now() >= P.tiempoFin) return false;
    const j = local.jugadores.find(x => x.nombre === usuario);
    if (!j || !j.equipoId) return false;
    if (clean.length < 2 || !validarLetrasPalabras(clean, P.letras)) return false;
    const key = this.claveAportePalabra(usuario, clean);
    if (P.aportes[key]) return false;
    try {
      const databaseMod = await import('firebase/database');
      const ref = (databaseMod as any).ref;
      const update = (databaseMod as any).update;
      await update(ref(this.firebaseDb, `${this.palabrasPath(upCode)}/aportes`), {
        [key]: { jugador: usuario, equipoId: j.equipoId, palabra: clean, longitud: clean.length }
      });
      return true;
    } catch (e) {
      console.warn('[SalaService] aportarPalabra error', e);
      return false;
    }
  }

  /** Cada equipo elige una palabra: su selección se escribe en la clave de su equipo. */
  async seleccionarPalabraPorEquipoMinijuego(codigo: string, usuario: string, palabra: string): Promise<boolean> {
    if (!(this.useFirebase && this.firebaseDb)) return this.seleccionarPalabraSalaLocal(codigo, usuario, palabra);
    const clean = (palabra || '').trim().toUpperCase();
    const upCode = (codigo || '').toUpperCase();
    const local = this.obtenerSalaPorCodigo(upCode);
    if (!local) return false;
    const est = this.asegurarEstadoMinijuegos(local);
    const P = this.palabrasDe(est);
    if (!P || P.fase !== 'seleccion') return false;
    const j = local.jugadores.find(x => x.nombre === usuario);
    if (!j || !j.equipoId) return false;
    if (!this.aportesPalabras(P).some((a: any) => a.palabra === clean && a.equipoId === j.equipoId)) return false;
    try {
      const databaseMod = await import('firebase/database');
      const ref = (databaseMod as any).ref;
      const update = (databaseMod as any).update;
      await update(ref(this.firebaseDb, this.palabrasPath(upCode)), {
        [`selecciones/${j.equipoId}`]: { equipoId: j.equipoId, palabra: clean, longitud: clean.length, seleccionadaPor: usuario, descartada: false }
      });
      // Si todos los equipos han elegido, pasa a revelación (escritura directa, idempotente)
      const todos = est.equiposOrden.every(e => e === j.equipoId || !!P.selecciones[e]);
      if (todos) await update(ref(this.firebaseDb, this.palabrasPath(upCode)), { fase: 'revelacion' });
      return true;
    } catch (e) {
      console.warn('[SalaService] seleccionarPalabra error', e);
      return false;
    }
  }

  /** Quita la selección del equipo del jugador (solo durante la fase de selección). */
  async quitarSeleccionPalabraMinijuego(codigo: string, usuario: string): Promise<boolean> {
    if (!(this.useFirebase && this.firebaseDb)) return this.quitarSeleccionSalaLocal(codigo, usuario);
    const upCode = (codigo || '').toUpperCase();
    const local = this.obtenerSalaPorCodigo(upCode);
    if (!local) return false;
    const P = this.palabrasDe(this.asegurarEstadoMinijuegos(local));
    const j = local.jugadores.find(x => x.nombre === usuario);
    if (!P || P.fase !== 'seleccion' || !j || !j.equipoId || !P.selecciones[j.equipoId]) return false;
    try {
      const databaseMod = await import('firebase/database');
      const ref = (databaseMod as any).ref;
      const update = (databaseMod as any).update;
      await update(ref(this.firebaseDb, this.palabrasPath(upCode)), { [`selecciones/${j.equipoId}`]: null });
      return true;
    } catch (e) {
      console.warn('[SalaService] quitarSeleccion error', e);
      return false;
    }
  }

  /** Pasa a selección cuando se acaba el tiempo (cualquiera) o el admin lo fuerza: escritura directa, idempotente. */
  async pasarASeleccionPalabrasMinijuego(codigo: string, usuario: string): Promise<boolean> {
    if (!(this.useFirebase && this.firebaseDb)) return this.pasarASeleccionSalaLocal(codigo, usuario);
    const upCode = (codigo || '').toUpperCase();
    const local = this.obtenerSalaPorCodigo(upCode);
    if (!local) return false;
    const P = this.palabrasDe(this.asegurarEstadoMinijuegos(local));
    if (!P || P.fase !== 'jugando') return false;
    const esAdmin = !!local.jugadores.find(j => j.nombre === usuario)?.esAdmin;
    if (Date.now() < P.tiempoFin && !esAdmin) return false;
    try {
      const databaseMod = await import('firebase/database');
      const ref = (databaseMod as any).ref;
      const update = (databaseMod as any).update;
      await update(ref(this.firebaseDb, this.palabrasPath(upCode)), { fase: 'seleccion' });
      return true;
    } catch (e) {
      console.warn('[SalaService] pasarASeleccion error', e);
      return false;
    }
  }

  /** Un jugador añade una palabra a su equipo mientras dura la ronda interna. */
  private async aportarPalabraSalaLocal(codigo: string, usuario: string, palabra: string): Promise<boolean> {
    const clean = (palabra || '').trim().toUpperCase();
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const P = this.palabrasDe(est);
      if (!P || P.fase !== 'jugando' || Date.now() >= P.tiempoFin) return false;
      const j = sala.jugadores.find(x => x.nombre === usuario);
      if (!j || !j.equipoId) return false;
      if (clean.length < 2 || !validarLetrasPalabras(clean, P.letras)) return false;
      if (P.aportes.some((a: any) => a.jugador === usuario && a.palabra === clean)) return false;
      P.aportes.push({ jugador: usuario, equipoId: j.equipoId, palabra: clean, longitud: clean.length });
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Pasa a selección cuando se acaba el tiempo (cualquiera lo puede pedir) o el admin lo fuerza. */
  private async pasarASeleccionSalaLocal(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const P = this.palabrasDe(est);
      if (!P || P.fase !== 'jugando') return false;
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (Date.now() < P.tiempoFin && !esAdmin) return false;
      P.fase = 'seleccion';
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Cada equipo elige una de sus palabras aportadas. */
  private async seleccionarPalabraSalaLocal(codigo: string, usuario: string, palabra: string): Promise<boolean> {
    const clean = (palabra || '').trim().toUpperCase();
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const P = this.palabrasDe(est);
      if (!P || P.fase !== 'seleccion') return false;
      const j = sala.jugadores.find(x => x.nombre === usuario);
      if (!j || !j.equipoId) return false;
      const aporte = P.aportes.find((a: any) => a.palabra === clean && a.equipoId === j.equipoId);
      if (!aporte) return false;
      P.selecciones[j.equipoId] = { equipoId: j.equipoId, palabra: clean, longitud: clean.length, seleccionadaPor: usuario, descartada: false };
      if (est.equiposOrden.every(e => !!P.selecciones[e])) P.fase = 'revelacion';
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Quita la palabra elegida por el equipo del jugador (solo durante la selección). */
  private async quitarSeleccionSalaLocal(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const P = this.palabrasDe(est);
      if (!P || P.fase !== 'seleccion') return false;
      const j = sala.jugadores.find(x => x.nombre === usuario);
      if (!j || !j.equipoId || !P.selecciones[j.equipoId]) return false;
      delete P.selecciones[j.equipoId];
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Admin: pasa a revelación (aunque algún equipo no haya elegido). */
  async pasarARevelacionPalabrasMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const P = this.palabrasDe(est);
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!P || !esAdmin || P.fase !== 'seleccion') return false;
      P.fase = 'revelacion';
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Admin: invalida o recupera la palabra de un equipo durante la revelación. */
  async toggleDescartePalabrasMinijuego(codigo: string, usuario: string, equipoId: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const P = this.palabrasDe(est);
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!P || !esAdmin || P.fase !== 'revelacion' || !P.selecciones[equipoId]) return false;
      P.selecciones[equipoId].descartada = !P.selecciones[equipoId].descartada;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Admin: cierra la ronda interna, suma ganadas y pasa a la siguiente (o cierra el minijuego). */
  async avanzarRondaPalabrasMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const P = this.palabrasDe(est);
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!P || !esAdmin || P.fase !== 'revelacion') return false;
      for (const id of ganadoresRondaPalabras(P.selecciones)) {
        P.ganadas[id] = (P.ganadas[id] || 0) + 1;
      }
      if (P.ronda < P.total) {
        const cfg = (est as any).palabrasCfg || { numLetras: P.numLetras, dificultad: P.dificultad, tiempoSeg: P.tiempoSeg };
        P.ronda += 1;
        P.letras = generarLetrasPalabras(cfg.numLetras, cfg.dificultad);
        P.tiempoFin = Date.now() + cfg.tiempoSeg * 1000;
        P.fase = 'jugando';
        P.aportes = [];
        P.selecciones = {};
      } else {
        this.cerrarMinijuegoPalabras(sala, est);
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Cierre del minijuego: 1 punto para el equipo con más rondas internas ganadas; empate, 1 para cada uno. */
  private cerrarMinijuegoPalabras(sala: Sala, est: EstadoMinijuegos): void {
    const P = this.palabrasDe(est);
    const equipos = est.equiposOrden;
    const max = Math.max(0, ...equipos.map(e => (P?.ganadas?.[e] || 0)));
    equipos.forEach(e => {
      const g = P?.ganadas?.[e] || 0;
      est.resultados.push({ ronda: est.ronda, equipoId: e, tipo: 'palabras' as any, aciertos: g, errores: 0 });
      est.aciertosTotales[e] = (est.aciertosTotales[e] || 0) + g;
      if (max > 0 && g === max) est.puntos[e] = (est.puntos[e] || 0) + 1;
    });
    est.turno = null;
    if (est.ronda >= est.totalRondas) {
      est.fase = 'terminado';
      this.determinarGanadorMinijuegos(est);
      return;
    }
    est.ronda += 1;
    this.abrirTurnoMinijuego(sala, est, equipos[(est.ronda - 1) % equipos.length]);
  }

  // ====================================================================
  // MINIJUEGO: LA SUBASTA DE RESPUESTAS (todos los equipos a la vez)
  // Misma mecánica que el juego original. Cada respuesta válida suma 1 (2 en difícil).
  // ====================================================================

  private subastaDe(est: EstadoMinijuegos): any | null {
    const t: any = est.turno;
    if (!t || t.tipo !== 'subasta' || !t.subasta) return null;
    const S = t.subasta;
    S.respuestas = S.respuestas || {};
    S.selecciones = S.selecciones || {};
    S.ganadas = S.ganadas || {};
    S.usadas = S.usadas || [];
    return S;
  }

  private claveSubasta(texto: string): string {
    return (texto || '').trim().replace(/\s+/g, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  /** Elige la categoría que lleva más tiempo sin salir y, si se puede, distinta de `evitar`. Cuenta la salida. */
  private elegirCategoriaSubasta(est: EstadoMinijuegos, evitar?: string): { id: string; categoria: string; descripcion: string } {
    const cat: any[] = (est as any).subastaCfg?.catalogo || [];
    let pool = cat.filter(c => c.id !== evitar);
    if (pool.length === 0) pool = cat;
    if (pool.length === 0) return { id: 'vacio', categoria: '(sin categorías)', descripcion: '' };
    const elegida = masAntiguo(pool, c => c.id, this.usoFn(est, 'subasta'))[0];
    this.registrarUso(est, 'subasta', elegida.id);
    return elegida;
  }

  private crearTurnoSubasta(sala: Sala, est: EstadoMinijuegos): void {
    const cfg = (est as any).subastaCfg || { rondas: 3, tiempoSeg: 45, dificultad: 'facil', catalogo: [] };
    const cat = this.elegirCategoriaSubasta(est);
    const ahora = Date.now();
    const tiempo = cfg.tiempoSeg;
    est.turno = {
      equipoId: 'todos', ronda: est.ronda, tipo: 'subasta', nivel: 1, panel: {}, pistas: [], solucion: null,
      aciertos: 0, errores: 0, inicioMs: ahora, finMs: Number.MAX_SAFE_INTEGER, iniciado: false,
      subasta: {
        ronda: 1, total: cfg.rondas, tiempoSeg: tiempo, dificultad: cfg.dificultad,
        puntosPorRespuesta: cfg.dificultad === 'dificil' ? 2 : 1,
        categoria: cat, usadas: [], tiempoFin: ahora + tiempo * 1000,
        fase: 'respondiendo', respuestas: {}, selecciones: {}, ganadas: {}
      }
    } as any;
  }

  // ====================================================================
  // SUBASTA: escritura directa por clave (cada jugador y cada equipo escribe solo lo suyo)
  // ====================================================================

  private subastaPath(upCode: string): string {
    return `${this.firebaseRefPath}/${upCode}/estadoMinijuegos/turno/subasta`;
  }

  private respuestasSub(S: any): any[] {
    return Object.values(S?.respuestas || {});
  }

  /** Un jugador escribe una respuesta en su propia entrada (sin transacción). */
  async aportarRespuestaSubastaMinijuego(codigo: string, usuario: string, texto: string): Promise<boolean> {
    if (!(this.useFirebase && this.firebaseDb)) return this.aportarRespuestaSalaLocal(codigo, usuario, texto);
    const limpio = (texto || '').trim().replace(/\s+/g, ' ');
    const upCode = (codigo || '').toUpperCase();
    const local = this.obtenerSalaPorCodigo(upCode);
    if (!local) return false;
    const S = this.subastaDe(this.asegurarEstadoMinijuegos(local));
    if (!S || S.fase !== 'respondiendo' || Date.now() >= S.tiempoFin) return false;
    const j = local.jugadores.find(x => x.nombre === usuario);
    if (!j || !j.equipoId || limpio.length < 2) return false;
    const clave = this.claveSubasta(limpio);
    const key = `${this.claveJugador(usuario)}__${this.claveJugador(clave)}`;
    if (S.respuestas[key]) return false;
    try {
      const databaseMod = await import('firebase/database');
      const ref = (databaseMod as any).ref;
      const update = (databaseMod as any).update;
      await update(ref(this.firebaseDb, `${this.subastaPath(upCode)}/respuestas`), {
        [key]: { jugador: usuario, equipoId: j.equipoId, respuesta: limpio, clave }
      });
      return true;
    } catch (e) {
      console.warn('[SalaService] aportarRespuestaSubasta error', e);
      return false;
    }
  }

  /** Pasa a selección cuando se acaba el tiempo (cualquiera) o el admin lo fuerza. */
  async pasarASeleccionSubastaMinijuego(codigo: string, usuario: string): Promise<boolean> {
    if (!(this.useFirebase && this.firebaseDb)) return this.pasarASeleccionSalaLocalSub(codigo, usuario);
    const upCode = (codigo || '').toUpperCase();
    const local = this.obtenerSalaPorCodigo(upCode);
    if (!local) return false;
    const S = this.subastaDe(this.asegurarEstadoMinijuegos(local));
    if (!S || S.fase !== 'respondiendo') return false;
    const esAdmin = !!local.jugadores.find(j => j.nombre === usuario)?.esAdmin;
    if (Date.now() < S.tiempoFin && !esAdmin) return false;
    try {
      const databaseMod = await import('firebase/database');
      const ref = (databaseMod as any).ref;
      const update = (databaseMod as any).update;
      await update(ref(this.firebaseDb, this.subastaPath(upCode)), { fase: 'seleccion' });
      return true;
    } catch (e) {
      console.warn('[SalaService] pasarASeleccionSubasta error', e);
      return false;
    }
  }

  /** Cada equipo marca o desmarca una respuesta: su clave dentro de la selección del equipo. */
  async toggleEleccionSubastaMinijuego(codigo: string, usuario: string, clave: string): Promise<boolean> {
    if (!(this.useFirebase && this.firebaseDb)) return this.toggleEleccionSalaLocal(codigo, usuario, clave);
    const upCode = (codigo || '').toUpperCase();
    const local = this.obtenerSalaPorCodigo(upCode);
    if (!local) return false;
    const S = this.subastaDe(this.asegurarEstadoMinijuegos(local));
    if (!S || S.fase !== 'seleccion') return false;
    const j = local.jugadores.find(x => x.nombre === usuario);
    if (!j || !j.equipoId) return false;
    const sel = S.selecciones[j.equipoId] || {};
    if (sel.confirmada) return false;
    const yaEsta = (Object.values(sel.elegidas || {}) as any[]).some(e => e.clave === clave);
    let valor: any = null;
    if (!yaEsta) {
      const r = this.respuestasSub(S).find((x: any) => x.equipoId === j.equipoId && x.clave === clave);
      if (!r) return false;
      valor = { clave, texto: r.respuesta };
    }
    try {
      const databaseMod = await import('firebase/database');
      const ref = (databaseMod as any).ref;
      const update = (databaseMod as any).update;
      await update(ref(this.firebaseDb, this.subastaPath(upCode)), { [`selecciones/${j.equipoId}/elegidas/${this.claveJugador(clave)}`]: valor });
      return true;
    } catch (e) {
      console.warn('[SalaService] toggleEleccionSubasta error', e);
      return false;
    }
  }

  /** El equipo confirma su selección. Cuando todos confirman, pasa a revelación. */
  async confirmarSeleccionSubastaMinijuego(codigo: string, usuario: string): Promise<boolean> {
    if (!(this.useFirebase && this.firebaseDb)) return this.confirmarSeleccionSalaLocal(codigo, usuario);
    const upCode = (codigo || '').toUpperCase();
    const local = this.obtenerSalaPorCodigo(upCode);
    if (!local) return false;
    const est = this.asegurarEstadoMinijuegos(local);
    const S = this.subastaDe(est);
    if (!S || S.fase !== 'seleccion') return false;
    const j = local.jugadores.find(x => x.nombre === usuario);
    if (!j || !j.equipoId) return false;
    try {
      const databaseMod = await import('firebase/database');
      const ref = (databaseMod as any).ref;
      const update = (databaseMod as any).update;
      await update(ref(this.firebaseDb, this.subastaPath(upCode)), { [`selecciones/${j.equipoId}/confirmada`]: true });
      const todos = est.equiposOrden.every(e => e === j.equipoId || !!S.selecciones[e]?.confirmada);
      if (todos) await update(ref(this.firebaseDb, this.subastaPath(upCode)), { fase: 'revelacion' });
      return true;
    } catch (e) {
      console.warn('[SalaService] confirmarSeleccionSubasta error', e);
      return false;
    }
  }

  /** Admin: pasa a revelación aunque algún equipo no haya confirmado. */
  async pasarARevelacionSubastaMinijuego(codigo: string, usuario: string): Promise<boolean> {
    if (!(this.useFirebase && this.firebaseDb)) return this.pasarARevelacionSalaLocal(codigo, usuario);
    const upCode = (codigo || '').toUpperCase();
    const local = this.obtenerSalaPorCodigo(upCode);
    if (!local) return false;
    const S = this.subastaDe(this.asegurarEstadoMinijuegos(local));
    const esAdmin = !!local.jugadores.find(j => j.nombre === usuario)?.esAdmin;
    if (!S || !esAdmin || S.fase !== 'seleccion') return false;
    try {
      const databaseMod = await import('firebase/database');
      const ref = (databaseMod as any).ref;
      const update = (databaseMod as any).update;
      await update(ref(this.firebaseDb, this.subastaPath(upCode)), { fase: 'revelacion' });
      return true;
    } catch (e) {
      console.warn('[SalaService] pasarARevelacionSubasta error', e);
      return false;
    }
  }

  /** Admin (árbitro): invalida o recupera una respuesta presentada, con una escritura por respuesta. */
  async toggleInvalidaSubastaMinijuego(codigo: string, usuario: string, equipoId: string, clave: string): Promise<boolean> {
    if (!(this.useFirebase && this.firebaseDb)) return this.toggleInvalidaSalaLocal(codigo, usuario, equipoId, clave);
    const upCode = (codigo || '').toUpperCase();
    const local = this.obtenerSalaPorCodigo(upCode);
    if (!local) return false;
    const S = this.subastaDe(this.asegurarEstadoMinijuegos(local));
    const esAdmin = !!local.jugadores.find(j => j.nombre === usuario)?.esAdmin;
    if (!S || !esAdmin || S.fase !== 'revelacion' || !S.selecciones[equipoId]) return false;
    const yaInvalida = (Object.values(S.selecciones[equipoId].invalidas || {}) as string[]).includes(clave);
    try {
      const databaseMod = await import('firebase/database');
      const ref = (databaseMod as any).ref;
      const update = (databaseMod as any).update;
      await update(ref(this.firebaseDb, this.subastaPath(upCode)), { [`selecciones/${equipoId}/invalidas/${this.claveJugador(clave)}`]: yaInvalida ? null : clave });
      return true;
    } catch (e) {
      console.warn('[SalaService] toggleInvalidaSubasta error', e);
      return false;
    }
  }

  /** Un jugador escribe una respuesta para su equipo mientras dura la ronda. */
  private async aportarRespuestaSalaLocal(codigo: string, usuario: string, texto: string): Promise<boolean> {
    const limpio = (texto || '').trim().replace(/\s+/g, ' ');
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const S = this.subastaDe(est);
      if (!S || S.fase !== 'respondiendo' || Date.now() >= S.tiempoFin) return false;
      const j = sala.jugadores.find(x => x.nombre === usuario);
      if (!j || !j.equipoId || limpio.length < 2) return false;
      const clave = this.claveSubasta(limpio);
      if (S.respuestas.some((r: any) => r.jugador === usuario && r.clave === clave)) return false;
      S.respuestas.push({ jugador: usuario, equipoId: j.equipoId, respuesta: limpio, clave });
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Admin: descarta la categoría antes de que nadie responda. No se quema: sale otra distinta. */
  async descartarCategoriaSubastaMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const S = this.subastaDe(est);
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!S || !esAdmin || S.fase !== 'respondiendo' || Object.keys(S.respuestas || {}).length > 0) return false;
      S.categoria = this.elegirCategoriaSubasta(est, S.categoria?.id);
      S.tiempoFin = Date.now() + S.tiempoSeg * 1000;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Pasa a selección cuando se acaba el tiempo (cualquiera lo puede pedir) o el admin lo fuerza. */
  private async pasarASeleccionSalaLocalSub(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const S = this.subastaDe(est);
      if (!S || S.fase !== 'respondiendo') return false;
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (Date.now() < S.tiempoFin && !esAdmin) return false;
      S.fase = 'seleccion';
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Cada equipo marca o desmarca las respuestas que presenta (mientras no haya confirmado). */
  private async toggleEleccionSalaLocal(codigo: string, usuario: string, clave: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const S = this.subastaDe(est);
      if (!S || S.fase !== 'seleccion') return false;
      const j = sala.jugadores.find(x => x.nombre === usuario);
      if (!j || !j.equipoId) return false;
      const sel = S.selecciones[j.equipoId] || { elegidas: [], invalidas: [], confirmada: false };
      if (sel.confirmada) return false;
      sel.elegidas = sel.elegidas || [];
      const idx = sel.elegidas.findIndex((e: any) => e.clave === clave);
      if (idx >= 0) {
        sel.elegidas.splice(idx, 1);
      } else {
        const resp = S.respuestas.find((r: any) => r.equipoId === j.equipoId && r.clave === clave);
        if (!resp) return false;
        sel.elegidas.push({ clave, texto: resp.respuesta });
      }
      S.selecciones[j.equipoId] = sel;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** El equipo da por cerrada su selección. Cuando todos confirman, pasa a revelación. */
  private async confirmarSeleccionSalaLocal(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const S = this.subastaDe(est);
      if (!S || S.fase !== 'seleccion') return false;
      const j = sala.jugadores.find(x => x.nombre === usuario);
      if (!j || !j.equipoId) return false;
      const sel = S.selecciones[j.equipoId] || { elegidas: [], invalidas: [], confirmada: false };
      sel.confirmada = true;
      S.selecciones[j.equipoId] = sel;
      if (est.equiposOrden.every(e => !!S.selecciones[e]?.confirmada)) S.fase = 'revelacion';
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Admin: pasa a revelación aunque algún equipo no haya confirmado. */
  private async pasarARevelacionSalaLocal(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const S = this.subastaDe(est);
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!S || !esAdmin || S.fase !== 'seleccion') return false;
      S.fase = 'revelacion';
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Admin (árbitro): invalida o recupera una respuesta presentada. */
  private async toggleInvalidaSalaLocal(codigo: string, usuario: string, equipoId: string, clave: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const S = this.subastaDe(est);
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!S || !esAdmin || S.fase !== 'revelacion' || !S.selecciones[equipoId]) return false;
      const sel = S.selecciones[equipoId];
      sel.invalidas = sel.invalidas || [];
      const idx = sel.invalidas.indexOf(clave);
      if (idx >= 0) sel.invalidas.splice(idx, 1); else sel.invalidas.push(clave);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Puntos de un equipo en la ronda: respuestas válidas por puntos por respuesta. */
  private puntosSubastaEquipo(S: any, equipoId: string): number {
    const sel = S.selecciones[equipoId];
    if (!sel) return 0;
    const invalidas = new Set<string>(Object.values(sel.invalidas || {}) as string[]);
    const validas = (Object.values(sel.elegidas || {}) as any[]).filter((e: any) => !invalidas.has(e.clave)).length;
    return validas * S.puntosPorRespuesta;
  }

  /** Admin: cierra la ronda interna (gana el equipo con más puntos, o ambos si empatan) y pasa a la siguiente. */
  async avanzarRondaSubastaMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const S = this.subastaDe(est);
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!S || !esAdmin || S.fase !== 'revelacion') return false;
      const puntos = est.equiposOrden.map(e => ({ id: e, p: this.puntosSubastaEquipo(S, e) }));
      const max = Math.max(0, ...puntos.map(x => x.p));
      if (max > 0) puntos.filter(x => x.p === max).forEach(x => { S.ganadas[x.id] = (S.ganadas[x.id] || 0) + 1; });
      S.usadas.push(S.categoria.id);
      if (S.ronda < S.total) {
        S.ronda += 1;
        S.categoria = this.elegirCategoriaSubasta(est);
        S.tiempoFin = Date.now() + S.tiempoSeg * 1000;
        S.fase = 'respondiendo';
        S.respuestas = {};
        S.selecciones = {};
      } else {
        this.cerrarMinijuegoRondasInternas(sala, est, S.ganadas);
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Cierre común: 1 punto para el equipo con más rondas internas ganadas; empate, 1 para cada uno. */
  private cerrarMinijuegoRondasInternas(sala: Sala, est: EstadoMinijuegos, ganadas: Record<string, number>): void {
    const equipos = est.equiposOrden;
    const max = Math.max(0, ...equipos.map(e => ganadas[e] || 0));
    equipos.forEach(e => {
      const g = ganadas[e] || 0;
      est.resultados.push({ ronda: est.ronda, equipoId: e, tipo: 'subasta' as any, aciertos: g, errores: 0 });
      est.aciertosTotales[e] = (est.aciertosTotales[e] || 0) + g;
      if (max > 0 && g === max) est.puntos[e] = (est.puntos[e] || 0) + 1;
    });
    est.turno = null;
    if (est.ronda >= est.totalRondas) {
      est.fase = 'terminado';
      this.determinarGanadorMinijuegos(est);
      return;
    }
    est.ronda += 1;
    this.abrirTurnoMinijuego(sala, est, equipos[(est.ronda - 1) % equipos.length]);
  }

  // ====================================================================
  // MINIJUEGO: EL PRECIO JUSTO (individual, todos a la vez)
  // Puntuación del juego original: 10/7/5 y 3 al resto, +5 si se acierta exacto.
  // Gana quien más puntos acumula; su equipo suma el punto (reparto si hay empate entre equipos).
  // ====================================================================

  private precioDe(est: EstadoMinijuegos): any | null {
    const t: any = est.turno;
    if (!t || t.tipo !== 'precio' || !t.precio) return null;
    const P = t.precio;
    P.apuestas = P.apuestas || {};
    P.puntos = P.puntos || {};
    return P;
  }

  private crearTurnoPrecio(sala: Sala, est: EstadoMinijuegos): void {
    const cfg = (est as any).precioCfg || { rondas: 3, tiempoSeg: 45, productos: [] };
    const ahora = Date.now();
    est.turno = {
      equipoId: 'todos', ronda: est.ronda, tipo: 'precio', nivel: 1, panel: {}, pistas: [], solucion: null,
      aciertos: 0, errores: 0, inicioMs: ahora, finMs: Number.MAX_SAFE_INTEGER, iniciado: false,
      precio: {
        ronda: 1, total: cfg.rondas, tiempoSeg: cfg.tiempoSeg, productos: cfg.productos,
        producto: this.siguienteProductoPrecio(est), tiempoFin: ahora + cfg.tiempoSeg * 1000,
        fase: 'apostando', apuestas: {}, puntos: {}, ultimo: null
      }
    } as any;
  }

  /** Siguiente producto: el que lleva más tiempo sin salir (los que nunca han salido, primero). Cuenta la salida. */
  private siguienteProductoPrecio(est: EstadoMinijuegos): any | null {
    const productos: any[] = (est as any).precioCfg?.productos || [];
    if (!productos.length) return null;
    const libre = masAntiguo(productos, p => String(p.id), this.usoFn(est, 'precio'))[0];
    this.registrarUso(est, 'precio', libre.id);
    return libre;
  }

  /** Un jugador pone su apuesta una sola vez y sin ver las de los demás. */
  /** Clave segura para Firebase a partir del nombre del jugador (no admite . # $ [ ] /). */
  claveJugador(nombre: string): string {
    return (nombre || '').replace(/[.#$\[\]\/]/g, '_');
  }

  /** Un jugador pone su apuesta escribiendo solo su propia clave: sin transacción, así no hay conflictos entre jugadores. */
  async apostarPrecioMinijuego(codigo: string, usuario: string, valor: number): Promise<boolean> {
    const v = Number(valor);
    if (isNaN(v) || v < 0) return false;
    const upCode = (codigo || '').toUpperCase();
    if (this.useFirebase && this.firebaseDb) {
      const local = this.obtenerSalaPorCodigo(upCode);
      if (!local) return false;
      const P = this.precioDe(this.asegurarEstadoMinijuegos(local));
      if (!P || P.fase !== 'apostando' || Date.now() >= P.tiempoFin) return false;
      if (!local.jugadores.some(j => j.nombre === usuario)) return false;
      if (P.apuestas[this.claveJugador(usuario)] !== undefined) return false;
      try {
        const databaseMod = await import('firebase/database');
        const ref = (databaseMod as any).ref;
        const update = (databaseMod as any).update;
        await update(ref(this.firebaseDb, `${this.firebaseRefPath}/${upCode}/estadoMinijuegos/turno/precio/apuestas`), { [this.claveJugador(usuario)]: v });
        return true;
      } catch (e) {
        console.warn('[SalaService] apostarPrecio error', e);
        return false;
      }
    }
    return this.apostarPrecioMinijuegoLocal(codigo, usuario, v);
  }

  private async apostarPrecioMinijuegoLocal(codigo: string, usuario: string, valor: number): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const P = this.precioDe(est);
      if (!P || P.fase !== 'apostando' || Date.now() >= P.tiempoFin) return false;
      if (!sala.jugadores.some(j => j.nombre === usuario)) return false;
      if (P.apuestas[usuario] !== undefined) return false;
      const v = Number(valor);
      if (isNaN(v) || v < 0) return false;
      P.apuestas[usuario] = v;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Calcula la ronda: al acabar el tiempo (cualquiera lo pide) o cuando el admin lo fuerza. */
  async calcularRondaPrecioMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const P = this.precioDe(est);
      if (!P || P.fase !== 'apostando') return false;
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      const todosApostaron = sala.jugadores.length > 0 && sala.jugadores.every(j => P.apuestas[this.claveJugador(j.nombre)] !== undefined);
      if (Date.now() < P.tiempoFin && !esAdmin && !todosApostaron) return false;
      const real = Number(P.producto?.precio ?? 0);
      const lista = Object.entries(P.apuestas).map(([nombre, apuesta]) => ({
        nombre: sala.jugadores.find(j => this.claveJugador(j.nombre) === nombre)?.nombre ?? nombre, apuesta: Number(apuesta), delta: Math.abs(Number(apuesta) - real)
      }));
      lista.sort((a, b) => a.delta - b.delta);
      const base = [10, 7, 5];
      const resultados: any[] = [];
      let idx = 0;
      while (idx < lista.length) {
        const d = lista[idx].delta;
        let j = idx + 1;
        while (j < lista.length && lista[j].delta === d) j++;
        const pBase = idx < base.length ? base[idx] : 3;
        for (let k = idx; k < j; k++) {
          const pts = pBase + (lista[k].apuesta === real ? 5 : 0);
          P.puntos[lista[k].nombre] = (P.puntos[lista[k].nombre] || 0) + pts;
          resultados.push({ nombre: lista[k].nombre, apuesta: lista[k].apuesta, delta: lista[k].delta, puntos: pts });
        }
        idx = j;
      }
      P.ultimo = { precioReal: real, resultados };
      P.fase = 'revelacion';
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Admin: cambia el producto de la ronda actual (si no gusta o hay conflicto). Borra las apuestas hechas sobre el anterior. */
  async cambiarProductoPrecioMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const P = this.precioDe(est);
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!P || !esAdmin || P.fase !== 'apostando') return false;
      const nuevo = this.siguienteProductoPrecio(est);
      if (!nuevo) return false;
      P.producto = nuevo;
      P.apuestas = {};
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Admin: pasa a la siguiente ronda interna con otro producto, o cierra el minijuego. */
  async avanzarRondaPrecioMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const P = this.precioDe(est);
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!P || !esAdmin || P.fase !== 'revelacion') return false;
      if (P.ronda < P.total) {
        P.ronda += 1;
        P.producto = this.siguienteProductoPrecio(est) ?? P.producto;
        P.apuestas = {};
        P.ultimo = null;
        P.tiempoFin = Date.now() + P.tiempoSeg * 1000;
        P.fase = 'apostando';
      } else {
        this.cerrarMinijuegoPrecio(sala, est);
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Gana el jugador con más puntos acumulados. Su equipo suma 1; si hay varios equipos empatados, el punto se reparte. */
  private cerrarMinijuegoPrecio(sala: Sala, est: EstadoMinijuegos): void {
    const P = this.precioDe(est);
    const puntos: Record<string, number> = P?.puntos || {};
    const top = Math.max(0, ...Object.values(puntos).map(Number));
    const ganadores = Object.keys(puntos).filter(n => top > 0 && puntos[n] === top);
    const equipos = [...new Set(ganadores.map(n => sala.jugadores.find(j => j.nombre === n)?.equipoId).filter((e): e is string => !!e))];
    if (equipos.length > 0) equipos.forEach(e => { est.puntos[e] = (est.puntos[e] || 0) + 1; });
    est.equiposOrden.forEach(e => est.resultados.push({ ronda: est.ronda, equipoId: e, tipo: 'precio' as any, aciertos: 0, errores: 0 }));
    est.turno = null;
    if (est.ronda >= est.totalRondas) {
      est.fase = 'terminado';
      this.determinarGanadorMinijuegos(est);
      return;
    }
    est.ronda += 1;
    this.abrirTurnoMinijuego(sala, est, est.equiposOrden[(est.ronda - 1) % est.equiposOrden.length]);
  }

  /** Admin: fija el número de rondas del minijuego ya iniciado. Mantiene la ronda en curso y completa o recorta las siguientes. */
  async ajustarRondasMinijuegos(codigo: string, usuario: string, rondas: number): Promise<boolean> {
    const total = Math.min(20, Math.max(1, Math.round(Number(rondas) || 5)));
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!esAdmin || est.fase === 'terminado') return false;
      const actuales: TipoMinijuego[] = est.tiposRonda || [];
      if (actuales.length === 0 || total < est.ronda) return false;
      const pool = [...new Set(actuales)];
      const lista: TipoMinijuego[] = actuales.slice(0, total);
      while (lista.length < total) {
        const sinUsar = pool.filter(t => !lista.includes(t));
        const fuentes = sinUsar.length ? sinUsar : pool;
        lista.push(fuentes[Math.floor(Math.random() * fuentes.length)]);
      }
      est.tiposRonda = lista;
      est.totalRondas = total;
      sala.rondasTotales = total;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  // ====================================================================
  // JUEGO: UBICACIONES (distancia andando entre dos puntos)
  // Cada jugador pone un punto. En cada ronda se cruzan dos al azar y el resto
  // estima cuántos metros hay andando. Gana la estimación más cercana.
  // ====================================================================

  /** Puntuación como en El Precio Justo: 10, 7 y 5 para los tres más cercanos, 3 para el resto y +5 si se acierta exacto. Empates: misma base. */
  private puntuarUbicaciones(lista: EstimacionUbicacion[], real: number): { nombre: string; metros: number; delta: number; puntos: number }[] {
    const ordenada = lista
      .map(e => ({ nombre: e.nombre, metros: e.metros, delta: Math.abs(e.metros - real) }))
      .sort((a, b) => a.delta - b.delta);
    const base = [10, 7, 5];
    const salida: { nombre: string; metros: number; delta: number; puntos: number }[] = [];
    let idx = 0;
    while (idx < ordenada.length) {
      const d = ordenada[idx].delta;
      let j = idx + 1;
      while (j < ordenada.length && ordenada[j].delta === d) j++;
      const pBase = idx < base.length ? base[idx] : 3;
      for (let k = idx; k < j; k++) {
        const exacto = ordenada[k].delta === 0 ? 5 : 0;
        salida.push({ ...ordenada[k], puntos: pBase + exacto });
      }
      idx = j;
    }
    return salida;
  }

  private asegurarEstadoUbicaciones(sala: Sala): EstadoUbicaciones {
    if (!sala.estadoUbicaciones) {
      sala.estadoUbicaciones = {
        fase: 'aportando',
        ronda: 0,
        totalRondas: Math.max(1, sala.rondasTotales ?? 3),
        ubicaciones: {},
        parejaActual: null,
        estimaciones: {},
        resultado: null,
        historial: [],
        puntos: {},
        ganadorJugador: null,
        ganadorEquipoId: null,
        parejasUsadas: []
      };
    }
    const est = sala.estadoUbicaciones;
    // Firebase elimina los objetos y listas vacíos: se restauran aquí
    est.ubicaciones = est.ubicaciones || {};
    est.estimaciones = est.estimaciones || {};
    est.historial = est.historial || [];
    est.puntos = est.puntos || {};
    est.parejasUsadas = est.parejasUsadas || [];
    return est;
  }

  /** Clave independiente del orden para una pareja de jugadores. */
  private clavePareja(a: string, b: string): string {
    return [a, b].sort().join('||');
  }

  /**
   * Elige una pareja al azar que aún no haya salido en la partida. Solo cuando ya han salido
   * todas las combinaciones posibles se reinicia la lista (única forma de repetir).
   * Modifica 'usadas' in situ para que quede guardado en el estado.
   */
  private elegirParejaSinRepetir(lista: { jugador: string }[], usadas: string[]): { a: string; b: string } | null {
    if (lista.length < 2) return null;
    const todas: { a: string; b: string; clave: string }[] = [];
    for (let x = 0; x < lista.length; x++) {
      for (let y = x + 1; y < lista.length; y++) {
        const a = lista[x].jugador;
        const b = lista[y].jugador;
        todas.push({ a, b, clave: this.clavePareja(a, b) });
      }
    }
    let libres = todas.filter(p => !usadas.includes(p.clave));
    if (libres.length === 0) {
      usadas.length = 0;
      libres = todas;
    }
    const elegida = libres[Math.floor(Math.random() * libres.length)];
    usadas.push(elegida.clave);
    return { a: elegida.a, b: elegida.b };
  }

  /** Un jugador añade su punto (coordenadas y descripción). Una sola vez, mientras se aportan puntos. */
  async aportarUbicacion(codigo: string, usuario: string, lat: number, lng: number, descripcion: string): Promise<boolean> {
    const texto = (descripcion || '').trim();
    if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || texto.length < 3) return false;
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoUbicaciones(sala);
      if (est.fase !== 'aportando') return false;
      const j = sala.jugadores.find(x => x.nombre === usuario);
      if (!j) return false;
      const clave = this.claveJugador(usuario);
      if (est.ubicaciones[clave]) return false;
      const aporte: UbicacionAportada = { jugador: usuario, equipoId: j.equipoId ?? null, lat, lng, descripcion: texto };
      est.ubicaciones[clave] = aporte;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Admin: abre una ronda con dos puntos elegidos al azar. Se puede abrir tras la aportación o tras cada revelación. */
  async abrirRondaUbicaciones(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoUbicaciones(sala);
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!esAdmin || (est.fase !== 'aportando' && est.fase !== 'revelacion')) return false;
      if (est.ronda >= est.totalRondas) return false;
      const lista = Object.values(est.ubicaciones);
      const par = this.elegirParejaSinRepetir(lista, est.parejasUsadas || []);
      if (!par) return false;
      est.ronda += 1;
      est.parejaActual = { jugadorA: par.a, jugadorB: par.b };
      est.estimaciones = {};
      est.resultado = null;
      est.fase = 'estimando';
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Un jugador que no es uno de los dos puntos manda su estimación en metros. Una sola vez por ronda. */
  async enviarEstimacionUbicaciones(codigo: string, usuario: string, metros: number): Promise<boolean> {
    if (!isFinite(metros) || metros < 0 || metros > 100000000) return false;
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoUbicaciones(sala);
      if (est.fase !== 'estimando' || !est.parejaActual) return false;
      if (!sala.jugadores.some(j => j.nombre === usuario)) return false;
      const clave = this.claveJugador(usuario);
      if (est.estimaciones[clave] !== undefined) return false;
      est.estimaciones[clave] = Math.round(metros);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Admin: revela la distancia real de la ronda, asigna el punto a quien más se acerque y, en la última ronda, cierra el juego. */
  async revelarUbicaciones(codigo: string, usuario: string, metrosReales: number, fuente: string): Promise<boolean> {
    if (!isFinite(metrosReales) || metrosReales < 0) return false;
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoUbicaciones(sala);
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!esAdmin || est.fase !== 'estimando' || !est.parejaActual) return false;
      const p = est.parejaActual;
      const nombreDe = (clave: string): string => sala.jugadores.find(j => this.claveJugador(j.nombre) === clave)?.nombre ?? clave;
      const base: EstimacionUbicacion[] = Object.entries(est.estimaciones).map(([clave, metros]) => ({ nombre: nombreDe(clave), metros: Number(metros) }));
      const real = Math.round(metrosReales);
      const puntuadas = this.puntuarUbicaciones(base, real);
      const lista: EstimacionUbicacion[] = puntuadas.map(e => ({ nombre: e.nombre, metros: e.metros, puntos: e.puntos }));
      const mejor = puntuadas.length > 0 ? Math.min(...puntuadas.map(e => e.delta)) : 0;
      const ganadores: string[] = puntuadas.filter(e => e.delta === mejor).map(e => e.nombre);
      puntuadas.forEach(e => {
        const c = this.claveJugador(e.nombre);
        est.puntos[c] = (est.puntos[c] || 0) + e.puntos;
      });
      const ronda: RondaUbicaciones = {
        ronda: est.ronda,
        jugadorA: p.jugadorA,
        jugadorB: p.jugadorB,
        metrosReales: real,
        fuente,
        ganadores,
        estimaciones: lista
      };
      est.historial.push(ronda);
      est.resultado = { metrosReales: real, fuente, ganadores };
      if (est.ronda >= est.totalRondas) {
        est.fase = 'terminado';
        const ranking = Object.entries(est.puntos).sort((a, b) => b[1] - a[1]);
        if (ranking.length > 0 && ranking[0][1] > 0) {
          const nombre = nombreDe(ranking[0][0]);
          est.ganadorJugador = nombre;
          est.ganadorEquipoId = sala.jugadores.find(j => j.nombre === nombre)?.equipoId ?? null;
        }
      } else {
        est.fase = 'revelacion';
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Admin: borra el juego de ubicaciones de la sala para empezar de nuevo. */
  async reiniciarUbicaciones(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!esAdmin) return false;
      sala.estadoUbicaciones = null;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  // ====================================================================
  // JUEGO: KARAOKE (cola compartida de vídeos de YouTube; todos pueden gestionarla)
  // ====================================================================

  /**
   * Aplica un cambio al estado del karaoke y lo sincroniza con todos los dispositivos.
   * 'cambio' devuelve true si ha modificado algo (la lógica está en games/karaoke/karaoke.logic.ts).
   * Con reintentar = false (órdenes idempotentes del reproductor, que otro dispositivo puede haber enviado ya)
   * no se repite el intento cuando no hay nada que cambiar.
   */
  async mutarKaraoke(codigo: string, cambio: (est: EstadoKaraoke) => boolean, reintentar = true): Promise<boolean> {
    const mutador = (sala: Sala): boolean => {
      if (sala.tipoJuego !== 'karaoke') return false;
      if (!sala.estadoKaraoke) sala.estadoKaraoke = estadoKaraokeInicial();
      // Firebase elimina las listas vacías y los null: se restauran antes de operar
      const est = normalizarEstadoKaraoke(sala.estadoKaraoke);
      if (!cambio(est)) return false;
      sala.updatedAt = Date.now();
      return true;
    };
    return reintentar ? this.mutarSala(codigo, mutador) : this.mutarSalaUnaVez(codigo, mutador);
  }

  // ====================================================================
  // MINIJUEGO: UBICACIONES (dentro de Minijuegos por equipos, como El Precio Justo)
  // Todos aportan un punto al empezar el turno. Luego, en varias rondas internas, se
  // cruzan dos puntos al azar y los demás estiman la distancia andando. Los puntos se
  // acumulan y el jugador con más puntos da el punto a su equipo.
  // ====================================================================

  private ubicacionesDe(est: EstadoMinijuegos): any | null {
    const t: any = est.turno;
    if (!t || t.tipo !== 'ubicaciones' || !t.ubicaciones) return null;
    const U = t.ubicaciones;
    // Firebase elimina los objetos y listas vacíos: se restauran aquí
    U.ubicaciones = U.ubicaciones || {};
    U.estimaciones = U.estimaciones || {};
    U.historial = U.historial || [];
    U.puntos = U.puntos || {};
    U.parejasUsadas = U.parejasUsadas || [];
    return U;
  }

  private crearTurnoUbicaciones(sala: Sala, est: EstadoMinijuegos): void {
    const cfg = (est as any).ubicacionesCfg || { rondas: 3 };
    const ahora = Date.now();
    est.turno = {
      equipoId: 'todos', ronda: est.ronda, tipo: 'ubicaciones', nivel: 1, panel: {}, pistas: [], solucion: null,
      aciertos: 0, errores: 0, inicioMs: ahora, finMs: Number.MAX_SAFE_INTEGER, iniciado: false,
      ubicaciones: {
        fase: 'aportando', ronda: 0, totalRondas: Math.max(1, cfg.rondas || 3),
        ubicaciones: {}, parejaActual: null, estimaciones: {}, resultado: null,
        historial: [], puntos: {}, ganadorJugador: null, ganadorEquipoId: null, parejasUsadas: []
      }
    } as any;
  }

  /** Admin: fija el número de rondas internas de Ubicaciones (se llama tras iniciar la partida). */
  async configurarUbicacionesMinijuego(codigo: string, usuario: string, rondas: number): Promise<boolean> {
    const total = Math.min(10, Math.max(1, Math.round(Number(rondas) || 3)));
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!esAdmin) return false;
      (est as any).ubicacionesCfg = { rondas: total };
      const U = this.ubicacionesDe(est);
      if (U && U.fase === 'aportando' && U.ronda === 0) U.totalRondas = total;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Un jugador añade su punto en el turno de Ubicaciones. Una sola vez. */
  async aportarUbicacionMinijuego(codigo: string, usuario: string, lat: number, lng: number, descripcion: string): Promise<boolean> {
    const texto = (descripcion || '').trim();
    if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || texto.length < 3) return false;
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const U = this.ubicacionesDe(est);
      if (!U || U.fase !== 'aportando') return false;
      const j = sala.jugadores.find(x => x.nombre === usuario);
      if (!j) return false;
      const clave = this.claveJugador(usuario);
      if (U.ubicaciones[clave]) return false;
      U.ubicaciones[clave] = { jugador: usuario, equipoId: j.equipoId ?? null, lat, lng, descripcion: texto };
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Elige dos puntos al azar y abre la ronda interna para estimar. */
  private elegirParejaUbicaciones(U: any): boolean {
    const lista: any[] = Object.values(U.ubicaciones || {});
    U.parejasUsadas = U.parejasUsadas || [];
    const par = this.elegirParejaSinRepetir(lista, U.parejasUsadas);
    if (!par) return false;
    U.ronda += 1;
    U.parejaActual = { jugadorA: par.a, jugadorB: par.b };
    U.estimaciones = {};
    U.resultado = null;
    U.fase = 'estimando';
    return true;
  }

  /** Admin: abre la primera ronda interna (hacen falta al menos 2 puntos). */
  async abrirRondaUbicacionesMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const U = this.ubicacionesDe(est);
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!U || !esAdmin || U.fase !== 'aportando' || U.ronda >= U.totalRondas) return false;
      if (!this.elegirParejaUbicaciones(U)) return false;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Un jugador que no es uno de los dos puntos manda su estimación en metros. */
  async enviarEstimacionUbicacionesMinijuego(codigo: string, usuario: string, metros: number): Promise<boolean> {
    if (!isFinite(metros) || metros < 0 || metros > 100000000) return false;
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const U = this.ubicacionesDe(est);
      if (!U || U.fase !== 'estimando' || !U.parejaActual) return false;
      if (!sala.jugadores.some(j => j.nombre === usuario)) return false;
      const clave = this.claveJugador(usuario);
      if (U.estimaciones[clave] !== undefined) return false;
      U.estimaciones[clave] = Math.round(metros);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Admin: revela la distancia real de la ronda interna y da 1 punto a quien más se acerque. */
  async revelarUbicacionesMinijuego(codigo: string, usuario: string, metrosReales: number, fuente: string): Promise<boolean> {
    if (!isFinite(metrosReales) || metrosReales < 0) return false;
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const U = this.ubicacionesDe(est);
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!U || !esAdmin || U.fase !== 'estimando' || !U.parejaActual) return false;
      const p = U.parejaActual;
      const nombreDe = (clave: string): string => sala.jugadores.find(j => this.claveJugador(j.nombre) === clave)?.nombre ?? clave;
      const base: EstimacionUbicacion[] = Object.entries(U.estimaciones).map(([clave, metros]) => ({ nombre: nombreDe(clave), metros: Number(metros) }));
      const real = Math.round(metrosReales);
      const puntuadas = this.puntuarUbicaciones(base, real);
      const lista: EstimacionUbicacion[] = puntuadas.map(e => ({ nombre: e.nombre, metros: e.metros, puntos: e.puntos }));
      const mejor = puntuadas.length > 0 ? Math.min(...puntuadas.map(e => e.delta)) : 0;
      const ganadores: string[] = puntuadas.filter(e => e.delta === mejor).map(e => e.nombre);
      puntuadas.forEach(e => {
        const c = this.claveJugador(e.nombre);
        U.puntos[c] = (U.puntos[c] || 0) + e.puntos;
      });
      U.historial.push({ ronda: U.ronda, jugadorA: p.jugadorA, jugadorB: p.jugadorB, metrosReales: real, fuente, ganadores, estimaciones: lista });
      U.resultado = { metrosReales: real, fuente, ganadores };
      U.fase = 'revelacion';
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Admin: tras revelar, pasa a la siguiente ronda interna o, en la última, cierra el turno y da el punto al equipo. */
  async avanzarUbicacionesMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const U = this.ubicacionesDe(est);
      const esAdmin = !!sala.jugadores.find(j => j.nombre === usuario)?.esAdmin;
      if (!U || !esAdmin || U.fase !== 'revelacion') return false;
      if (U.ronda < U.totalRondas) {
        if (!this.elegirParejaUbicaciones(U)) return false;
      } else {
        this.cerrarMinijuegoUbicaciones(sala, est);
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Cierre del turno: el jugador con más puntos da el punto a su equipo (empate: uno por cada equipo empatado). */
  private cerrarMinijuegoUbicaciones(sala: Sala, est: EstadoMinijuegos): void {
    const U: any = (est.turno as any)?.ubicaciones;
    const puntos: Record<string, number> = U?.puntos || {};
    const top = Math.max(0, ...Object.values(puntos).map(Number));
    const claves = Object.keys(puntos).filter(c => top > 0 && puntos[c] === top);
    const jugadorDe = (c: string) => sala.jugadores.find(j => this.claveJugador(j.nombre) === c);
    const equipos = [...new Set(claves.map(c => jugadorDe(c)?.equipoId).filter((e): e is string => !!e))];
    if (equipos.length > 0) equipos.forEach(e => { est.puntos[e] = (est.puntos[e] || 0) + 1; });
    est.equiposOrden.forEach(e => est.resultados.push({ ronda: est.ronda, equipoId: e, tipo: 'ubicaciones' as any, aciertos: 0, errores: 0 }));
    est.turno = null;
    if (est.ronda >= est.totalRondas) {
      est.fase = 'terminado';
      this.determinarGanadorMinijuegos(est);
      return;
    }
    est.ronda += 1;
    this.abrirTurnoMinijuego(sala, est, est.equiposOrden[(est.ronda - 1) % est.equiposOrden.length]);
  }

  /** Reinicia los minijuegos conservando los juegos elegidos y la configuración (no los capitanes). */
  async reiniciarMinijuegos(codigo: string): Promise<boolean> {
    const upCode = (codigo || '').toUpperCase();
    const previo: any = this.obtenerSalaPorCodigo(upCode)?.estadoMinijuegos;
    const conservar = previo ? JSON.parse(JSON.stringify({
      juegosElegidos: previo.juegosElegidos,
      tiempoTurnoSeg: previo.tiempoTurnoSeg,
      mostrarMetaAyudantes: previo.mostrarMetaAyudantes,
      palabrasCfg: previo.palabrasCfg,
      subastaCfg: previo.subastaCfg,
      precioCfg: previo.precioCfg,
      penalizacionSimonMs: previo.penalizacionSimonMs
    })) : null;
    const ok = await this.reiniciarMinijuegosBase(codigo);
    if (ok && conservar) {
      await this.mutarSala(codigo, (sala) => {
        Object.assign(this.asegurarEstadoMinijuegos(sala) as any, conservar);
        return true;
      });
    }
    return ok;
  }

  private async reiniciarMinijuegosBase(codigo: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      // El contador de salidas de los bancos se conserva para no repetir elementos entre partidas de la sala
      const previo: any = sala.estadoMinijuegos || {};
      sala.estadoMinijuegos = { ...this.estadoInicialMinijuegos(), usoBancos: previo.usoBancos || {}, usoSeq: previo.usoSeq || 0 } as any;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Acción del capitán sobre un juego interactivo (torres, pintar, mezcla, deslizar, balanza). */
  async accionJuegoMinijuego(codigo: string, usuario: string, accion: any): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || !t.estadoJ) return false;
      if (est.capitanes[t.equipoId] !== usuario) return false;
      if (Date.now() >= t.finMs) {
        this.cerrarTurnoMinijuego(sala, est);
        sala.updatedAt = Date.now();
        return true;
      }
      const res = aplicarAccionJuego(t.tipo, JSON.parse(t.estadoJ), accion, t.solucion);
      if (res.ok) t.estadoJ = JSON.stringify(res.estado);
      if (res.fallo) { t.errores += 1; t.finMs -= PENALIZACION_ERROR_MS; }
      if (res.completado) { t.aciertos += 1; this.siguientePuzleMinijuego(sala, est); }
      sala.updatedAt = Date.now();
      return res.ok;
    });
  }

  /** El capitán pulsa Comprobar: acierto pasa al siguiente puzle; fallo penaliza. */
  async comprobarJuegoMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || !t.estadoJ) return false;
      if (est.capitanes[t.equipoId] !== usuario) return false;
      if (Date.now() >= t.finMs) {
        this.cerrarTurnoMinijuego(sala, est);
      } else if (comprobarJuego(t.tipo, JSON.parse(t.estadoJ), t.solucion)) {
        t.aciertos += 1;
        this.siguientePuzleMinijuego(sala, est);
      } else {
        t.errores += 1;
        t.finMs -= PENALIZACION_ERROR_MS;
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** El capitán mueve el robot una casilla. El servidor comprueba muros y meta. */
  async moverMinijuego(codigo: string, usuario: string, direccion: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || t.tipo !== 'mapa') return false;
      if (est.capitanes[t.equipoId] !== usuario) return false;
      if (!['U', 'D', 'L', 'R'].includes(direccion)) return false;
      if (Date.now() >= t.finMs) {
        this.cerrarTurnoMinijuego(sala, est);
        sala.updatedAt = Date.now();
        return true;
      }
      const sol = t.solucion;
      const N: number = sol.tamano;
      const delta = (d: string): [number, number] =>
        d === 'U' ? [-1, 0] : d === 'D' ? [1, 0] : d === 'L' ? [0, -1] : [0, 1];
      let r = sol.inicio[0], c = sol.inicio[1];
      for (const d of t.recorrido || []) {
        const [a, b] = delta(d);
        r += a;
        c += b;
      }
      const [dr, dc] = delta(direccion);
      const nr = r + dr, nc = c + dc;
      if (nr < 0 || nc < 0 || nr >= N || nc >= N) return false;
      if (sol.muros[nr][nc]) {
        // Choque con un muro: error, penalización y vuelta a la S
        t.errores += 1;
        t.finMs -= PENALIZACION_ERROR_MS;
        t.recorrido = [];
        // Dónde chocó, para que el tablero lo muestre un momento
        (t as any).golpe = { r: nr, c: nc, t: Date.now() };
      } else {
        t.recorrido = [...(t.recorrido || []), direccion];
        (t as any).golpe = null;
        if (nr === sol.meta[0] && nc === sol.meta[1]) {
          t.aciertos += 1;
          this.siguientePuzleMinijuego(sala, est);
        }
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Quita el último paso del camino del robot. */
  async deshacerMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t || t.tipo !== 'mapa') return false;
      if (est.capitanes[t.equipoId] !== usuario) return false;
      t.recorrido = (t.recorrido || []).slice(0, -1);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Palabra desordenada: pista (−1 y 2 letras al azar fijadas). Solo el capitán. */
  async pedirPistaPalabraMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t: any = est.turno;
      if (est.fase !== 'jugando' || !t || t.tipo !== 'palabra' || !t.iniciado) return false;
      if (est.capitanes[t.equipoId] !== usuario || Date.now() >= t.finMs) return false;
      const sol = String(t.solucion);
      const yaFijadas: number[] = (t.revelado || []).map((r: any) => r.pos);
      const libres = [...sol].map((_, i) => i).filter(i => !yaFijadas.includes(i));
      if (libres.length === 0) return false;
      const elegidas = barajar(libres).slice(0, 2);
      t.revelado = [...(t.revelado || []), ...elegidas.map(pos => ({ pos, letra: sol[pos].toUpperCase() }))];
      t.aciertos -= 1;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Palabra desordenada: cambiar de palabra (−2). Mismo nivel, nueva palabra. */
  async cambiarPalabraMinijuego(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t: any = est.turno;
      if (est.fase !== 'jugando' || !t || t.tipo !== 'palabra' || !t.iniciado) return false;
      if (est.capitanes[t.equipoId] !== usuario || Date.now() >= t.finMs) return false;
      const p = generarPuzle('palabra', t.nivel, this.ayudantesDe(sala, est, t.equipoId), this.usoFn(est, 'palabra'), (est as any).palabrasCfg?.catalogo || []);
      this.registrarPuzleUso(est, 'palabra', p);
      t.panel = p.panel;
      t.pistas = p.pistas;
      t.solucion = p.solucion;
      t.recorrido = [];
      t.aciertos -= 2;
      t.puzzleId = (t.puzzleId || 0) + 1;
      delete t.revelado;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Palabra desordenada: el capitán comparte en tiempo real las fichas que pulsa (para que todos vean lo que escribe). */
  async escribirPalabraMinijuego(codigo: string, usuario: string, indices: number[]): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t: any = est.turno;
      if (est.fase !== 'jugando' || !t || t.tipo !== 'palabra') return false;
      if (est.capitanes[t.equipoId] !== usuario) return false;
      t.escritura = indices.length ? indices : null;
      sala.updatedAt = Date.now();
      return true;
    });
  }

  async resolverMinijuego(codigo: string, usuario: string, respuesta: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t = est.turno;
      if (est.fase !== 'jugando' || !t) return false;
      if (est.capitanes[t.equipoId] !== usuario) return false;
      if (Date.now() >= t.finMs) {
        this.cerrarTurnoMinijuego(sala, est);
      } else if (validarRespuesta(t.tipo, t.solucion, respuesta)) {
        t.aciertos += t.tipo === 'palabra' ? 3 : 1;
        // Palabra desordenada: se guarda la palabra acertada para que todo el equipo vea el aviso
        if (t.tipo === 'palabra') (t as any).acierto = { palabra: String(t.solucion), puntos: 3, t: Date.now() };
        this.siguientePuzleMinijuego(sala, est);
      } else if (t.tipo === 'palabra') {
        // Palabra desordenada: un fallo no resta; solo se avisa para que lo vuelvan a intentar
        (t as any).falloPal = Date.now();
      } else {
        t.errores += 1;
        t.finMs -= PENALIZACION_ERROR_MS;
        t.recorrido = [];
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

  async expirarTurnoMinijuego(codigo: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoMinijuegos(sala);
      const t: any = est.turno;
      if (est.fase !== 'jugando' || !t) return false;
      if (Date.now() < t.finMs) return false;
      // Dibújalo: al acabar el tiempo, los aciertos pendientes se validan antes de cerrar el turno
      if (t.tipo === 'dibujo' || t.tipo === 'mimica') {
        if (t.validando) return false;
        this.iniciarValidacionDibujo(t); sala.updatedAt = Date.now(); return true;
      }
      this.cerrarTurnoMinijuego(sala, est);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  // ====================================================================
  // JUEGO: PREGUNTAS ANÓNIMAS
  // ====================================================================

  private normalizarClaveRespuesta(texto: string): string {
    const base = texto
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[.!?¡¿,;:]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (['si', 's', 'yes', 'y'].includes(base)) return 'si';
    if (['no', 'n', 'nope'].includes(base)) return 'no';
    if (['ns', 'nc', 'nsnc', 'ns nc', 'ns/nc'].includes(base)) return 'nsnc';
    return base;
  }

  private etiquetaRespuesta(clave: string, original: string): string {
    if (clave === 'si') return 'Sí';
    if (clave === 'no') return 'No';
    if (clave === 'nsnc') return 'NS/NC';
    const limpio = original.trim();
    return limpio.charAt(0).toUpperCase() + limpio.slice(1);
  }

  private agruparRespuestasPreguntas(textos: string[]): RespuestaAgrupada[] {
    const grupos = new Map<string, { texto: string; cantidad: number }>();
    for (const t of textos) {
      const clave = this.normalizarClaveRespuesta(t);
      if (!clave) continue;
      const g = grupos.get(clave);
      if (g) g.cantidad++;
      else grupos.set(clave, { texto: this.etiquetaRespuesta(clave, t), cantidad: 1 });
    }
    const total = textos.length || 1;
    return Array.from(grupos.values())
      .map(g => ({ texto: g.texto, cantidad: g.cantidad, porcentaje: Math.round((g.cantidad / total) * 100) }))
      .sort((a, b) => b.cantidad - a.cantidad);
  }

  private estadoInicialPreguntasAnonimas(): EstadoPreguntasAnonimas {
    return {
      fase: 'haciendo-preguntas',
      preguntas: [],
      respuestas: [],
      indexPreguntaActual: 0,
      respuestasAgrupadas: {}
    };
  }

  private asegurarEstadoPreguntasAnonimas(sala: Sala): EstadoPreguntasAnonimas {
    if (!sala.estadoPreguntasAnonimas) {
      sala.estadoPreguntasAnonimas = this.estadoInicialPreguntasAnonimas();
    }
    // Firebase elimina los arrays vacíos y los objetos vacíos al guardar
    const est = sala.estadoPreguntasAnonimas;
    est.preguntas = est.preguntas || [];
    est.respuestas = est.respuestas || [];
    est.respuestasAgrupadas = est.respuestasAgrupadas || {};
    return est;
  }

  private abrirRespuestasPreguntasAnonimas(est: EstadoPreguntasAnonimas): void {
    const lista = est.preguntas;
    for (let i = lista.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [lista[i], lista[j]] = [lista[j], lista[i]];
    }
    lista.forEach((p, i) => (p.index = i));
    est.fase = 'respondiendo';
    est.indexPreguntaActual = 0;
  }

  private cerrarPreguntaActualAnonima(est: EstadoPreguntasAnonimas): void {
    const idx = est.indexPreguntaActual;
    const textos = est.respuestas.filter(r => r.indexPregunta === idx).map(r => r.respuesta);
    est.respuestasAgrupadas[idx] = this.agruparRespuestasPreguntas(textos);
    if (idx < est.preguntas.length - 1) {
      est.indexPreguntaActual = idx + 1;
    } else {
      est.fase = 'revision';
      est.indexPreguntaActual = 0;
    }
  }

  async aportarPreguntaAnonima(codigo: string, usuario: string, texto: string): Promise<boolean> {
    const limpio = texto.trim();
    if (!limpio) return false;
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoPreguntasAnonimas(sala);
      if (est.fase !== 'haciendo-preguntas') return false;
      if (est.preguntas.some(p => p.idJugador === usuario)) return false;
      est.preguntas.push({ idJugador: usuario, pregunta: limpio, index: est.preguntas.length });
      // Cuando todos han aportado, empiezan las respuestas automáticamente
      if (est.preguntas.length >= sala.jugadores.length) {
        this.abrirRespuestasPreguntasAnonimas(est);
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

  async iniciarRespuestasPreguntasAnonimas(codigo: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoPreguntasAnonimas(sala);
      if (est.fase !== 'haciendo-preguntas' || est.preguntas.length < 2) return false;
      this.abrirRespuestasPreguntasAnonimas(est);
      sala.updatedAt = Date.now();
      return true;
    });
  }

  async responderPreguntaAnonima(codigo: string, usuario: string, respuesta: string): Promise<boolean> {
    const limpio = respuesta.trim();
    if (!limpio) return false;
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoPreguntasAnonimas(sala);
      if (est.fase !== 'respondiendo') return false;
      const idx = est.indexPreguntaActual;
      if (est.respuestas.some(r => r.idJugador === usuario && r.indexPregunta === idx)) return false;
      est.respuestas.push({ idJugador: usuario, indexPregunta: idx, respuesta: limpio });
      const respondieron = est.respuestas.filter(r => r.indexPregunta === idx).length;
      if (respondieron >= sala.jugadores.length) {
        this.cerrarPreguntaActualAnonima(est);
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Admin: en respuestas cierra la pregunta actual con lo que haya; en revisión pasa a la siguiente. */
  async siguientePreguntaAnonima(codigo: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoPreguntasAnonimas(sala);
      if (est.fase === 'respondiendo') {
        this.cerrarPreguntaActualAnonima(est);
      } else if (est.fase === 'revision') {
        if (est.indexPreguntaActual >= est.preguntas.length - 1) return false;
        est.indexPreguntaActual += 1;
      } else {
        return false;
      }
      sala.updatedAt = Date.now();
      return true;
    });
  }

  async reiniciarPreguntasAnonimas(codigo: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      sala.estadoPreguntasAnonimas = this.estadoInicialPreguntasAnonimas();
      sala.updatedAt = Date.now();
      return true;
    });
  }

  /** Un miembro del equipo en turno da por terminado su turno voluntariamente. */
  async terminarTurnoCodigo(codigo: string, usuario: string): Promise<boolean> {
    return this.mutarSala(codigo, (sala) => {
      const est = this.asegurarEstadoCodigo(sala);
      if (est.fase !== 'jugando' || !est.pista) return false;
      if (Object.values(est.capitanes).includes(usuario)) return false;
      const jugador = sala.jugadores.find(j => j.nombre.toLowerCase() === usuario.toLowerCase());
      if (!jugador || jugador.equipoId !== est.turnoEquipoId) return false;
      const otro = this.idsEquiposCodigo(sala).find(id => id !== est.turnoEquipoId) as string;
      this.pasarTurnoCodigo(est, otro);
      sala.updatedAt = Date.now();
      return true;
    });
  }
}

function productoidOrNull(v: any) {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return isNaN(n) ? String(v) : n;
}

function rondaSaneable(r: any) {
  if (r === null || r === undefined) return true;
  const n = Number(r);
  return !isNaN(n) && n > 0 && n <= 50;
}
