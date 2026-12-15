import { Component, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  CategoriaCatalogo, CategoriaDef, DatosCatalogo, ETIQUETA_SIN_CLASIFICAR, EntradaCatalogo, KaraokeCatalogoService
} from '../../games/karaoke/karaoke-catalogo.service';
import { ErrorVideo, KaraokeMetadatosService } from '../../games/karaoke/karaoke-metadatos.service';
import { duracionOGuion, extraerVideoId, miniaturaYoutube } from '../../games/karaoke/karaoke.logic';
import { limpiarTitulo, extraerVariantes } from '../../games/karaoke/karaoke-catalogo.component';

const NUEVA = '__nueva';
const SIN = '__sin';
const PETICIONES_A_LA_VEZ = 2;

interface InformeAlta {
  nuevas: number;
  actualizadas: number;
  sinCambios: number;
  yaExistentes: number;
  noReconocidas: string[];
  repetidas: number;
  noExisten: string[];
  bloqueadas: string[];
  bloqueadasOmitidas: boolean;
}

function normalizar(texto: string): string {
  return (texto || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/**
 * Gestión del catálogo del karaoke (ruta /gestion-catalogo, sin enlace en la web).
 * Alta masiva por enlaces, categorías (crear, renombrar, ordenar, eliminar), cambio de categoría y borrado
 * de varias canciones a la vez, e importación de un JSON exportado (sustituye el catálogo entero).
 */
@Component({
  selector: 'app-gestion-catalogo',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="min-h-screen bg-slate-900 text-white p-4 lg:p-8">
      <div class="max-w-7xl mx-auto space-y-6">

        <!-- Cabecera -->
        <header class="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 class="text-2xl lg:text-3xl font-black text-yellow-400">🎤 Gestión del catálogo</h1>
            <p class="text-sm text-slate-400 mt-1">
              <span class="font-bold text-white">{{ catalogo.lista().length }}</span> canciones ·
              <span class="font-bold text-white">{{ categorias.length }}</span> categorías · común a todas las salas
            </p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" (click)="exportar()" [disabled]="ocupado"
                    class="px-3 h-10 rounded-xl bg-slate-700 hover:bg-slate-600 text-sm font-semibold disabled:opacity-40">⬇ Exportar JSON</button>
            <label class="px-3 h-10 rounded-xl bg-rose-900/60 hover:bg-rose-800 border border-rose-700/60 text-sm font-semibold text-rose-100 cursor-pointer flex items-center"
                   [class.opacity-40]="ocupado" [class.pointer-events-none]="ocupado">
              ⬆ Importar JSON (sustituye)
              <input type="file" accept="application/json,.json" class="hidden" (change)="importar($event)" />
            </label>
          </div>
        </header>

        <div *ngIf="aviso" class="rounded-xl p-3 text-sm border flex justify-between gap-3"
             [ngClass]="aviso.tipo === 'error' ? 'bg-rose-900/40 border-rose-600/60 text-rose-200' : 'bg-emerald-900/40 border-emerald-600/60 text-emerald-200'">
          <span>{{ aviso.texto }}</span>
          <button type="button" (click)="aviso = null" class="text-white/70 hover:text-white">✕</button>
        </div>
        <div *ngIf="catalogo.estadoCarga() === 'error'" class="rounded-xl p-3 text-sm bg-rose-900/40 border border-rose-600/60 text-rose-200">
          No se pudo conectar con el catálogo (Firebase).
        </div>

        <div class="grid gap-6 lg:grid-cols-[3fr_2fr]">

          <!-- Alta masiva -->
          <section class="bg-slate-800 border border-slate-700 rounded-2xl p-4 lg:p-5 space-y-3">
            <div class="flex items-center justify-between gap-2">
              <h2 class="text-lg font-bold">➕ Añadir canciones</h2>
              <button type="button" (click)="ayuda = true" class="text-sm text-cyan-400 hover:text-cyan-300 underline underline-offset-2">
                ¿Cómo obtener los vídeos de una playlist?
              </button>
            </div>
            <textarea [(ngModel)]="enlaces" rows="9" [disabled]="procesando" spellcheck="false"
                      placeholder="Pega uno o varios enlaces de YouTube (uno por línea, o separados por espacios)"
                      class="w-full bg-slate-900 border-2 border-slate-600 rounded-xl px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-yellow-400"></textarea>
            <div class="text-xs text-slate-400">{{ resumenEnlaces() }}</div>

            <div class="grid sm:grid-cols-2 gap-2">
              <label class="block">
                <span class="text-[11px] uppercase tracking-wider text-slate-400 font-bold">Categoría (opcional)</span>
                <select [(ngModel)]="catAlta" [disabled]="procesando"
                        class="mt-1 w-full bg-slate-900 border-2 border-slate-600 rounded-xl px-2 h-10 text-sm text-white focus:outline-none focus:border-yellow-400">
                  <option value="">— Sin categoría (no cambia las existentes) —</option>
                  <option *ngFor="let c of categorias" [value]="c.clave">{{ c.etiqueta }}</option>
                  <option [value]="NUEVA">＋ Nueva categoría…</option>
                </select>
              </label>
              <label *ngIf="catAlta === NUEVA" class="block">
                <span class="text-[11px] uppercase tracking-wider text-slate-400 font-bold">Nombre de la nueva categoría</span>
                <input [(ngModel)]="nombreCatAlta" maxlength="60" [disabled]="procesando"
                       class="mt-1 w-full bg-slate-900 border-2 border-slate-600 rounded-xl px-3 h-10 text-sm text-white focus:outline-none focus:border-yellow-400" />
              </label>
            </div>
            <label class="flex items-center gap-2 text-sm text-slate-300">
              <input type="checkbox" [(ngModel)]="omitirBloqueados" [disabled]="procesando" class="w-4 h-4 accent-yellow-400" />
              Omitir vídeos que YouTube no deja reproducir fuera de su web
            </label>
            <label class="flex items-center gap-2 text-sm text-slate-300">
              <input type="checkbox" [(ngModel)]="actualizarExistentes" [disabled]="procesando" class="w-4 h-4 accent-yellow-400" />
              Actualizar las que ya están en el catálogo (cambiar su categoría)
            </label>
            <p class="text-[11px] text-slate-500">
              Si una canción ya está en el catálogo no se duplica: solo se le cambia la categoría si has elegido una.
              La duración se completa sola la primera vez que suena.
            </p>

            <div class="flex items-center gap-3">
              <button type="button" (click)="anadir()" [disabled]="procesando || !idsEnlaces().ids.length || (catAlta === NUEVA && !nombreCatAlta.trim())"
                      class="px-5 h-11 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-purple-950 font-black disabled:opacity-40">
                {{ procesando ? 'Procesando…' : 'Añadir ' + idsEnlaces().ids.length + ' al catálogo' }}
              </button>
              <div *ngIf="procesando" class="flex-1">
                <div class="h-2 rounded-full bg-slate-700 overflow-hidden">
                  <div class="h-full bg-yellow-400 transition-all" [style.width.%]="progreso.total ? 100 * progreso.hechos / progreso.total : 0"></div>
                </div>
                <div class="text-xs text-slate-400 mt-1 tabular-nums">Leyendo títulos {{ progreso.hechos }}/{{ progreso.total }}</div>
              </div>
            </div>

            <div *ngIf="informe as i" class="rounded-xl bg-slate-900 border border-slate-700 p-3 text-sm space-y-1">
              <div>✅ <b>{{ i.nuevas }}</b> nuevas · 🔁 <b>{{ i.actualizadas }}</b> actualizadas · ➖ <b>{{ i.sinCambios }}</b> ya estaban igual · 🚫 <b>{{ i.yaExistentes }}</b> descartadas (ya están en el catálogo)</div>
              <div *ngIf="i.repetidas" class="text-slate-400">{{ i.repetidas }} enlaces repetidos en el texto (se han contado una vez).</div>
              <div *ngIf="i.bloqueadas.length" class="text-amber-300">
                ⚠ {{ i.bloqueadas.length }} no se pueden reproducir fuera de YouTube{{ i.bloqueadasOmitidas ? ' (omitidas)' : ' (añadidas igualmente)' }}:
                <span class="font-mono text-xs break-all">{{ i.bloqueadas.join(', ') }}</span>
              </div>
              <div *ngIf="i.noExisten.length" class="text-rose-300">
                ✕ {{ i.noExisten.length }} no existen o son privados: <span class="font-mono text-xs break-all">{{ i.noExisten.join(', ') }}</span>
              </div>
              <div *ngIf="i.noReconocidas.length" class="text-rose-300">
                ✕ {{ i.noReconocidas.length }} líneas no son enlaces de vídeo: <span class="font-mono text-xs break-all">{{ i.noReconocidas.slice(0, 5).join('  ') }}{{ i.noReconocidas.length > 5 ? ' …' : '' }}</span>
              </div>
            </div>
          </section>

          <!-- Categorías -->
          <section class="bg-slate-800 border border-slate-700 rounded-2xl p-4 lg:p-5 space-y-3">
            <h2 class="text-lg font-bold">🏷 Categorías</h2>
            <ul class="space-y-1.5">
              <li *ngFor="let c of categorias; let first = first; let last = last; trackBy: porClave" class="flex items-center gap-1.5">
                <div class="flex flex-col">
                  <button type="button" (click)="mover(c, -1)" [disabled]="first || ocupado" class="text-[10px] leading-none px-1 text-slate-400 hover:text-white disabled:opacity-20">▲</button>
                  <button type="button" (click)="mover(c, 1)" [disabled]="last || ocupado" class="text-[10px] leading-none px-1 text-slate-400 hover:text-white disabled:opacity-20">▼</button>
                </div>
                <input [ngModel]="nombres[c.clave] ?? c.etiqueta" (ngModelChange)="nombres[c.clave] = $event" maxlength="60"
                       (keydown.enter)="renombrar(c)"
                       class="min-w-0 flex-1 bg-slate-900 border-2 border-slate-600 rounded-lg px-2 h-9 text-sm text-white focus:outline-none focus:border-yellow-400" />
                <span class="text-xs text-slate-400 tabular-nums w-10 text-right" title="Canciones">{{ total(c.clave) }}</span>
                <button type="button" (click)="renombrar(c)" [disabled]="ocupado || !cambiado(c)"
                        class="px-2 h-9 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-bold disabled:opacity-20">Guardar</button>
                <button type="button" (click)="eliminarCategoria(c)" [disabled]="ocupado" aria-label="Eliminar categoría"
                        class="w-9 h-9 rounded-lg bg-rose-900/60 hover:bg-rose-800 text-sm disabled:opacity-40">🗑</button>
              </li>
              <li class="flex items-center gap-1.5 pt-1 text-sm text-slate-400">
                <span class="flex-1 pl-6">{{ sinClasificar }}</span>
                <span class="text-xs tabular-nums w-10 text-right">{{ totalSinClasificar() }}</span>
                <span class="w-[7.5rem]"></span>
              </li>
            </ul>
            <div class="flex gap-2 pt-2 border-t border-slate-700">
              <input [(ngModel)]="nuevaCategoria" maxlength="60" placeholder="Nueva categoría" (keydown.enter)="crearCategoria()"
                     class="min-w-0 flex-1 bg-slate-900 border-2 border-slate-600 rounded-lg px-3 h-10 text-sm text-white focus:outline-none focus:border-yellow-400" />
              <button type="button" (click)="crearCategoria()" [disabled]="ocupado || !nuevaCategoria.trim()"
                      class="px-4 h-10 rounded-lg bg-yellow-400 hover:bg-yellow-300 text-purple-950 text-sm font-black disabled:opacity-40">Crear</button>
            </div>
            <p class="text-[11px] text-slate-500">Eliminar una categoría no borra canciones: pasan a «{{ sinClasificar }}».</p>
          </section>
        </div>

        <!-- Catálogo -->
        <section class="bg-slate-800 border border-slate-700 rounded-2xl p-4 lg:p-5 space-y-3">
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="text-lg font-bold mr-2">📚 Catálogo</h2>
            <input [(ngModel)]="texto" type="search" placeholder="Buscar por título o canal…"
                   class="min-w-[14rem] flex-1 bg-slate-900 border-2 border-slate-600 rounded-xl px-3 h-10 text-sm text-white focus:outline-none focus:border-yellow-400" />
            <select [(ngModel)]="filtro"
                    class="bg-slate-900 border-2 border-slate-600 rounded-xl px-2 h-10 text-sm text-white focus:outline-none focus:border-yellow-400">
              <option value="todas">Todas ({{ catalogo.lista().length }})</option>
              <option *ngFor="let c of categorias" [value]="c.clave">{{ c.etiqueta }} ({{ total(c.clave) }})</option>
              <option value="sinClasificar">{{ sinClasificar }} ({{ totalSinClasificar() }})</option>
            </select>
          </div>

          <!-- Barra de acciones masivas -->
          <div class="sticky top-0 z-10 flex flex-wrap items-center gap-2 bg-slate-900/95 border border-slate-700 rounded-xl p-2 text-sm">
            <span class="px-1"><b>{{ seleccion.size }}</b> seleccionada{{ seleccion.size === 1 ? '' : 's' }}</span>
            <button type="button" (click)="seleccionarVisibles()" class="px-2 h-8 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs font-semibold">Seleccionar las {{ visibles().length }} visibles</button>
            <button type="button" (click)="seleccion.clear()" [disabled]="!seleccion.size" class="px-2 h-8 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs font-semibold disabled:opacity-30">Quitar selección</button>
            <span class="flex-1"></span>
            <select [(ngModel)]="catMasiva" [disabled]="!seleccion.size"
                    class="bg-slate-800 border-2 border-slate-600 rounded-lg px-2 h-8 text-xs text-white disabled:opacity-30">
              <option value="">Cambiar categoría a…</option>
              <option *ngFor="let c of categorias" [value]="c.clave">{{ c.etiqueta }}</option>
              <option [value]="SIN">{{ sinClasificar }}</option>
            </select>
            <button type="button" (click)="aplicarCategoriaMasiva()" [disabled]="!seleccion.size || !catMasiva || ocupado"
                    class="px-3 h-8 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-bold disabled:opacity-30">Aplicar</button>
            <button type="button" (click)="eliminarSeleccion()" [disabled]="!seleccion.size || ocupado"
                    class="px-3 h-8 rounded-lg bg-rose-900/70 hover:bg-rose-800 text-xs font-bold text-rose-100 disabled:opacity-30">🗑 Eliminar</button>
          </div>

          <div *ngIf="catalogo.estadoCarga() === 'cargando'" class="text-center text-slate-400 text-sm py-6">Cargando catálogo…</div>
          <div *ngIf="catalogo.estadoCarga() === 'listo' && !visibles().length" class="text-center text-slate-400 text-sm py-6">No hay canciones que coincidan.</div>

          <div class="overflow-x-auto" *ngIf="visibles().length">
            <table class="w-full text-sm">
              <thead class="text-[11px] uppercase tracking-wider text-slate-400 text-left">
                <tr class="border-b border-slate-700">
                  <th class="p-2 w-8"><input type="checkbox" class="w-4 h-4 accent-yellow-400" [checked]="todasVisiblesSeleccionadas()" (change)="alternarVisibles()" /></th>
                  <th class="p-2">Canción</th>
                  <th class="p-2 hidden md:table-cell">Canal</th>
                  <th class="p-2 text-right">Dur.</th>
                  <th class="p-2 text-right" title="Reproducciones">🎤</th>
                  <th class="p-2">Categoría</th>
                  <th class="p-2 w-10"></th>
                </tr>
              </thead>
              <tbody>
                <tr *ngFor="let e of visibles(); trackBy: porId" class="border-b border-slate-700/60 hover:bg-slate-700/30"
                    [ngClass]="{ 'bg-yellow-400/10': seleccion.has(e.videoId) }">
                  <td class="p-2"><input type="checkbox" class="w-4 h-4 accent-yellow-400" [checked]="seleccion.has(e.videoId)" (change)="alternar(e.videoId)" /></td>
                  <td class="p-2">
                    <div class="flex items-center gap-2 min-w-[16rem]">
                      <a [href]="'https://www.youtube.com/watch?v=' + e.videoId" target="_blank" rel="noopener" class="shrink-0">
                        <img [src]="miniatura(e.videoId)" alt="" loading="lazy" class="w-16 h-9 object-cover rounded bg-slate-900" />
                      </a>
                      <div class="leading-tight">
                        <span [title]="e.titulo">{{ limpiar(e.titulo) }}</span>
                        <span *ngFor="let v of variantes(e.titulo)" class="ml-2 inline-block text-xs bg-purple-700/60 px-2 py-0.5 rounded text-purple-100">👥</span>
                      </div>
                    </div>
                  </td>
                  <td class="p-2 text-slate-400 hidden md:table-cell truncate max-w-[12rem]">{{ e.canal }}</td>
                  <td class="p-2 text-right text-slate-400 tabular-nums">{{ duracion(e.duracionSeg) }}</td>
                  <td class="p-2 text-right text-cyan-300 tabular-nums">{{ e.reproducciones }}</td>
                  <td class="p-2">
                    <select [ngModel]="catalogo.sinClasificar(e) ? '' : e.categoria" (ngModelChange)="cambiarCategoria(e, $event)"
                            class="bg-slate-900 border border-slate-600 rounded-lg px-1.5 h-8 text-xs text-white max-w-[12rem]">
                      <option value="">{{ sinClasificar }}</option>
                      <option *ngFor="let c of categorias" [value]="c.clave">{{ c.etiqueta }}</option>
                    </select>
                  </td>
                  <td class="p-2">
                    <button type="button" (click)="eliminar(e)" aria-label="Eliminar"
                            class="w-8 h-8 rounded-lg bg-slate-700 hover:bg-rose-800 text-sm">🗑</button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>

    <!-- Ayuda: playlist con yt-dlp -->
    <div *ngIf="ayuda" class="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div class="absolute inset-0 bg-black/80" (click)="ayuda = false"></div>
      <div class="relative w-full max-w-2xl bg-slate-900 border border-slate-600 rounded-2xl shadow-2xl p-5 space-y-3 text-sm max-h-[90vh] overflow-auto">
        <h3 class="text-lg font-bold text-yellow-400">¿Cómo obtener los vídeos de una playlist?</h3>
        <p class="text-slate-300">
          La página no lee playlists directamente. Usa <b>yt-dlp</b> en tu ordenador para sacar los enlaces de todos
          sus vídeos y pégalos en «Añadir canciones».
        </p>
        <ol class="list-decimal pl-5 space-y-2 text-slate-300">
          <li>Instala yt-dlp (una sola vez). En Windows: <code class="bg-slate-800 px-1.5 py-0.5 rounded text-cyan-300">winget install yt-dlp</code></li>
          <li>En PowerShell, ejecuta (cambia la URL por la de tu playlist):
            <div class="mt-2 relative">
              <pre class="bg-black/60 border border-slate-700 rounded-lg p-3 pr-20 text-xs text-emerald-300 whitespace-pre-wrap break-all">{{ comandoPlaylist }}</pre>
              <button type="button" (click)="copiar(comandoPlaylist)"
                      class="absolute top-2 right-2 px-2 h-7 rounded bg-slate-700 hover:bg-slate-600 text-xs font-semibold">{{ copiado ? '✓ Copiado' : 'Copiar' }}</button>
            </div>
          </li>
          <li>Abre <code class="bg-slate-800 px-1.5 py-0.5 rounded text-cyan-300">enlaces.txt</code>, copia todo y pégalo en el cuadro de enlaces. Elige o crea la categoría y pulsa «Añadir».</li>
        </ol>
        <p class="text-[11px] text-slate-500">
          <code>--flat-playlist</code> solo lista los vídeos, no descarga nada. Funciona con playlists públicas y no listadas.
        </p>
        <div class="text-right">
          <button type="button" (click)="ayuda = false" class="px-4 h-10 rounded-xl bg-slate-700 hover:bg-slate-600 font-semibold">Cerrar</button>
        </div>
      </div>
    </div>
  `
})
export class GestionCatalogoComponent implements OnInit, OnDestroy {
  readonly NUEVA = NUEVA;
  readonly SIN = SIN;
  readonly sinClasificar = ETIQUETA_SIN_CLASIFICAR;
  readonly comandoPlaylist =
    'yt-dlp --flat-playlist --print "https://www.youtube.com/watch?v=%(id)s" "https://youtube.com/playlist?list=XXXXXXXX" | Out-File -FilePath .\\enlaces.txt -Encoding utf8';

  // Alta masiva
  enlaces = '';
  catAlta = '';
  nombreCatAlta = '';
  omitirBloqueados = true;
  actualizarExistentes = false;
  procesando = false;
  progreso = { hechos: 0, total: 0 };
  informe: InformeAlta | null = null;

  // Categorías
  nombres: Record<string, string> = {};
  nuevaCategoria = '';

  // Tabla
  texto = '';
  filtro = 'todas';
  seleccion = new Set<string>();
  catMasiva = '';

  ocupado = false;
  ayuda = false;
  copiado = false;
  aviso: { tipo: 'ok' | 'error'; texto: string } | null = null;

  private dejarDeEscuchar: (() => void) | null = null;
  private cacheEnlacesTexto: string | null = null;
  private cacheEnlaces = { ids: [] as string[], noReconocidas: [] as string[], repetidas: 0 };
  private cacheVis: { origen: EntradaCatalogo[] | null; cats: ReadonlyArray<CategoriaDef> | null; clave: string; lista: EntradaCatalogo[] } =
    { origen: null, cats: null, clave: '', lista: [] };

  constructor(public catalogo: KaraokeCatalogoService, private metadatos: KaraokeMetadatosService) {}

  ngOnInit(): void { this.dejarDeEscuchar = this.catalogo.escuchar(); }
  ngOnDestroy(): void { this.dejarDeEscuchar?.(); }

  get categorias(): ReadonlyArray<CategoriaDef> { return this.catalogo.categorias(); }

  porId(_: number, e: EntradaCatalogo): string { return e.videoId; }
  porClave(_: number, c: CategoriaDef): string { return c.clave; }
  miniatura(id: string): string { return miniaturaYoutube(id, 'mqdefault'); }
  duracion(seg: number): string { return duracionOGuion(seg); }
  limpiar(titulo: string): string { return limpiarTitulo(titulo); }
  variantes(titulo: string): string[] { return extraerVariantes(titulo); }

  total(clave: string): number { return this.catalogo.lista().filter(e => e.categoria === clave).length; }
  totalSinClasificar(): number { return this.catalogo.lista().filter(e => this.catalogo.sinClasificar(e)).length; }

  private ok(texto: string): void { this.aviso = { tipo: 'ok', texto }; }
  private error(e: unknown, prefijo: string): void {
    const msg = (e as any)?.message || String(e);
    this.aviso = { tipo: 'error', texto: `${prefijo}: ${msg}${/permission/i.test(msg) ? ' (revisa las reglas de Firebase para este nodo)' : ''}` };
  }

  // --- Alta masiva ---

  idsEnlaces(): { ids: string[]; noReconocidas: string[]; repetidas: number } {
    if (this.enlaces === this.cacheEnlacesTexto) return this.cacheEnlaces;
    const ids: string[] = [];
    const vistos = new Set<string>();
    const noReconocidas: string[] = [];
    let repetidas = 0;
    for (const trozo of this.enlaces.split(/[\s,;]+/).map(t => t.replace(/^﻿/, '').trim()).filter(Boolean)) {
      const id = extraerVideoId(trozo) ?? (/^[\w-]{11}$/.test(trozo) ? trozo : null);
      if (!id) { noReconocidas.push(trozo); continue; }
      if (vistos.has(id)) { repetidas++; continue; }
      vistos.add(id);
      ids.push(id);
    }
    this.cacheEnlacesTexto = this.enlaces;
    this.cacheEnlaces = { ids, noReconocidas, repetidas };
    return this.cacheEnlaces;
  }

  resumenEnlaces(): string {
    const r = this.idsEnlaces();
    if (!r.ids.length && !r.noReconocidas.length) return 'Acepta enlaces watch, youtu.be, shorts o el id de 11 caracteres. Las playlists no: mira la ayuda.';
    const existentes = new Set(this.catalogo.lista().map(e => e.videoId));
    const ya = r.ids.filter(id => existentes.has(id)).length;
    return `${r.ids.length} vídeos (${r.ids.length - ya} nuevos, ${ya} ya en el catálogo)` +
      (r.repetidas ? ` · ${r.repetidas} repetidos` : '') + (r.noReconocidas.length ? ` · ${r.noReconocidas.length} no reconocidos` : '');
  }

  async anadir(): Promise<void> {
    const { ids, noReconocidas, repetidas } = this.idsEnlaces();
    if (!ids.length || this.procesando) return;
    this.procesando = true;
    this.informe = null;
    this.aviso = null;
    try {
      let categoria: CategoriaCatalogo | null = this.catAlta && this.catAlta !== NUEVA ? this.catAlta : null;
      if (this.catAlta === NUEVA) {
        categoria = await this.catalogo.crearCategoria(this.nombreCatAlta);
        if (categoria) { this.catAlta = categoria; this.nombreCatAlta = ''; }
      }

      // Filtrar: procesar nuevas, y según actualizarExistentes, gestionar las que ya existen
      const listaCatalogo = this.catalogo.lista();
      const existentes = new Set(listaCatalogo.map(e => e.videoId));
      const nuevas = ids.filter(id => !existentes.has(id));
      const idsExistentes = ids.filter(id => existentes.has(id));
      const datos: DatosCatalogo[] = [];
      const noExisten: string[] = [];
      const bloqueadas: string[] = [];
      
      // Si actualizarExistentes está activado, incluir las existentes en datos para actualizarlas
      if (this.actualizarExistentes) {
        for (const id of idsExistentes) {
          const e = this.catalogo.obtener(id)!;
          datos.push({ videoId: id, titulo: e.titulo, canal: e.canal, duracionSeg: e.duracionSeg });
        }
      }

      this.progreso = { hechos: 0, total: nuevas.length };
      let siguiente = 0;
      const trabajador = async () => {
        while (siguiente < nuevas.length) {
          const id = nuevas[siguiente++];
          try {
            const r = await this.metadatos.obtenerRapido(id);
            if (r.bloqueado) bloqueadas.push(id);
            if (!(r.bloqueado && this.omitirBloqueados)) {
              datos.push({ videoId: id, titulo: r.titulo, canal: r.canal, duracionSeg: r.duracionSeg, ...(r.sinTitulo ? { sinTitulo: true } : {}) });
            }
          } catch (e) {
            if (e instanceof ErrorVideo && e.codigo === 'no_existe') noExisten.push(id);
            else datos.push({ videoId: id, titulo: 'Vídeo de YouTube', canal: '', duracionSeg: 0, sinTitulo: true });
          }
          this.progreso = { ...this.progreso, hechos: this.progreso.hechos + 1 };
        }
      };
      await Promise.all(Array.from({ length: Math.min(PETICIONES_A_LA_VEZ, nuevas.length) }, trabajador));

      const res = await this.catalogo.anadirVarias(datos, categoria);
      const yaExistentes = this.actualizarExistentes ? 0 : idsExistentes.length;
      this.informe = { ...res, yaExistentes, noReconocidas, repetidas, noExisten, bloqueadas, bloqueadasOmitidas: this.omitirBloqueados };
      this.enlaces = '';
    } catch (e) {
      this.error(e, 'No se pudo completar el alta');
    } finally {
      this.procesando = false;
    }
  }

  copiar(texto: string): void {
    void navigator.clipboard?.writeText(texto).then(() => {
      this.copiado = true;
      setTimeout(() => this.copiado = false, 1500);
    });
  }

  // --- Categorías ---

  cambiado(c: CategoriaDef): boolean {
    const n = this.nombres[c.clave];
    return n !== undefined && !!n.trim() && n.trim() !== c.etiqueta;
  }

  async renombrar(c: CategoriaDef): Promise<void> {
    if (!this.cambiado(c)) return;
    await this.tarea(async () => {
      await this.catalogo.renombrarCategoria(c.clave, this.nombres[c.clave]);
      delete this.nombres[c.clave];
    }, 'No se pudo renombrar');
  }

  async mover(c: CategoriaDef, delta: -1 | 1): Promise<void> {
    await this.tarea(() => this.catalogo.moverCategoria(c.clave, delta), 'No se pudo reordenar');
  }

  async crearCategoria(): Promise<void> {
    const nombre = this.nuevaCategoria.trim();
    if (!nombre) return;
    await this.tarea(async () => {
      await this.catalogo.crearCategoria(nombre);
      this.nuevaCategoria = '';
    }, 'No se pudo crear la categoría');
  }

  async eliminarCategoria(c: CategoriaDef): Promise<void> {
    const n = this.total(c.clave);
    if (!confirm(`¿Eliminar la categoría «${c.etiqueta}»?${n ? ` Sus ${n} canciones pasarán a «${this.sinClasificar}».` : ''}`)) return;
    await this.tarea(() => this.catalogo.eliminarCategoria(c.clave), 'No se pudo eliminar la categoría');
  }

  // --- Tabla ---

  visibles(): EntradaCatalogo[] {
    const origen = this.catalogo.lista();
    const cats = this.catalogo.categorias();
    const clave = `${this.texto}|${this.filtro}`;
    const c = this.cacheVis;
    if (c.origen === origen && c.cats === cats && c.clave === clave) return c.lista;
    const q = normalizar(this.texto.trim());
    const lista = origen.filter(e => {
      if (this.filtro === 'sinClasificar' ? !this.catalogo.sinClasificar(e) : (this.filtro !== 'todas' && e.categoria !== this.filtro)) return false;
      return !q || normalizar(e.titulo).includes(q) || normalizar(e.canal).includes(q);
    }).sort((a, b) => a.titulo.localeCompare(b.titulo, 'es', { sensitivity: 'base' }));
    this.cacheVis = { origen, cats, clave, lista };
    return lista;
  }

  alternar(id: string): void {
    if (this.seleccion.has(id)) this.seleccion.delete(id); else this.seleccion.add(id);
  }

  todasVisiblesSeleccionadas(): boolean {
    const v = this.visibles();
    return v.length > 0 && v.every(e => this.seleccion.has(e.videoId));
  }

  alternarVisibles(): void {
    if (this.todasVisiblesSeleccionadas()) this.visibles().forEach(e => this.seleccion.delete(e.videoId));
    else this.seleccionarVisibles();
  }

  seleccionarVisibles(): void { this.visibles().forEach(e => this.seleccion.add(e.videoId)); }

  cambiarCategoria(e: EntradaCatalogo, valor: string): void {
    void this.tarea(() => this.catalogo.cambiarCategoriaVarias([e.videoId], valor || null), 'No se pudo cambiar la categoría');
  }

  async aplicarCategoriaMasiva(): Promise<void> {
    const ids = [...this.seleccion];
    const categoria = this.catMasiva === SIN ? null : this.catMasiva;
    await this.tarea(async () => {
      await this.catalogo.cambiarCategoriaVarias(ids, categoria);
      this.ok(`Categoría cambiada a ${ids.length} canciones.`);
      this.seleccion.clear();
      this.catMasiva = '';
    }, 'No se pudo cambiar la categoría');
  }

  async eliminarSeleccion(): Promise<void> {
    const ids = [...this.seleccion];
    if (!confirm(`¿Eliminar ${ids.length} canciones del catálogo? Se perderán sus contadores de reproducciones.`)) return;
    await this.tarea(async () => {
      await this.catalogo.eliminarVarias(ids);
      this.ok(`${ids.length} canciones eliminadas.`);
      this.seleccion.clear();
    }, 'No se pudo eliminar');
  }

  async eliminar(e: EntradaCatalogo): Promise<void> {
    if (!confirm(`¿Eliminar «${e.titulo}» del catálogo?`)) return;
    await this.tarea(async () => {
      await this.catalogo.eliminarVarias([e.videoId]);
      this.seleccion.delete(e.videoId);
    }, 'No se pudo eliminar');
  }

  // --- Exportar / importar ---

  async exportar(): Promise<void> {
    await this.tarea(() => this.catalogo.exportar(), 'No se pudo exportar');
  }

  async importar(evento: Event): Promise<void> {
    const input = evento.target as HTMLInputElement;
    const fichero = input.files?.[0];
    input.value = '';
    if (!fichero) return;
    let json: any;
    try {
      json = JSON.parse(await fichero.text());
    } catch (e) {
      this.error(e, 'El fichero no es un JSON válido');
      return;
    }
    const n = Array.isArray(json?.canciones) ? json.canciones.length : Array.isArray(json) ? json.length : 0;
    if (!n) { this.aviso = { tipo: 'error', texto: 'El JSON no contiene canciones (se espera el formato de «Exportar JSON»).' }; return; }
    const cats = Array.isArray(json?.categorias) ? ` y ${json.categorias.length} categorías` : '';
    if (!confirm(`Se SUSTITUIRÁ el catálogo actual (${this.catalogo.lista().length} canciones) por las ${n} canciones${cats} del fichero «${fichero.name}».\n\nTe recomiendo exportar antes una copia. ¿Continuar?`)) return;
    await this.tarea(async () => {
      const r = await this.catalogo.importar(json);
      this.seleccion.clear();
      this.ok(`Catálogo sustituido: ${r.canciones} canciones importadas${r.descartadas ? `, ${r.descartadas} descartadas por no ser válidas` : ''}.`);
    }, 'No se pudo importar');
  }

  private async tarea(fn: () => Promise<void>, errorPrefijo: string): Promise<void> {
    this.ocupado = true;
    try { await fn(); } catch (e) { this.error(e, errorPrefijo); } finally { this.ocupado = false; }
  }
}
