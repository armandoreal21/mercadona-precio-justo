import {
  AfterViewInit, Component, ElementRef, HostListener, Inject, Input, NgZone, OnChanges, OnDestroy, PLATFORM_ID,
  SimpleChanges, ViewChild
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { CancionKaraoke, EstadoKaraoke } from '../../core/models/sala.model';
import { SalaService } from '../../sala.service';
import { KaraokeControlesComponent } from './karaoke-controles.component';
import { KaraokeQrComponent } from './karaoke-qr.component';
import { KaraokeCatalogoService } from './karaoke-catalogo.service';
import {
  PAUSA_ENTRE_CANCIONES_SEG, cancionActual, completarDatosCancion, empezarTrasIntermedio, formatearDuracion,
  marcarErrorCancion, miniaturaYoutube, reintentarCancion, resumenPendiente, saltarCancionConError, terminadaCancion
} from './karaoke.logic';
import { MOTIVOS_ERROR, cargarApiYoutube } from './youtube-api';

/** Segundos que se espera, con las opciones a la vista, antes de pasar sola a la siguiente canción si una no se puede reproducir. */
const SEGUNDOS_ANTES_DE_SALTAR_FALLO = 20;

/**
 * Pantalla del karaoke (TV o tablet): reproduce el vídeo de YouTube de la canción actual y obedece al estado compartido.
 * Solo el dispositivo en vista "pantalla" reproduce; los móviles (mando) envían órdenes por el estado de la sala.
 * Se encarga de: cuenta atrás entre canciones, pasar a la siguiente al terminar, saltar vídeos que no se pueden
 * incrustar, pantalla completa y mantener la pantalla encendida.
 */
@Component({
  selector: 'app-karaoke-reproductor',
  standalone: true,
  imports: [CommonModule, KaraokeControlesComponent, KaraokeQrComponent],
  template: `
    <div class="space-y-3">
      <div #escenario class="relative bg-black overflow-hidden select-none"
           [ngClass]="cine ? 'fixed inset-0 z-[100]' : 'rounded-2xl shadow-2xl ring-1 ring-white/10'"
           (mousemove)="actividad()" (touchstart)="actividad()" (click)="actividad()">
        <div class="relative" [ngClass]="cine ? 'w-full h-full' : 'aspect-video w-full'">
          <!-- Aquí crea YouTube su iframe -->
          <div #destino class="absolute inset-0"></div>
          <!-- Capa que impide tocar el vídeo de YouTube directamente -->
          <div class="absolute inset-0 z-10"></div>

          <!-- Sin canción: portada con QR -->
          <div *ngIf="estado.fase === 'parado'" class="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 p-4 text-center bg-gradient-to-br from-purple-950 via-slate-950 to-indigo-950">
            <div class="text-4xl sm:text-5xl font-black tracking-wide bg-gradient-to-r from-yellow-300 via-pink-400 to-cyan-300 bg-clip-text text-transparent">🎤 KARAOKE</div>
            <div class="hidden sm:block text-slate-300 text-sm sm:text-base">
              {{ estado.cola.length ? '¡Se acabó la cola! Añade más canciones' : 'Escanea el QR y añade tu canción' }}
            </div>
            <app-karaoke-qr [codigo]="codigo" [tamano]="cine ? 240 : 150" [mostrarEnlace]="false" [editable]="false"></app-karaoke-qr>
            <div class="text-slate-400 text-xs">o entra con el código <span class="font-mono font-black text-cyan-300 text-base tracking-widest">{{ codigo }}</span></div>
          </div>

          <!-- Cuenta atrás hasta la siguiente canción -->
          <div *ngIf="estado.fase === 'intermedio' && actual" class="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 p-4 text-center bg-gradient-to-br from-indigo-950 via-purple-950 to-slate-950">
            <div class="text-xs sm:text-sm uppercase tracking-[0.3em] text-cyan-300 font-bold">Prepárate</div>
            <img [src]="miniatura(actual.videoId)" alt="" class="w-40 sm:w-56 aspect-video object-cover rounded-xl shadow-2xl ring-2 ring-white/20" />
            <div class="text-xl sm:text-3xl font-black leading-tight max-w-3xl line-clamp-2">{{ actual.titulo }}</div>
            <div class="text-base sm:text-xl text-yellow-300 font-bold">🎤 {{ actual.anadidaPor || 'Anónimo' }}</div>
            <div class="text-6xl sm:text-7xl font-black text-white tabular-nums leading-none">{{ cuenta }}</div>
            <button type="button" (click)="empezarYa()"
                    class="px-5 h-11 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-purple-950 font-black active:scale-95">▶ Empezar ya</button>
          </div>

          <!-- Reproducción bloqueada por el navegador -->
          <button *ngIf="bloqueado && estado.fase === 'reproduciendo'" type="button" (click)="desbloquear()"
                  class="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-black/70 text-white">
            <span class="text-6xl">▶</span>
            <span class="font-bold">Toca para empezar a sonar</span>
            <span class="text-xs text-slate-300">El navegador necesita un toque para activar el sonido</span>
          </button>

          <!-- Vídeo que YouTube no deja reproducir fuera de su web -->
          <div *ngIf="falloActual && actual" class="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 p-4 text-center bg-slate-950/95">
            <div class="text-4xl">⚠️</div>
            <div class="text-lg sm:text-2xl font-black">No se puede reproducir aquí</div>
            <div class="text-sm sm:text-base text-slate-200 max-w-2xl line-clamp-2">«{{ actual.titulo }}»</div>
            <div class="text-xs sm:text-sm text-rose-300 max-w-xl">{{ actual.error }}</div>
            <div class="flex flex-wrap justify-center gap-2 mt-1">
              <button type="button" (click)="abrirEnYoutube(); $event.stopPropagation()"
                      class="px-4 h-11 rounded-xl bg-red-600 hover:bg-red-500 text-white font-black active:scale-95">▶ Ver en YouTube ↗</button>
              <button type="button" (click)="reintentarFallo(); $event.stopPropagation()"
                      class="px-4 h-11 rounded-xl bg-slate-700 hover:bg-slate-600 font-bold active:scale-95">↻ Reintentar</button>
              <button type="button" (click)="saltarFallo(); $event.stopPropagation()"
                      class="px-4 h-11 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-purple-950 font-black active:scale-95">⏭ Siguiente</button>
            </div>
            <div class="text-xs text-slate-400">
              <ng-container *ngIf="cuentaFallo > 0; else sinCuentaFallo">Pasando a la siguiente en {{ cuentaFallo }} s</ng-container>
              <ng-template #sinCuentaFallo>Cuando termines de cantarla en YouTube, pulsa «Siguiente»</ng-template>
            </div>
          </div>

          <!-- Pausa -->
          <div *ngIf="estado.fase === 'pausado' && !bloqueado" class="absolute inset-0 z-20 flex items-center justify-center bg-black/40 pointer-events-none">
            <span class="text-7xl drop-shadow-lg">⏸</span>
          </div>

          <!-- Información de la canción y barra superior -->
          <div *ngIf="enCancion && actual" class="absolute top-0 inset-x-0 z-20 p-3 sm:p-4 bg-gradient-to-b from-black/80 to-transparent transition-opacity duration-300"
               [class.opacity-0]="!cine && !controlesVisibles && estado.fase === 'reproduciendo'">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <div class="text-sm sm:text-lg font-bold leading-tight line-clamp-1">{{ actual.titulo }}<span *ngIf="cine" class="font-medium text-yellow-300/90"> · 🎤 {{ actual.anadidaPor || 'Anónimo' }}</span></div>
                <div *ngIf="!cine" class="text-xs sm:text-sm text-yellow-300">🎤 {{ actual.anadidaPor || 'Anónimo' }}</div>
              </div>
              <div *ngIf="cine" class="text-right shrink-0">
                <div class="text-[10px] text-slate-300 uppercase tracking-wider">Sala</div>
                <div class="font-mono font-black text-cyan-300 tracking-widest">{{ codigo }}</div>
              </div>
            </div>

            <!-- Resumen de la cola (solo en pantalla completa y siempre visible) -->
            <div *ngIf="cine" class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs sm:text-sm">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="px-2 py-0.5 rounded-full bg-white/15 tabular-nums">Por cantar <strong>{{ resumen.restantes }}</strong></span>
                <span class="px-2 py-0.5 rounded-full bg-white/15 tabular-nums">~<strong>{{ resumen.minutos }}</strong> min</span>
              </div>
              <div class="min-w-0 flex-1 basis-56 flex items-baseline gap-2">
                <span class="text-[10px] uppercase tracking-widest text-cyan-300 font-bold shrink-0">Siguiente</span>
                <ng-container *ngIf="proxima; else sinSiguiente">
                  <span class="font-semibold truncate">{{ proxima.titulo }}</span>
                </ng-container>
                <ng-template #sinSiguiente><span class="text-slate-300">Nadie más en la cola</span></ng-template>
              </div>
            </div>
          </div>

          <!-- Aviso de la próxima canción -->
          <div *ngIf="proximaCerca && proxima" class="absolute left-3 bottom-14 sm:bottom-16 z-20 max-w-[80%] bg-black/75 backdrop-blur rounded-xl px-3 py-2 border border-cyan-400/50">
            <div class="text-[10px] uppercase tracking-widest text-cyan-300 font-bold">Siguiente</div>
            <div class="text-sm font-semibold line-clamp-1">{{ proxima.titulo }}</div>
            <div class="text-xs text-yellow-300">🎤 {{ proxima.anadidaPor || 'Anónimo' }}</div>
          </div>

          <!-- No cargó la API de YouTube -->
          <div *ngIf="errorApi" class="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-slate-950 text-center p-4">
            <div class="text-4xl">📡</div>
            <div class="font-bold">No se pudo cargar el reproductor de YouTube</div>
            <div class="text-xs text-slate-400">Comprueba la conexión a internet de este dispositivo.</div>
            <button type="button" (click)="iniciarApi()" class="px-4 h-10 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold">Reintentar</button>
          </div>

          <!-- Barra inferior: progreso, controles (en pantalla grande) y botón de pantalla completa -->
          <div *ngIf="enCancion" class="absolute bottom-0 inset-x-0 z-[35] transition-opacity duration-300"
               [class.opacity-0]="!controlesVisibles && estado.fase === 'reproduciendo'">
            <div class="bg-gradient-to-t from-black/85 to-transparent px-3 sm:px-4 pt-6 pb-2 flex flex-col gap-2">
              <div *ngIf="cine" class="flex justify-center">
                <app-karaoke-controles [estado]="estado" [codigo]="codigo" [compacto]="true"></app-karaoke-controles>
              </div>
              <div class="flex items-center gap-3">
                <span class="text-[11px] tabular-nums text-slate-200 w-10 text-right">{{ tiempo(transcurrido) }}</span>
                <div class="flex-1 h-1.5 rounded-full bg-white/25 overflow-hidden">
                  <div class="h-full bg-gradient-to-r from-yellow-400 to-pink-500" [style.width.%]="progreso()"></div>
                </div>
                <span class="text-[11px] tabular-nums text-slate-200 w-10">{{ tiempo(duracion) }}</span>
                <button type="button" (click)="alternarCine(); $event.stopPropagation()" [title]="cine ? 'Salir de pantalla completa' : 'Pantalla completa'"
                        class="w-9 h-9 rounded-lg bg-white/15 hover:bg-white/30 text-lg active:scale-95">{{ cine ? '🗗' : '⛶' }}</button>
              </div>
            </div>
          </div>

          <!-- Botón de pantalla completa cuando no hay canción activa -->
          <button *ngIf="!enCancion" type="button" (click)="alternarCine(); $event.stopPropagation()"
                  class="absolute bottom-3 right-3 z-30 w-9 h-9 rounded-lg bg-white/15 hover:bg-white/30 text-lg active:scale-95"
                  [title]="cine ? 'Salir de pantalla completa' : 'Pantalla completa'">{{ cine ? '🗗' : '⛶' }}</button>
        </div>
      </div>

      <app-karaoke-controles *ngIf="!cine" [estado]="estado" [codigo]="codigo"></app-karaoke-controles>
    </div>
  `
})
export class KaraokeReproductorComponent implements AfterViewInit, OnChanges, OnDestroy {
  @Input({ required: true }) estado!: EstadoKaraoke;
  @Input({ required: true }) codigo = '';
  /** true mientras se previsualiza un vídeo en este dispositivo: el reproductor se pausa en local. */
  @Input() silenciar = false;

  @ViewChild('escenario', { static: true }) escenario!: ElementRef<HTMLElement>;
  @ViewChild('destino', { static: true }) destino!: ElementRef<HTMLElement>;

  cine = false;
  controlesVisibles = true;
  bloqueado = false;
  errorApi = false;
  cuentaFallo = 0;
  transcurrido = 0;
  duracion = 0;
  cuenta = 0;

  private player: any = null;
  private listo = false;
  private estadoYT = -1;
  private inicioAplicado = -1;
  private videoCargado: string | null = null;
  private comandoAplicado = 0;
  private volumenAplicado = -1;
  private finEnviado = '';
  private datosCompletados = new Set<string>();
  private claveCuenta = '';
  private temporizadorCuenta: any = null;
  private temporizadorControles: any = null;
  private temporizadorAutoplay: any = null;
  private temporizadorFallo: any = null;
  private claveFallo = '';
  private uidContado = '';
  private sondeo: any = null;
  private wakeLock: any = null;
  private destruido = false;
  private readonly navegador: boolean;

  constructor(private salas: SalaService, private catalogo: KaraokeCatalogoService, private zone: NgZone, @Inject(PLATFORM_ID) plataforma: object) {
    this.navegador = isPlatformBrowser(plataforma);
  }

  get actual(): CancionKaraoke | null { return cancionActual(this.estado); }

  get proxima(): CancionKaraoke | null {
    const i = this.estado.indice + 1;
    return i >= 0 && i < this.estado.cola.length ? this.estado.cola[i] : null;
  }

  /** Resumen de lo que queda: canciones tras la actual y minutos (restando lo ya sonado de la actual). */
  get resumen(): { restantes: number; minutos: number } {
    const r = resumenPendiente(this.estado);
    const restantes = Math.max(0, r.canciones - (this.enCancion ? 1 : 0));
    const seg = Math.max(0, r.segundos - (this.enCancion ? this.transcurrido : 0));
    return { restantes, minutos: Math.ceil(seg / 60) };
  }

  /** La canción actual tiene un error de reproducción y se espera decisión (o el salto automático). */
  get falloActual(): boolean {
    return this.enCancion && !!this.actual?.error;
  }

  get enCancion(): boolean {
    return (this.estado.fase === 'reproduciendo' || this.estado.fase === 'pausado') && !!this.actual;
  }

  /** En los últimos 20 segundos se avisa de quién canta después. */
  get proximaCerca(): boolean {
    return this.estado.fase === 'reproduciendo' && this.duracion > 0 && this.duracion - this.transcurrido <= 20 && !!this.proxima;
  }

  miniatura(id: string): string { return miniaturaYoutube(id, 'mqdefault'); }
  tiempo(seg: number): string { return formatearDuracion(seg); }
  progreso(): number { return this.duracion > 0 ? Math.min(100, (this.transcurrido / this.duracion) * 100) : 0; }

  // ---------------------------------------------------------------------------
  // Ciclo de vida
  // ---------------------------------------------------------------------------

  ngAfterViewInit(): void {
    if (!this.navegador) return;
    this.iniciarApi();
    this.pedirPantallaEncendida();
    this.zone.runOutsideAngular(() => {
      this.sondeo = setInterval(() => this.sondear(), 500);
    });
    this.sincronizarCuenta();
  }

  ngOnChanges(cambios: SimpleChanges): void {
    if (!this.navegador) return;
    if (cambios['estado'] || cambios['silenciar']) {
      this.sincronizarCuenta();
      this.sincronizarFallo();
      this.aplicar();
    }
  }

  ngOnDestroy(): void {
    this.destruido = true;
    [this.temporizadorCuenta, this.temporizadorControles, this.temporizadorAutoplay].forEach(t => t && clearTimeout(t));
    if (this.temporizadorFallo) clearInterval(this.temporizadorFallo);
    if (this.sondeo) clearInterval(this.sondeo);
    try { this.player?.destroy?.(); } catch (e) { /* ya destruido */ }
    try { this.wakeLock?.release?.(); } catch (e) { /* sin wake lock */ }
    if (this.navegador && this.cine) this.salirPantallaCompleta();
  }

  // ---------------------------------------------------------------------------
  // Reproductor de YouTube
  // ---------------------------------------------------------------------------

  iniciarApi(): void {
    this.errorApi = false;
    cargarApiYoutube().then(YT => {
      if (this.destruido || this.player) return;
      this.zone.runOutsideAngular(() => this.crearReproductor(YT));
    }).catch(() => this.zone.run(() => (this.errorApi = true)));
  }

  private crearReproductor(YT: any): void {
    const hueco = document.createElement('div');
    hueco.style.width = '100%';
    hueco.style.height = '100%';
    this.destino.nativeElement.appendChild(hueco);
    this.player = new YT.Player(hueco, {
      width: '100%',
      height: '100%',
      host: 'https://www.youtube-nocookie.com',
      playerVars: {
        autoplay: 1, controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, modestbranding: 1,
        playsinline: 1, rel: 0, origin: window.location.origin
      },
      events: {
        onReady: () => this.zone.run(() => this.alEstarListo()),
        onStateChange: (e: any) => this.zone.run(() => this.alCambiarEstado(e.data)),
        onError: (e: any) => this.zone.run(() => this.alFallar(e.data))
      }
    });
  }

  private alEstarListo(): void {
    this.listo = true;
    this.comandoAplicado = this.estado.comando?.id ?? 0;
    this.aplicar();
  }

  private alCambiarEstado(codigoEstado: number): void {
    this.estadoYT = codigoEstado;
    if (codigoEstado === 1) {
      this.bloqueado = false;
      this.contarReproduccion();
      this.completarDatos();
      // Si el estado compartido dice "pausa" (por ejemplo, al recargar), se pausa en cuanto arranca
      if (this.estado.fase === 'pausado' || this.silenciar) this.player?.pauseVideo?.();
    } else if (codigoEstado === 0) {
      this.terminada();
    }
  }

  private alFallar(codigoError: number): void {
    const c = this.actual;
    if (!c || this.videoCargado !== c.videoId) return;
    const motivo = MOTIVOS_ERROR[codigoError] || 'Error al reproducir el vídeo';
    const uid = c.uid;
    void this.salas.mutarKaraoke(this.codigo, est => marcarErrorCancion(est, uid, motivo), false);
  }

  /** Si la canción se añadió sin título o sin duración, se completan con lo que informa el reproductor. */
  private completarDatos(): void {
    const c = this.actual;
    const p = this.player;
    if (!c || !p || this.videoCargado !== c.videoId) return;
    if (!c.sinTitulo && c.duracionSeg > 0) return;
    if (this.datosCompletados.has(c.uid)) return;
    const info = (typeof p.getVideoData === 'function' ? p.getVideoData() : null) || {};
    const titulo = String(info.title || '').trim();
    const duracionSeg = Math.round(Number(p.getDuration?.() || 0));
    if (!titulo && !duracionSeg) return;
    this.datosCompletados.add(c.uid);
    const uid = c.uid;
    const canal = String(info.author || '');
    void this.salas.mutarKaraoke(this.codigo, est => completarDatosCancion(est, uid, { titulo, canal, duracionSeg }), false);
  }

  private terminada(): void {
    const c = this.actual;
    if (!c) return;
    const inicioId = this.estado.inicioId;
    const clave = `${c.uid}:${inicioId}`;
    if (this.finEnviado === clave) return;
    this.finEnviado = clave;
    const uid = c.uid;
    void this.salas.mutarKaraoke(this.codigo, est => terminadaCancion(est, uid, inicioId), false);
  }

  /** Suma una reproducción en el catálogo cuando la canción suena de verdad (reiniciar la misma no vuelve a sumar). */
  private contarReproduccion(): void {
    const c = this.actual;
    if (!c || this.estado.fase !== 'reproduciendo' || this.silenciar || c.error) return;
    if (this.uidContado === c.uid) return;
    this.uidContado = c.uid;
    this.catalogo.registrarReproduccion({ videoId: c.videoId, titulo: c.titulo, canal: c.canal, duracionSeg: c.duracionSeg, sinTitulo: c.sinTitulo });
  }

  private sonando(): boolean {
    return this.estadoYT === 1 || this.estadoYT === 3;
  }

  /** Lleva el reproductor al estado compartido (canción, pausa, volumen, saltos de tiempo). */
  private aplicar(): void {
    const p = this.player;
    if (!p || !this.listo) return;
    const est = this.estado;
    if (est.volumen !== this.volumenAplicado) {
      try { p.setVolume(est.volumen); } catch (e) { /* aún no listo */ }
      this.volumenAplicado = est.volumen;
    }
    const c = this.actual;
    const activa = !!c && (est.fase === 'reproduciendo' || est.fase === 'pausado');
    if (!activa || !c) {
      this.uidContado = '';
      if (this.videoCargado) {
        try { p.stopVideo(); } catch (e) { /* ignorar */ }
        this.videoCargado = null;
        this.inicioAplicado = -1;
        this.estadoYT = -1;
        this.transcurrido = 0;
        this.duracion = 0;
        this.bloqueado = false;
      }
      return;
    }

    if (this.inicioAplicado !== est.inicioId || this.videoCargado !== c.videoId) {
      this.inicioAplicado = est.inicioId;
      this.videoCargado = c.videoId;
      this.comandoAplicado = est.comando?.id ?? 0;
      this.finEnviado = '';
      this.bloqueado = false;
      this.transcurrido = 0;
      this.duracion = 0;
      if (est.fase === 'pausado' || this.silenciar) {
        p.cueVideoById({ videoId: c.videoId, startSeconds: 0 });
      } else {
        p.loadVideoById({ videoId: c.videoId, startSeconds: 0 });
        this.vigilarAutoplay();
      }
      try { p.setVolume(est.volumen); } catch (e) { /* ignorar */ }
      return;
    }

    if (this.silenciar) {
      if (this.sonando()) p.pauseVideo();
      return;
    }
    if (c.error) return; // vídeo no reproducible: no se insiste
    if (est.fase === 'reproduciendo') {
      if (!this.sonando()) p.playVideo();
    } else if (this.sonando()) {
      p.pauseVideo();
    }

    if (est.comando && est.comando.id !== this.comandoAplicado) {
      this.comandoAplicado = est.comando.id;
      const total = Number(p.getDuration?.() || 0);
      const destino = Math.max(0, Number(p.getCurrentTime?.() || 0) + est.comando.delta);
      p.seekTo(total > 0 ? Math.min(destino, total - 1) : destino, true);
    }
  }

  /** Si pasados unos segundos no suena nada, el navegador ha bloqueado el autoplay: se pide un toque. */
  private vigilarAutoplay(): void {
    if (this.temporizadorAutoplay) clearTimeout(this.temporizadorAutoplay);
    this.temporizadorAutoplay = setTimeout(() => {
      if (this.estado.fase === 'reproduciendo' && !this.silenciar && !this.sonando() && this.videoCargado) this.bloqueado = true;
    }, 3500);
  }

  desbloquear(): void {
    this.bloqueado = false;
    try { this.player?.playVideo?.(); } catch (e) { /* ignorar */ }
  }

  /** Lee el tiempo del vídeo sin provocar detección de cambios salvo que cambie el segundo. */
  private sondear(): void {
    const p = this.player;
    if (!p || !this.listo || typeof p.getCurrentTime !== 'function') return;
    const t = Math.floor(Number(p.getCurrentTime()) || 0);
    const d = Math.floor(Number(p.getDuration()) || 0);
    if (t !== this.transcurrido || d !== this.duracion) {
      this.zone.run(() => {
        this.transcurrido = t;
        this.duracion = d;
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Cuenta atrás entre canciones
  // ---------------------------------------------------------------------------

  private sincronizarCuenta(): void {
    const c = this.actual;
    const clave = this.estado.fase === 'intermedio' && c ? `${c.uid}:${this.estado.indice}` : '';
    if (clave === this.claveCuenta) return;
    this.claveCuenta = clave;
    if (this.temporizadorCuenta) clearInterval(this.temporizadorCuenta);
    this.temporizadorCuenta = null;
    if (!clave) {
      this.cuenta = 0;
      return;
    }
    this.cuenta = PAUSA_ENTRE_CANCIONES_SEG;
    this.temporizadorCuenta = setInterval(() => {
      this.cuenta -= 1;
      if (this.cuenta <= 0) {
        clearInterval(this.temporizadorCuenta);
        this.temporizadorCuenta = null;
        this.cuenta = 0;
        this.empezarYa();
      }
    }, 1000);
  }

  /** Cuenta atrás para pasar sola a la siguiente cuando una canción no se puede reproducir (solo en este dispositivo). */
  private sincronizarFallo(): void {
    const c = this.actual;
    const clave = this.falloActual && c ? `${c.uid}:${this.estado.inicioId}` : '';
    if (clave === this.claveFallo) return;
    this.claveFallo = clave;
    if (this.temporizadorFallo) clearInterval(this.temporizadorFallo);
    this.temporizadorFallo = null;
    if (!clave) {
      this.cuentaFallo = 0;
      return;
    }
    this.cuentaFallo = SEGUNDOS_ANTES_DE_SALTAR_FALLO;
    this.temporizadorFallo = setInterval(() => {
      this.cuentaFallo -= 1;
      if (this.cuentaFallo <= 0) {
        clearInterval(this.temporizadorFallo);
        this.temporizadorFallo = null;
        this.cuentaFallo = 0;
        this.saltarFallo();
      }
    }, 1000);
  }

  private detenerCuentaFallo(): void {
    if (this.temporizadorFallo) clearInterval(this.temporizadorFallo);
    this.temporizadorFallo = null;
    this.cuentaFallo = 0;
  }

  abrirEnYoutube(): void {
    const c = this.actual;
    if (!c) return;
    this.detenerCuentaFallo(); // se queda esperando a que se pulse «Siguiente»
    window.open(`https://www.youtube.com/watch?v=${encodeURIComponent(c.videoId)}`, '_blank', 'noopener');
  }

  saltarFallo(): void {
    const c = this.actual;
    if (!c) return;
    const uid = c.uid;
    this.detenerCuentaFallo();
    void this.salas.mutarKaraoke(this.codigo, est => saltarCancionConError(est, uid), false);
  }

  reintentarFallo(): void {
    const c = this.actual;
    if (!c) return;
    const uid = c.uid;
    this.detenerCuentaFallo();
    void this.salas.mutarKaraoke(this.codigo, est => reintentarCancion(est, uid), false);
  }

  async empezarYa(): Promise<void> {
    const c = this.actual;
    if (!c || this.estado.fase !== 'intermedio') return;
    const uid = c.uid;
    const ok = await this.salas.mutarKaraoke(this.codigo, est => empezarTrasIntermedio(est, uid), false);
    // Si no se pudo (sin conexión) o ya lo inició otro dispositivo, se reevalúa para no quedar atascado
    if (!ok && !this.destruido) {
      this.claveCuenta = '';
      setTimeout(() => this.sincronizarCuenta(), 1500);
    }
  }

  // ---------------------------------------------------------------------------
  // Pantalla completa, controles y pantalla encendida
  // ---------------------------------------------------------------------------

  actividad(): void {
    this.controlesVisibles = true;
    if (this.temporizadorControles) clearTimeout(this.temporizadorControles);
    this.temporizadorControles = setTimeout(() => (this.controlesVisibles = false), 4000);
  }

  alternarCine(): void {
    this.cine = !this.cine;
    if (this.cine) {
      const el: any = this.escenario.nativeElement;
      try {
        const r = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen?.();
        if (r && typeof r.catch === 'function') r.catch(() => { /* se queda en modo ventana grande */ });
      } catch (e) { /* se queda en modo ventana grande */ }
      this.actividad();
    } else {
      this.salirPantallaCompleta();
    }
  }

  private salirPantallaCompleta(): void {
    const d: any = document;
    try {
      if (d.fullscreenElement || d.webkitFullscreenElement) {
        const r = d.exitFullscreen ? d.exitFullscreen() : d.webkitExitFullscreen?.();
        if (r && typeof r.catch === 'function') r.catch(() => { /* ignorar */ });
      }
    } catch (e) { /* ignorar */ }
  }

  @HostListener('document:fullscreenchange')
  alCambiarPantallaCompleta(): void {
    if (this.cine && !document.fullscreenElement) this.cine = false;
  }

  @HostListener('document:keydown.escape')
  alPulsarEscape(): void {
    if (this.cine) this.cine = false;
  }

  @HostListener('document:visibilitychange')
  alCambiarVisibilidad(): void {
    if (document.visibilityState === 'visible') this.pedirPantallaEncendida();
  }

  private async pedirPantallaEncendida(): Promise<void> {
    try {
      const nav: any = navigator;
      if (nav.wakeLock && !this.destruido) this.wakeLock = await nav.wakeLock.request('screen');
    } catch (e) { /* no disponible o denegado */ }
  }
}
