import { Component, EventEmitter, Input, OnDestroy, OnInit, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { EstadoKaraoke } from '../../core/models/sala.model';
import { SalaService } from '../../sala.service';
import { anadirCancion, duracionOGuion, miniaturaYoutube } from './karaoke.logic';
import {
  CategoriaCatalogo, CategoriaDef, ETIQUETA_SIN_CLASIFICAR, EntradaCatalogo, KaraokeCatalogoService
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

/**
 * Limpia un título de ruido común en karaoke (KARAOKE, versión karaoke, etc.).
 * El título original se sigue guardando; esta función es solo para mostrar.
 */
export function limpiarTitulo(titulo: string): string {
  if (!titulo) return '';
  let limpio = titulo;
  // Eliminar paréntesis que contengan karaoke/instrumental (case-insensitive)
  limpio = limpio.replace(/\s*\([^)]*(?:karaoke|versión|instrumental|version)[^)]*\)\s*/gi, ' ');
  // Eliminar "KARAOKE..." / "Karaoke..." al inicio (seguido de espacio, paréntesis o separador)
  limpio = limpio.replace(/^\s*(?:KARAOKE|Karaoke|karaoke)[\s\-–—/|()]+/i, '');
  // Eliminar "- Karaoke con coros", "- Karaoke instrumental", etc. al final
  limpio = limpio.replace(/\s+[-–—]\s+(?:karaoke|versión)(?:\s+[a-záéíóúàèìòù\w\s]*)?$/i, '');
  // Eliminar " - KARAOKE", " || KARAOKE", " // KARAOKE", "/ KARAOKE" al final
  limpio = limpio.replace(/\s*[-–—/|]{1,2}\s*(?:KARAOKE|Karaoke|karaoke)\s*$/i, '');
  // Eliminar "KARAOKE VERSION" / "Versión Karaoke" / variantes al final
  limpio = limpio.replace(/\s+(?:KARAOKE\s+VERSION|Karaoke\s+Version|karaoke\s+version|VERSIÓN\s+KARAOKE|Versión\s+Karaoke|versión\s+karaoke)(?:\s+[a-záéíóúàèìòù\w\s]*)?$/i, '');
  // Eliminar espacios múltiples
  limpio = limpio.replace(/\s+/g, ' ');
  return limpio.trim();
}

/** Detecta si un título contiene variantes como Dúo, Dueto, Ft., Feat. */
export function extraerVariantes(titulo: string): string[] {
  if (!titulo) return [];
  const variantes: string[] = [];
  if (/dúo|dueto|ft\.|feat\./i.test(titulo)) {
    variantes.push('dúo');
  }
  return variantes;
}







function porTitulo(a: EntradaCatalogo, b: EntradaCatalogo): number {
  return a.titulo.localeCompare(b.titulo, 'es', { sensitivity: 'base' });
}

