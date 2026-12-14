import { Component, EventEmitter, Input, OnDestroy, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { EstadoKaraoke } from '../../core/models/sala.model';
import { SalaService } from '../../sala.service';
import { anadirCancion, anadirYCantar, duracionOGuion, miniaturaYoutube } from './karaoke.logic';
import {
  CATEGORIAS_CATALOGO, CategoriaCatalogo, ETIQUETA_SIN_CLASIFICAR, EntradaCatalogo, KaraokeCatalogoService
} from './karaoke-catalogo.service';

type OrdenCatalogo = 'masCantadas' | 'az' | 'recientes' | 'masSinSonar';

const ORDENES: ReadonlyArray<{ clave: OrdenCatalogo; etiqueta: string }> = [
  { clave: 'masCantadas', etiqueta: 'Más cantadas' },
  { clave: 'az', etiqueta: 'A → Z' },
  { clave: 'recientes', etiqueta: 'Recién añadidas' },
  { clave: 'masSinSonar', etiqueta: 'Más tiempo sin sonar' }
];

function normalizar(texto: string): string {
  return (texto || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function porTitulo(a: EntradaCatalogo, b: EntradaCatalogo): number {
  return a.titulo.localeCompare(b.titulo, 'es', { sensitivity: 'base' });
}

/**
 * Catálogo: canciones válidas que han pasado por la cola, con su contador de reproducciones y su categoría.
 * Permite buscar por título o canal, ordenar, filtrar por categoría y usarlas igual que en «Añadir».
 */
@Component({
  selector: 'app-karaoke-catalogo',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="space-y-3">
      <input [(ngModel)]="texto" type="search" autocomplete="off" placeholder="Buscar por título o canal…"
             class="w-full bg-slate-800 border-2 border-slate-600 rounded-xl px-3 py-2.5 text-white focus:outline-none focus:border-yellow-400 transition" />

      <div class="grid grid-cols-2 gap-2">
        <select [(ngModel)]="orden" aria-label="Ordenar por"
                class="min-w-0 bg-slate-800 border-2 border-slate-600 rounded-xl px-2 h-10 text-sm text-white focus:outline-none focus:border-yellow-400">
          <option *ngFor="let o of ordenes" [ngValue]="o.clave">{{ o.etiqueta }}</option>
        </select>
        <select [(ngModel)]="filtro" aria-label="Filtrar por categoría"
                class="min-w-0 bg-slate-800 border-2 border-slate-600 rounded-xl px-2 h-10 text-sm text-white focus:outline-none focus:border-yellow-400">
          <option *ngFor="let f of opcionesFiltro()" [ngValue]="f.clave">{{ f.etiqueta }} ({{ f.total }})</option>
        </select>
      </div>

      <div class="flex items-center justify-between gap-2">
        <div class="text-xs text-slate-400">
          <span class="font-bold text-white">{{ visibles().length }}</span>
          canción{{ visibles().length === 1 ? '' : 'es' }}
          <span class="text-slate-500"> · guardado en este dispositivo</span>
        </div>
        <button type="button" (click)="catalogo.exportar()" [disabled]="catalogo.lista().length === 0"
                class="px-2.5 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-[11px] font-semibold disabled:opacity-40">
          ⬇ Exportar JSON
        </button>
      </div>

      <div *ngIf="aviso" class="text-sm bg-emerald-900/40 border border-emerald-500/60 text-emerald-200 rounded-xl p-3 flex items-start gap-2">
        <span class="text-lg leading-none">✔</span>
        <span class="min-w-0"><strong>{{ avisoTitulo }}:</strong> <span class="break-words">{{ aviso }}</span></span>
      </div>

      <div *ngIf="catalogo.lista().length === 0"
           class="text-center py-10 px-4 rounded-2xl border-2 border-dashed border-slate-700 text-slate-400 text-sm">
        <div class="text-4xl mb-2">📚</div>
        El catálogo está vacío.<br />Las canciones se guardan solas al añadirlas a la cola desde «Añadir».
      </div>
      <div *ngIf="catalogo.lista().length > 0 && visibles().length === 0" class="text-center text-slate-400 text-sm py-6">
        Ninguna canción coincide con la búsqueda o el filtro.
      </div>

      <ul class="space-y-2.5">
        <li *ngFor="let e of visibles(); trackBy: porId" class="bg-slate-800 border border-slate-700 rounded-xl p-2.5">
          <div class="flex gap-2.5">
            <div class="relative shrink-0 self-start">
              <img [src]="miniatura(e.videoId)" alt="" loading="lazy" class="w-28 h-[63px] object-cover rounded-lg bg-slate-900" />
              <span class="absolute bottom-1 right-1 bg-black/85 text-[10px] px-1 rounded tabular-nums">{{ duracion(e.duracionSeg) }}</span>
            </div>
            <div class="min-w-0 flex-1">
              <div class="text-sm font-semibold leading-tight line-clamp-2" [title]="e.titulo">{{ e.titulo }}</div>
              <div *ngIf="e.canal" class="text-[11px] text-slate-400 mt-0.5 truncate">{{ e.canal }}</div>
              <div class="flex flex-wrap items-center gap-1.5 mt-1">
                <span class="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-900 text-cyan-300 tabular-nums">
                  🎤 {{ e.reproducciones }} {{ e.reproducciones === 1 ? 'vez' : 'veces' }}
                </span>
                <span class="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-900"
                      [ngClass]="e.categoria ? 'text-yellow-300' : 'text-slate-500'">{{ catalogo.etiquetaCategoria(e.categoria) }}</span>
                <span *ngIf="veces(e) > 0" class="text-[10px] text-cyan-300">En la cola ({{ veces(e) }})</span>
              </div>
            </div>
          </div>

          <div class="mt-2 flex gap-1.5 flex-wrap items-center">
            <button type="button" (click)="previsualizar(e)"
                    class="px-3 h-9 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs font-semibold active:scale-95">👁 Previsualizar</button>
            <button type="button" (click)="anadir(e, 'final')"
                    class="px-3 h-9 rounded-lg bg-yellow-400 hover:bg-yellow-300 text-purple-950 text-xs font-black active:scale-95">➕ A la cola</button>
            <button type="button" (click)="anadir(e, 'siguiente')"
                    class="px-3 h-9 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-black active:scale-95">⏭ La siguiente</button>
            <button type="button" (click)="cantarAhora(e)"
                    class="px-3 h-9 rounded-lg bg-pink-500 hover:bg-pink-400 text-white text-xs font-black active:scale-95">▶ Cantar ahora</button>
            <button type="button" (click)="abrirDetalle(e)"
                    class="px-3 h-9 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs font-semibold active:scale-95 ml-auto">ℹ Detalle</button>
          </div>
        </li>
      </ul>
    </div>

    <!-- Detalle: categoría, título y eliminar -->
    <div *ngIf="sel" class="fixed inset-0 z-[120] flex items-end sm:items-center justify-center sm:p-3">
      <div class="absolute inset-0 bg-black/80" (click)="cerrarDetalle()"></div>
      <div class="relative w-full max-w-md bg-slate-900 border border-slate-600 rounded-t-2xl sm:rounded-2xl shadow-2xl p-4 max-h-[92vh] overflow-auto space-y-3">
        <div class="flex gap-3 items-start">
          <img [src]="miniatura(sel.videoId)" alt="" class="w-28 h-[63px] object-cover rounded-lg bg-slate-800 shrink-0" />
          <div class="min-w-0 text-xs text-slate-400">
            <div *ngIf="sel.canal" class="truncate">{{ sel.canal }}</div>
            <div>Duración {{ duracion(sel.duracionSeg) }}</div>
            <div class="text-cyan-300 font-semibold">🎤 {{ sel.reproducciones }} {{ sel.reproducciones === 1 ? 'vez' : 'veces' }}</div>
          </div>
        </div>

        <label class="block">
          <span class="text-[11px] uppercase tracking-wider text-slate-400 font-bold">Título</span>
          <input [(ngModel)]="tituloEdit" (blur)="guardarTitulo()" (keyup.enter)="guardarTitulo()" maxlength="200"
                 class="mt-1 w-full bg-slate-800 border-2 border-slate-600 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-yellow-400" />
        </label>

        <label class="block">
          <span class="text-[11px] uppercase tracking-wider text-slate-400 font-bold">Categoría</span>
          <select [ngModel]="sel.categoria ?? ''" (ngModelChange)="cambiarCategoria($event)"
                  class="mt-1 w-full bg-slate-800 border-2 border-slate-600 rounded-xl px-3 h-11 text-sm text-white focus:outline-none focus:border-yellow-400">
            <option value="">{{ etiquetaSinClasificar }}</option>
            <option *ngFor="let c of categorias" [value]="c.clave">{{ c.etiqueta }}</option>
          </select>
        </label>

        <div class="text-[11px] text-slate-500 space-y-0.5">
          <div>Última vez cantada: {{ sel.ultimaReproduccion ? fecha(sel.ultimaReproduccion) : 'nunca' }}</div>
          <div>Añadida al catálogo: {{ fecha(sel.creadoEn) }}</div>
        </div>

        <div class="flex gap-2 pt-1">
          <button type="button" (click)="eliminar()"
                  class="px-3 h-10 rounded-xl bg-rose-900/60 hover:bg-rose-800 border border-rose-700/60 text-sm font-semibold text-rose-200 active:scale-95">🗑 Eliminar</button>
          <button type="button" (click)="cerrarDetalle()"
                  class="flex-1 h-10 rounded-xl bg-slate-700 hover:bg-slate-600 text-sm font-semibold active:scale-95">Cerrar</button>
        </div>
      </div>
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
export class KaraokeCatalogoComponent implements OnDestroy {
  @Input({ required: true }) estado!: EstadoKaraoke;
  @Input({ required: true }) codigo = '';
  @Input() usuario = '';
  /** Avisa de que se abre o cierra la previsualización (la pantalla pausa su reproductor mientras tanto). */
  @Output() previsualizando = new EventEmitter<boolean>();

  readonly ordenes = ORDENES;
  readonly categorias = CATEGORIAS_CATALOGO;
  readonly etiquetaSinClasificar = ETIQUETA_SIN_CLASIFICAR;

  texto = '';
  orden: OrdenCatalogo = 'masCantadas';
  /** 'todas', 'sinClasificar' o la clave de una categoría. */
  filtro = 'todas';

  sel: EntradaCatalogo | null = null;
  tituloEdit = '';
  previa: EntradaCatalogo | null = null;
  urlPrevia: SafeResourceUrl | null = null;
  aviso: string | null = null;
  avisoTitulo = '';
  private temporizadorAviso: any = null;

  // Cachés: la lista solo se recalcula si cambian el catálogo, el texto, el orden o el filtro
  private cacheOrigen: EntradaCatalogo[] | null = null;
  private cacheClave = '';
  private cacheVisibles: EntradaCatalogo[] = [];
  private opcionesOrigen: EntradaCatalogo[] | null = null;
  private opcionesCache: { clave: string; etiqueta: string; total: number }[] = [];

  constructor(
    public catalogo: KaraokeCatalogoService,
    private salas: SalaService,
    private sanitizer: DomSanitizer
  ) {}

  ngOnDestroy(): void {
    clearTimeout(this.temporizadorAviso);
    if (this.previa) this.previsualizando.emit(false);
  }

  porId(_: number, e: EntradaCatalogo): string { return e.videoId; }
  miniatura(id: string): string { return miniaturaYoutube(id, 'mqdefault'); }
  duracion(seg: number): string { return duracionOGuion(seg); }

  fecha(ts: number): string {
    return new Date(ts).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  /** Veces que la canción ya está pendiente de cantar o sonando. */
  veces(e: EntradaCatalogo): number {
    const desde = Math.max(0, this.estado.fase === 'parado' ? this.estado.indice + 1 : this.estado.indice);
    return this.estado.cola.filter((c, i) => i >= desde && c.videoId === e.videoId).length;
  }

  // --- Lista filtrada y ordenada ---

  visibles(): EntradaCatalogo[] {
    const origen = this.catalogo.lista();
    const clave = `${this.texto}|${this.orden}|${this.filtro}`;
    if (origen === this.cacheOrigen && clave === this.cacheClave) return this.cacheVisibles;

    const q = normalizar(this.texto.trim());
    let lista = origen.filter(e => {
      if (this.filtro === 'sinClasificar' ? e.categoria !== null : (this.filtro !== 'todas' && e.categoria !== this.filtro)) return false;
      return !q || normalizar(e.titulo).includes(q) || normalizar(e.canal).includes(q);
    });
    switch (this.orden) {
      case 'az': lista = lista.sort(porTitulo); break;
      case 'recientes': lista = lista.sort((a, b) => b.creadoEn - a.creadoEn || porTitulo(a, b)); break;
      case 'masSinSonar': lista = lista.sort((a, b) => (a.ultimaReproduccion ?? 0) - (b.ultimaReproduccion ?? 0) || porTitulo(a, b)); break;
      default: lista = lista.sort((a, b) => b.reproducciones - a.reproducciones || porTitulo(a, b));
    }
    this.cacheOrigen = origen;
    this.cacheClave = clave;
    this.cacheVisibles = lista;
    return lista;
  }

  opcionesFiltro(): { clave: string; etiqueta: string; total: number }[] {
    const origen = this.catalogo.lista();
    if (origen === this.opcionesOrigen) return this.opcionesCache;
    const opciones = [{ clave: 'todas', etiqueta: 'Todas las categorías', total: origen.length }];
    for (const c of this.categorias) {
      opciones.push({ clave: c.clave, etiqueta: c.etiqueta, total: origen.filter(e => e.categoria === c.clave).length });
    }
    opciones.push({ clave: 'sinClasificar', etiqueta: this.etiquetaSinClasificar, total: origen.filter(e => e.categoria === null).length });
    this.opcionesOrigen = origen;
    this.opcionesCache = opciones;
    return opciones;
  }

  // --- Cola ---

  private datos(e: EntradaCatalogo) {
    return { videoId: e.videoId, titulo: e.titulo, canal: e.canal, duracionSeg: e.duracionSeg, anadidaPor: this.usuario || 'Invitado' };
  }

  private mostrarAviso(titulo: string, texto: string): void {
    this.avisoTitulo = titulo;
    this.aviso = texto;
    clearTimeout(this.temporizadorAviso);
    this.temporizadorAviso = setTimeout(() => { this.aviso = null; }, 5000);
  }

  async anadir(e: EntradaCatalogo, posicion: 'final' | 'siguiente'): Promise<void> {
    const ok = await this.salas.mutarKaraoke(this.codigo, est => anadirCancion(est, this.datos(e), posicion));
    if (ok) this.mostrarAviso(posicion === 'siguiente' ? 'Será la siguiente' : 'Añadida a la cola', e.titulo);
  }

  async cantarAhora(e: EntradaCatalogo): Promise<void> {
    const ok = await this.salas.mutarKaraoke(this.codigo, est => anadirYCantar(est, this.datos(e)));
    if (ok) this.mostrarAviso('Suena ahora', e.titulo);
  }

  // --- Previsualización ---

  previsualizar(e: EntradaCatalogo): void {
    if (!/^[\w-]{11}$/.test(e.videoId)) return;
    this.previa = e;
    this.urlPrevia = this.sanitizer.bypassSecurityTrustResourceUrl(
      `https://www.youtube-nocookie.com/embed/${e.videoId}?autoplay=1&rel=0&playsinline=1&modestbranding=1`
    );
    this.previsualizando.emit(true);
  }

  cerrarPrevia(): void {
    if (!this.previa) return;
    this.previa = null;
    this.urlPrevia = null;
    this.previsualizando.emit(false);
  }

  // --- Detalle ---

  abrirDetalle(e: EntradaCatalogo): void {
    this.sel = e;
    this.tituloEdit = e.titulo;
  }

  cerrarDetalle(): void {
    this.guardarTitulo();
    this.sel = null;
  }

  private refrescarSel(): void {
    if (this.sel) this.sel = this.catalogo.obtener(this.sel.videoId);
  }

  cambiarCategoria(valor: string): void {
    if (!this.sel) return;
    const categoria: CategoriaCatalogo | null = this.categorias.find(c => c.clave === valor)?.clave ?? null;
    this.catalogo.cambiarCategoria(this.sel.videoId, categoria);
    this.refrescarSel();
  }

  guardarTitulo(): void {
    if (!this.sel) return;
    this.catalogo.renombrar(this.sel.videoId, this.tituloEdit);
    this.refrescarSel();
    if (this.sel) this.tituloEdit = this.sel.titulo;
  }

  eliminar(): void {
    if (!this.sel) return;
    if (!confirm(`¿Eliminar «${this.sel.titulo}» del catálogo?`)) return;
    this.catalogo.eliminar(this.sel.videoId);
    this.sel = null;
  }
}
