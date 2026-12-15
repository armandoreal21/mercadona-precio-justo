import { Component, EventEmitter, Input, OnDestroy, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { EstadoKaraoke } from '../../core/models/sala.model';
import { SalaService } from '../../sala.service';
import { ErrorYoutube, KaraokeYoutubeService, ResultadoYoutube } from './karaoke-youtube.service';
import { ErrorVideo, KaraokeMetadatosService } from './karaoke-metadatos.service';
import { KaraokeCatalogoService } from './karaoke-catalogo.service';
import { anadirCancion, duracionOGuion, extraerVideoId } from './karaoke.logic';

/**
 * Añadir canciones. Funciona SIN clave de API: se pega el enlace de YouTube, la app lee el título y la duración
 * y muestra una ficha para previsualizar y añadir. Si hay clave de API configurada (opcional), también busca por texto.
 */
@Component({
  selector: 'app-karaoke-buscador',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="space-y-3">
      <form (ngSubmit)="accionPrincipal()" class="space-y-2">
        <div class="flex gap-2">
          <div class="flex-1 min-w-0 relative">
            <input #searchInput [(ngModel)]="texto" name="texto" (ngModelChange)="alEscribir()" (keydown.enter)="accionPrincipal(); searchInput.blur()" 
                   type="text" autocomplete="off" inputmode="text"
                   enterkeyhint="go"
                   [placeholder]="yt.disponible() ? 'Enlace de YouTube o canción…' : 'Pega aquí el enlace de YouTube…'"
                   class="w-full bg-slate-800 border-2 border-slate-600 rounded-xl px-3 py-2.5 pr-10 text-white focus:outline-none focus:border-yellow-400 transition" />
            <button *ngIf="texto" type="button" (click)="texto = ''; searchInput.focus()" aria-label="Borrar" title="Borrar"
                    class="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-lg leading-none">✕</button>
          </div>
          <button type="submit" [disabled]="buscando || !texto.trim()"
                  class="px-4 rounded-xl bg-gradient-to-r from-yellow-400 to-amber-500 text-purple-950 text-sm font-black disabled:opacity-40 active:scale-95 transition">
            Buscar
          </button>
        </div>
        <label *ngIf="yt.disponible()" class="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
          <input type="checkbox" [(ngModel)]="soloKaraoke" name="soloKaraoke" class="accent-yellow-400 w-4 h-4" />
          Buscar versiones karaoke (instrumental con letra)
        </label>
      </form>

      <div *ngIf="aviso" class="text-sm bg-emerald-900/40 border border-emerald-500/60 text-emerald-200 rounded-xl p-3 flex items-start gap-2">
        <span class="text-lg leading-none">✔</span>
        <span class="min-w-0"><strong>{{ avisoTitulo }}:</strong> <span class="break-words">{{ aviso }}</span></span>
      </div>
      <div *ngIf="error" class="text-sm bg-rose-900/40 border border-rose-600/60 text-rose-200 rounded-xl p-3">{{ error }}</div>
      <div *ngIf="buscando" class="text-center text-slate-400 text-sm py-6">{{ mensajeCarga }}</div>
      <div *ngIf="resultados && resultados.length === 0 && !buscando && !error" class="text-center text-slate-400 text-sm py-6">
        No hay resultados reproducibles. Prueba con otras palabras{{ soloKaraoke ? ' o desmarca «versiones karaoke»' : '' }}.
      </div>

      <ul *ngIf="resultados && resultados.length" class="space-y-2.5">
        <li *ngFor="let r of resultados; trackBy: porId" class="bg-slate-800 border border-slate-700 rounded-xl p-2.5">
          <div class="flex gap-2.5">
            <div class="relative shrink-0 self-start">
              <img [src]="r.miniatura" alt="" loading="lazy" class="w-28 h-[63px] object-cover rounded-lg bg-slate-900" />
              <span class="absolute bottom-1 right-1 bg-black/85 text-[10px] px-1 rounded tabular-nums">{{ duracion(r.duracionSeg) }}</span>
            </div>
            <div class="min-w-0 flex-1">
              <div class="text-sm font-semibold leading-tight line-clamp-2" [title]="r.titulo">{{ r.titulo }}</div>
              <div *ngIf="r.canal" class="text-[11px] text-slate-400 mt-0.5 truncate">{{ r.canal }}</div>
              <div *ngIf="detalle(r)" class="text-[11px] text-slate-500">{{ detalle(r) }}</div>
              <div *ngIf="r.bloqueado" class="text-[11px] text-amber-300 mt-0.5 leading-snug">
                ⚠ YouTube no deja reproducirlo aquí. Puedes añadirla: al llegar su turno se ofrecerá verla en YouTube.
              </div>
              <div *ngIf="r.sinTitulo" class="text-[10px] text-amber-300 mt-0.5">No se pudo leer el título; se completará al reproducirla.</div>
              <div *ngIf="veces(r) > 0" class="text-[10px] text-cyan-300 mt-0.5">Ya está en la cola ({{ veces(r) }})</div>
            </div>
          </div>

          <details *ngIf="r.descripcion" class="mt-2">
            <summary class="cursor-pointer text-[11px] text-cyan-300 hover:text-cyan-200 select-none">Descripción</summary>
            <p class="mt-1 text-[11px] text-slate-300 whitespace-pre-line break-words max-h-36 overflow-auto bg-slate-900/70 rounded-lg p-2">{{ r.descripcion }}</p>
          </details>

          <div class="mt-2 flex gap-1.5 flex-wrap items-center">
            <button type="button" (click)="previsualizar(r)"
                    class="px-3 h-9 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs font-semibold active:scale-95">👁 Previsualizar</button>
            <button type="button" (click)="anadir(r, 'final')"
                    class="px-3 h-9 rounded-lg bg-yellow-400 hover:bg-yellow-300 text-purple-950 text-xs font-black active:scale-95">➕ A la cola</button>
            <button type="button" (click)="anadir(r, 'siguiente')"
                    class="px-3 h-9 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-black active:scale-95">⏭ La siguiente</button>
            <span *ngIf="recien[r.videoId]" class="text-xs font-bold text-emerald-300">✔ Añadida</span>
          </div>
        </li>
      </ul>
    </div>

    <!-- Previsualización -->
    <div *ngIf="previa" class="fixed inset-0 z-[120] flex items-center justify-center p-3">
      <div class="absolute inset-0 bg-black/80" (click)="cerrarPrevia()"></div>
      <div class="relative w-full max-w-2xl bg-slate-900 border border-slate-600 rounded-2xl shadow-2xl p-3 sm:p-4 max-h-[95vh] overflow-auto">
        <div class="aspect-video w-full rounded-xl overflow-hidden bg-black">
          <iframe *ngIf="urlPrevia" [src]="urlPrevia" class="w-full h-full" title="Previsualización"
                  allow="autoplay; encrypted-media; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
        </div>
        <div class="mt-3">
          <div class="font-bold leading-tight">{{ previa.titulo }}</div>
          <div class="text-xs text-slate-400 mt-0.5">{{ previa.canal }}<span *ngIf="previa.canal"> · </span>{{ duracion(previa.duracionSeg) }}</div>
          <details *ngIf="previa.descripcion" class="mt-2">
            <summary class="cursor-pointer text-xs text-cyan-300 select-none">Descripción</summary>
            <p class="mt-1 text-xs text-slate-300 whitespace-pre-line break-words max-h-40 overflow-auto bg-slate-950/60 rounded-lg p-2">{{ previa.descripcion }}</p>
          </details>
        </div>
        <div class="mt-3 flex gap-2 flex-wrap">
          <button type="button" (click)="anadir(previa, 'final'); cerrarPrevia()"
                  class="px-4 h-10 rounded-lg bg-yellow-400 hover:bg-yellow-300 text-purple-950 text-sm font-black">➕ A la cola</button>
          <button type="button" (click)="anadir(previa, 'siguiente'); cerrarPrevia()"
                  class="px-4 h-10 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-sm font-black">⏭ La siguiente</button>
          <button type="button" (click)="cerrarPrevia()"
                  class="px-4 h-10 rounded-lg bg-slate-700 hover:bg-slate-600 text-sm font-semibold ml-auto">Cerrar</button>
        </div>
      </div>
    </div>
  `
})
export class KaraokeBuscadorComponent implements OnDestroy {
  @Input({ required: true }) estado!: EstadoKaraoke;
  @Input({ required: true }) codigo = '';
  @Input() usuario = '';
  /** Avisa de que se abre o cierra la previsualización (la pantalla pausa su reproductor mientras tanto). */
  @Output() previsualizando = new EventEmitter<boolean>();

  texto = '';
  soloKaraoke = true;
  buscando = false;
  mensajeCarga = '';
  resultados: ResultadoYoutube[] | null = null;
  error: string | null = null;
  aviso: string | null = null;
  private desdeEnlace = false;
  avisoTitulo = '';
  private temporizadorAviso: any = null;
  recien: Record<string, boolean> = {};
  previa: ResultadoYoutube | null = null;
  urlPrevia: SafeResourceUrl | null = null;

  private ultimoVideoId = '';
  private ticket = 0;

  constructor(
    public yt: KaraokeYoutubeService,
    private meta: KaraokeMetadatosService,
    private salas: SalaService,
    private catalogo: KaraokeCatalogoService,
    private sanitizer: DomSanitizer
  ) {}

  ngOnDestroy(): void {
    clearTimeout(this.temporizadorAviso);
    if (this.previa) this.previsualizando.emit(false);
  }

  porId(_: number, r: ResultadoYoutube): string { return r.videoId; }
  duracion(seg: number): string { return duracionOGuion(seg); }
  esEnlace(): boolean { return !!extraerVideoId(this.texto); }

  detalle(r: ResultadoYoutube): string {
    const partes: string[] = [];
    const anio = r.publicadoEn ? new Date(r.publicadoEn).getFullYear() : 0;
    if (anio) partes.push(String(anio));
    if (r.vistas != null) partes.push(`${this.compactar(r.vistas)} visualizaciones`);
    return partes.join(' · ');
  }

  private compactar(n: number): string {
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace('.0', '') + ' M';
    if (n >= 1e3) return Math.round(n / 1e3) + ' mil';
    return String(n);
  }

  /** Veces que el vídeo ya está pendiente de cantar o sonando. */
  veces(r: ResultadoYoutube): number {
    const desde = Math.max(0, this.estado.fase === 'parado' ? this.estado.indice + 1 : this.estado.indice);
    return this.estado.cola.filter((c, i) => i >= desde && c.videoId === r.videoId).length;
  }

  // --- Entrada de texto ---

  /** Al pegar o escribir un enlace de YouTube se lee el vídeo automáticamente. */
  alEscribir(): void {
    const id = extraerVideoId(this.texto);
    if (id && id !== this.ultimoVideoId) void this.leerEnlace(id);
  }

  /** Botón Buscar o Enter: lee el enlace pegado o, si hay clave de API, busca por texto. */
  accionPrincipal(): void {
    const id = extraerVideoId(this.texto);
    if (id) void this.leerEnlace(id, true);
    else if (this.yt.disponible()) void this.buscarConApi();
    else this.error = 'Pega un enlace de YouTube (Compartir → Copiar enlace).';
  }

  // --- Resolución de enlaces (sin clave) ---

  private async leerEnlace(id: string, forzar = false): Promise<void> {
    if (!forzar && id === this.ultimoVideoId) return;
    this.ultimoVideoId = id;
    const mio = ++this.ticket;
    this.buscando = true;
    this.mensajeCarga = 'Leyendo el vídeo…';
    this.error = null;
    this.aviso = null;
    try {
      const datos = await this.meta.obtener(id);
      if (mio !== this.ticket) return;
      // El enlace pegado se muestra como una ficha para elegir: previsualizar, a la cola o la siguiente
      this.resultados = [datos];
      this.desdeEnlace = true;
    } catch (e) {
      if (mio !== this.ticket) return;
      this.resultados = [];
      this.error = e instanceof ErrorVideo ? e.message : 'No se pudo leer ese vídeo. Comprueba el enlace.';
    } finally {
      if (mio === this.ticket) this.buscando = false;
    }
  }

  // --- Búsqueda con la API (opcional) ---

  private async buscarConApi(): Promise<void> {
    const consulta = this.texto.trim();
    if (!consulta || this.buscando) return;
    const mio = ++this.ticket;
    this.buscando = true;
    this.mensajeCarga = 'Buscando en YouTube…';
    this.desdeEnlace = false;
    this.error = null;
    try {
      const lista = await this.yt.buscar(consulta, this.soloKaraoke);
      if (mio === this.ticket) this.resultados = lista;
    } catch (e) {
      if (mio !== this.ticket) return;
      this.resultados = this.resultados ?? [];
      this.error = (e instanceof ErrorYoutube ? e.message : 'No se pudo buscar en YouTube.') + ' Prueba a pegar el enlace del vídeo.';
    } finally {
      if (mio === this.ticket) this.buscando = false;
    }
  }

  // --- Cola y previsualización ---

  private mostrarAviso(texto: string, posicion: 'final' | 'siguiente' = 'final'): void {
    this.avisoTitulo = posicion === 'siguiente' ? 'Será la siguiente' : 'Añadida a la cola';
    this.aviso = texto;
    clearTimeout(this.temporizadorAviso);
    this.temporizadorAviso = setTimeout(() => { this.aviso = null; }, 5000);
  }

  async anadir(r: ResultadoYoutube, posicion: 'final' | 'siguiente'): Promise<boolean> {
    const ok = await this.salas.mutarKaraoke(this.codigo, est => anadirCancion(est, {
      videoId: r.videoId,
      titulo: r.titulo,
      canal: r.canal,
      duracionSeg: r.duracionSeg,
      anadidaPor: this.usuario || 'Invitado',
      sinTitulo: r.sinTitulo
    }, posicion));
    if (!ok) return false;
    // Solo los vídeos que YouTube deja reproducir entran en el catálogo
    if (!r.bloqueado) {
      this.catalogo.registrar({ videoId: r.videoId, titulo: r.titulo, canal: r.canal, duracionSeg: r.duracionSeg, sinTitulo: r.sinTitulo });
    }
    this.recien[r.videoId] = true;
    setTimeout(() => delete this.recien[r.videoId], 2500);
    this.mostrarAviso(r.sinTitulo ? 'Vídeo de YouTube (el título se completará al reproducirla)' : r.titulo, posicion);
    if (this.desdeEnlace) {
      // La ficha de un enlace ya cumplió su función: se libera el campo para pegar otro
      this.desdeEnlace = false;
      this.texto = '';
      this.ultimoVideoId = '';
      this.resultados = null;
    }
    return true;
  }

  previsualizar(r: ResultadoYoutube): void {
    if (!/^[\w-]{11}$/.test(r.videoId)) return;
    this.previa = r;
    this.urlPrevia = this.sanitizer.bypassSecurityTrustResourceUrl(
      `https://www.youtube-nocookie.com/embed/${r.videoId}?autoplay=1&rel=0&playsinline=1&modestbranding=1`
    );
    this.previsualizando.emit(true);
  }

  cerrarPrevia(): void {
    if (!this.previa) return;
    this.previa = null;
    this.urlPrevia = null;
    this.previsualizando.emit(false);
  }
}