/**
 * Catálogo: canciones válidas que han pasado por la cola, con su contador de reproducciones y su categoría.
 * Es común a todas las salas (vive en Firebase, fuera de /salas). Permite buscar por título o canal, ordenar,
 * filtrar por categoría y usar las canciones igual que en «Añadir».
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
          <span class="text-slate-500"> · común a todas las salas</span>
        </div>
        <button type="button" (click)="exportar()" [disabled]="exportando"
                class="px-2.5 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-[11px] font-semibold disabled:opacity-40">
          {{ exportando ? 'Descargando…' : '⬇ Exportar JSON' }}
        </button>
      </div>

      <div *ngIf="catalogo.estadoCarga() === 'error'" class="text-sm bg-rose-900/40 border border-rose-600/60 text-rose-200 rounded-xl p-3">
        No se pudo conectar con el catálogo (Firebase). Comprueba la conexión y vuelve a entrar en la pestaña.
      </div>
      <div *ngIf="catalogo.estadoCarga() === 'cargando'" class="text-center text-slate-400 text-sm py-6">Cargando catálogo…</div>

      <div *ngIf="catalogo.estadoCarga() === 'listo' && catalogo.lista().length === 0"
           class="text-center py-10 px-4 rounded-2xl border-2 border-dashed border-slate-700 text-slate-400 text-sm">
        <div class="text-4xl mb-2">📚</div>
        El catálogo está vacío.<br />Las canciones se guardan solas al añadirlas a la cola desde «Añadir».
      </div>
      <div *ngIf="catalogo.lista().length > 0 && visibles().length === 0" class="text-center text-slate-400 text-sm py-6">
        Ninguna canción coincide con la búsqueda o el filtro.
      </div>

      <ul class="space-y-2.5">
        <li *ngFor="let e of visibles(); trackBy: porId" class="bg-slate-800 border border-slate-700 rounded-xl p-2">
          <div class="flex gap-2.5 items-center">
            <!-- Tocar la miniatura = previsualizar -->
            <button type="button" (click)="previsualizar(e)" aria-label="Previsualizar"
                    class="relative shrink-0 w-24 h-[54px] rounded-lg overflow-hidden bg-slate-900 active:scale-95">
              <img [src]="miniatura(e.videoId)" alt="" loading="lazy" class="w-full h-full object-cover" />
              <span class="absolute inset-0 flex items-center justify-center bg-black/30 text-white text-lg">▶</span>
              <span class="absolute bottom-0.5 right-0.5 bg-black/85 text-[10px] px-1 rounded tabular-nums">{{ duracion(e.duracionSeg) }}</span>
            </button>
            <!-- Tocar el texto = detalle -->
            <button type="button" (click)="abrirDetalle(e)" aria-label="Ver detalle" class="min-w-0 flex-1 text-left">
              <div class="text-[13px] font-semibold leading-tight line-clamp-2">{{ limpiar(e.titulo) }}<span *ngFor="let v of variantes(e.titulo)" class="ml-1 text-xs bg-purple-700/60 px-1.5 py-0.5 rounded text-purple-100">👥</span></div>
              <div class="text-[11px] text-slate-400 mt-0.5 truncate">
                <span *ngIf="!catalogo.sinClasificar(e)" class="text-yellow-300">{{ catalogo.etiquetaCategoria(e.categoria) }}</span><span *ngIf="!catalogo.sinClasificar(e) && e.canal"> · </span>{{ e.canal }}<span *ngIf="veces(e) > 0" class="text-cyan-300"> · En cola ({{ veces(e) }})</span>
              </div>
            </button>
          </div>

          <div class="mt-2 grid grid-cols-[1fr_1fr_auto] gap-1.5">
            <button type="button" (click)="anadir(e, 'final')"
                    [class.scale-110]="anadirAnimando.has(e.videoId + ':final')"
                    class="h-9 rounded-lg bg-yellow-400 hover:bg-yellow-300 text-purple-950 text-xs font-black active:scale-95 transition-transform duration-300">➕ A la cola</button>
            <button type="button" (click)="anadir(e, 'siguiente')"
                    [class.scale-110]="anadirAnimando.has(e.videoId + ':siguiente')"
                    class="h-9 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-black active:scale-95 transition-transform duration-300">⏭ Siguiente</button>
            <button type="button" (click)="abrirDetalle(e)" aria-label="Detalle"
                    class="w-10 h-9 rounded-lg bg-slate-700 hover:bg-slate-600 text-sm font-bold active:scale-95">⋯</button>
          </div>
        </li>
      </ul>
    </div>

    <!-- Detalle: categoría, título y eliminar esa canción -->
    <div *ngIf="sel as s" class="fixed inset-0 z-[120] flex items-end sm:items-center justify-center sm:p-3">
      <div class="absolute inset-0 bg-black/80" (click)="cerrarDetalle()"></div>
      <div class="relative w-full max-w-md bg-slate-900 border border-slate-600 rounded-t-2xl sm:rounded-2xl shadow-2xl p-4 max-h-[92vh] overflow-auto space-y-3">
        <div class="flex gap-3 items-start">
          <img [src]="miniatura(s.videoId)" alt="" class="w-28 h-[63px] object-cover rounded-lg bg-slate-800 shrink-0" />
          <div class="min-w-0 text-xs text-slate-400">
            <div *ngIf="s.canal" class="truncate">{{ s.canal }}</div>
            <div>Duración {{ duracion(s.duracionSeg) }}</div>
            <div class="text-cyan-300 font-semibold">🎤 {{ s.reproducciones }} {{ s.reproducciones === 1 ? 'vez' : 'veces' }}</div>
          </div>
        </div>

        <label class="block">
          <span class="text-[11px] uppercase tracking-wider text-slate-400 font-bold">Título</span>
          <input [ngModel]="s.titulo" readonly maxlength="200"
                 class="mt-1 w-full bg-slate-800 border-2 border-slate-600 rounded-xl px-3 py-2 text-sm text-slate-300 opacity-60 cursor-not-allowed" />
        </label>

        <label class="block">
          <span class="text-[11px] uppercase tracking-wider text-slate-400 font-bold">Categoría</span>
          <select [ngModel]="s.categoria ?? ''" (ngModelChange)="cambiarCategoria($event)"
                  class="mt-1 w-full bg-slate-800 border-2 border-slate-600 rounded-xl px-3 h-11 text-sm text-white focus:outline-none focus:border-yellow-400">
            <option value="">{{ etiquetaSinClasificar }}</option>
            <option *ngFor="let c of categorias" [value]="c.clave">{{ c.etiqueta }}</option>
          </select>
        </label>

        <div class="text-[11px] text-slate-500 space-y-0.5">
          <div>Última vez cantada: {{ s.ultimaReproduccion ? fecha(s.ultimaReproduccion) : 'nunca' }}</div>
          <div>Añadida al catálogo: {{ fecha(s.creadoEn) }}</div>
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
    <div *ngIf="previa as p" class="fixed inset-0 z-[120] flex items-center justify-center p-3">
      <div class="absolute inset-0 bg-black/80" (click)="cerrarPrevia()"></div>
      <div class="relative w-full max-w-2xl bg-slate-900 border border-slate-600 rounded-2xl shadow-2xl p-3 sm:p-4 max-h-[95vh] overflow-auto">
        <div class="aspect-video w-full rounded-xl overflow-hidden bg-black">
          <iframe *ngIf="urlPrevia" [src]="urlPrevia" class="w-full h-full" title="Previsualización"
                  allow="autoplay; encrypted-media; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
        </div>
        <div class="mt-3">
          <div class="font-bold leading-tight">{{ limpiar(p.titulo) }}</div>
          <div class="text-xs text-slate-400 mt-0.5">{{ p.canal }}<span *ngIf="p.canal"> · </span>{{ duracion(p.duracionSeg) }}</div>
        </div>
        <div class="mt-3 flex gap-2 flex-wrap">
          <button type="button" (click)="anadir(p, 'final'); cerrarPrevia()"
                  [class.scale-110]="anadirAnimando.has(p.videoId + ':final')"
                  class="px-4 h-10 rounded-lg bg-yellow-400 hover:bg-yellow-300 text-purple-950 text-sm font-black transition-transform duration-300">➕ A la cola</button>
          <button type="button" (click)="anadir(p, 'siguiente'); cerrarPrevia()"
                  [class.scale-110]="anadirAnimando.has(p.videoId + ':siguiente')"
                  class="px-4 h-10 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-sm font-black transition-transform duration-300">⏭ La siguiente</button>
          <button type="button" (click)="cerrarPrevia()"
                  class="px-4 h-10 rounded-lg bg-slate-700 hover:bg-slate-600 text-sm font-semibold ml-auto">Cerrar</button>
        </div>
      </div>
    </div>
  `
})
export class KaraokeCatalogoComponent implements OnInit, OnDestroy {
  @Input({ required: true }) estado!: EstadoKaraoke;
  @Input({ required: true }) codigo = '';
  @Input() usuario = '';
  /** Avisa de que se abre o cierra la previsualización (la pantalla pausa su reproductor mientras tanto). */
  @Output() previsualizando = new EventEmitter<boolean>();

  readonly ordenes = ORDENES;
  get categorias(): ReadonlyArray<CategoriaDef> { return this.catalogo.categorias(); }
  readonly etiquetaSinClasificar = ETIQUETA_SIN_CLASIFICAR;

  texto = '';
  orden: OrdenCatalogo = 'masCantadas';
  /** 'todas', 'sinClasificar' o la clave de una categoría. */
  filtro = 'todas';

  exportando = false;
  anadirAnimando: Set<string> = new Set();
  previa: EntradaCatalogo | null = null;
  urlPrevia: SafeResourceUrl | null = null;

  private selId: string | null = null;
  private dejarDeEscuchar: (() => void) | null = null;

  // Cachés: la lista solo se recalcula si cambian el catálogo, el texto, el orden o el filtro
  private cacheOrigen: EntradaCatalogo[] | null = null;
  private cacheClave = '';
  private cacheVisibles: EntradaCatalogo[] = [];
  private opcionesOrigen: EntradaCatalogo[] | null = null;
  private opcionesCategorias: ReadonlyArray<CategoriaDef> | null = null;
  private cacheCategorias: ReadonlyArray<CategoriaDef> | null = null;
  private opcionesCache: { clave: string; etiqueta: string; total: number }[] = [];

  constructor(
    public catalogo: KaraokeCatalogoService,
    private salas: SalaService,
    private sanitizer: DomSanitizer
  ) {}

  ngOnInit(): void {
    this.dejarDeEscuchar = this.catalogo.escuchar();
  }

  ngOnDestroy(): void {
    this.dejarDeEscuchar?.();
    if (this.previa) this.previsualizando.emit(false);
  }

  porId(_: number, e: EntradaCatalogo): string { return e.videoId; }
  miniatura(id: string): string { return miniaturaYoutube(id, 'mqdefault'); }
  duracion(seg: number): string { return duracionOGuion(seg); }
  limpiar(titulo: string): string { return limpiarTitulo(titulo); }
  variantes(titulo: string): string[] { return extraerVariantes(titulo); }

  fecha(ts: number): string {
    return new Date(ts).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  /** Canción abierta en el detalle (siempre con los datos más recientes del catálogo). */
  get sel(): EntradaCatalogo | null {
    return this.selId ? this.catalogo.obtener(this.selId) : null;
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
    const cats = this.catalogo.categorias();
    if (origen === this.cacheOrigen && clave === this.cacheClave && cats === this.cacheCategorias) return this.cacheVisibles;

    const q = normalizar(this.texto.trim());
    let lista = origen.filter(e => {
      if (this.filtro === 'sinClasificar' ? !this.catalogo.sinClasificar(e) : (this.filtro !== 'todas' && e.categoria !== this.filtro)) return false;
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
    this.cacheCategorias = cats;
    this.cacheVisibles = lista;
    return lista;
  }

  opcionesFiltro(): { clave: string; etiqueta: string; total: number }[] {
    const origen = this.catalogo.lista();
    const cats = this.catalogo.categorias();
    if (origen === this.opcionesOrigen && cats === this.opcionesCategorias) return this.opcionesCache;
    const opciones = [{ clave: 'todas', etiqueta: 'Todas las categorías', total: origen.length }];
    for (const c of this.categorias) {
      opciones.push({ clave: c.clave, etiqueta: c.etiqueta, total: origen.filter(e => e.categoria === c.clave).length });
    }
    opciones.push({ clave: 'sinClasificar', etiqueta: this.etiquetaSinClasificar, total: origen.filter(e => this.catalogo.sinClasificar(e)).length });
    this.opcionesOrigen = origen;
    this.opcionesCategorias = cats;
    this.opcionesCache = opciones;
    return opciones;
  }

  async exportar(): Promise<void> {
    if (this.exportando) return;
    this.exportando = true;
    try { await this.catalogo.exportar(); } finally { this.exportando = false; }
  }

  // --- Cola ---

  private datos(e: EntradaCatalogo) {
    return { videoId: e.videoId, titulo: e.titulo, canal: e.canal, duracionSeg: e.duracionSeg, anadidaPor: this.usuario || 'Invitado' };
  }



  async anadir(e: EntradaCatalogo, posicion: 'final' | 'siguiente'): Promise<void> {
    const key = e.videoId + ':' + posicion;
    this.anadirAnimando.add(key);
    setTimeout(() => this.anadirAnimando.delete(key), 300);
    await this.salas.mutarKaraoke(this.codigo, est => anadirCancion(est, this.datos(e), posicion));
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
    this.selId = e.videoId;
  }

  cerrarDetalle(): void {
    this.selId = null;
  }

  cambiarCategoria(valor: string): void {
    if (!this.selId) return;
    const categoria: CategoriaCatalogo | null = this.categorias.find(c => c.clave === valor)?.clave ?? null;
    void this.catalogo.cambiarCategoria(this.selId, categoria);
  }



  /** Elimina solo esta canción del catálogo (no hay forma de borrarlo entero desde la app). */
  async eliminar(): Promise<void> {
    const s = this.sel;
    if (!s) return;
    if (!confirm(`¿Eliminar «${s.titulo}» del catálogo? Se perderá su contador de reproducciones.`)) return;
    this.selId = null;
    await this.catalogo.eliminar(s.videoId);
  }
}
