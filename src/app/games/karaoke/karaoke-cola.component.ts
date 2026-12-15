import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { CancionKaraoke, EstadoKaraoke } from '../../core/models/sala.model';
import { SalaService } from '../../sala.service';
import {
  duracionOGuion, eliminarCancion, limpiarCantadas, miniaturaYoutube, minutosHasta, moverCancion, primeraPendiente,
  reproducirCancion, repetirCancion, resumenPendiente, vaciarCola
} from './karaoke.logic';
import { extraerVariantes } from './karaoke-catalogo.component';

type SituacionFila = 'cantada' | 'actual' | 'siguiente' | 'pendiente';

/**
 * Limpia un título de ruido común en karaoke (KARAOKE, versión karaoke, etc.).
 */
function limpiarTitulo(titulo: string): string {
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







/**
 * Cola de canciones. Todos pueden reordenar, quitar, saltar a una canción o volver a una ya cantada.
 * Las canciones cantadas siguen en la lista (plegadas) para poder volver atrás.
 */
@Component({
  selector: 'app-karaoke-cola',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="space-y-3">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <div class="text-sm text-slate-300">
          <span class="font-bold text-white">{{ resumen.canciones }}</span> por cantar
          <span *ngIf="resumen.segundos > 0" class="text-slate-400"> · ~{{ minutosTotales() }} min</span>
        </div>
        <div class="flex gap-1.5">
          <button *ngIf="numCantadas() > 0" type="button" (click)="limpiar()"
                  class="px-2.5 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-[11px] font-semibold">
            🧹 Quitar cantadas
          </button>
          <button *ngIf="estado.cola.length > 0" type="button" (click)="vaciar()"
                  class="px-2.5 py-1 rounded-lg bg-rose-900/60 hover:bg-rose-800 border border-rose-700/60 text-[11px] font-semibold text-rose-200">
            Vaciar
          </button>
        </div>
      </div>

      <button *ngIf="numCantadas() > 0" type="button" (click)="mostrarCantadas = !mostrarCantadas"
              class="w-full text-left text-xs font-semibold text-cyan-300 hover:text-cyan-200 bg-slate-900/70 border border-slate-700 rounded-xl px-3 py-2">
        {{ mostrarCantadas ? '▾' : '▸' }} {{ numCantadas() }} ya cantada{{ numCantadas() === 1 ? '' : 's' }}
        <span class="text-slate-400 font-normal">· ➕ a la cola · ⏭ la siguiente</span>
      </button>

      <div *ngIf="estado.cola.length === 0"
           class="text-center py-10 px-4 rounded-2xl border-2 border-dashed border-slate-700 text-slate-400 text-sm">
        <div class="text-4xl mb-2">🎶</div>
        La cola está vacía.<br />Busca una canción y añádela para empezar.
      </div>

      <ul class="space-y-2">
        <ng-container *ngFor="let c of estado.cola; let i = index; trackBy: porUid">
          <li *ngIf="mostrarCantadas || i >= numCantadas()"
              class="rounded-xl border p-2 flex gap-1.5 items-stretch min-h-[68px] transition"
              [ngClass]="clasesFila(i)">

            <!-- Izquierda: quitar de la cola (lejos de "cantar") -->
            <button *ngIf="situacion(i) !== 'cantada'" type="button" (click)="quitar(c, i)" title="Quitar de la cola" aria-label="Quitar de la cola"
                    class="grid place-items-center w-8 shrink-0 rounded-lg border border-rose-700/40 bg-rose-700/15 text-rose-500 hover:bg-rose-700/25 hover:border-rose-600/70 hover:text-rose-400 active:scale-95 transition">
              <svg viewBox="0 0 24 24" class="w-[18px] h-[18px]" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V4h6v3"/></svg>
            </button>

            <div class="flex flex-1 min-w-0 gap-2 items-center px-0.5">
              <div class="relative shrink-0">
                <img [src]="miniatura(c.videoId)" alt="" loading="lazy" class="w-[72px] h-[44px] object-cover rounded-md bg-slate-800" />
                <span class="absolute bottom-0.5 right-0.5 bg-black/80 text-[10px] px-1 rounded tabular-nums">{{ duracion(c.duracionSeg) }}</span>
              </div>

              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5 flex-wrap mb-0.5">
                  <span *ngIf="situacion(i) === 'actual'" class="text-[10px] font-black uppercase tracking-wide bg-yellow-400 text-purple-950 px-1.5 py-0.5 rounded">
                    {{ estado.fase === 'pausado' ? 'En pausa' : 'Sonando' }}
                  </span>
                  <span *ngIf="situacion(i) === 'siguiente'" class="text-[10px] font-black uppercase tracking-wide bg-cyan-400 text-slate-950 px-1.5 py-0.5 rounded">Siguiente</span>
                  <span *ngIf="situacion(i) === 'pendiente' && estado.indice >= 0" class="text-[10px] text-slate-400">en ~{{ minutos(i) }} min</span>
                  <span *ngIf="c.error" class="text-[10px] font-bold text-rose-300" [title]="c.error">⚠ No se pudo reproducir</span>
                </div>
                <div class="text-sm font-semibold leading-tight line-clamp-2" [title]="c.titulo">{{ limpiarTitulo(c.titulo) }}<span *ngFor="let v of variantes(c.titulo)" class="ml-1 text-xs bg-purple-700/60 px-1.5 py-0.5 rounded text-purple-100">👥</span></div>
                <div class="text-[11px] text-slate-400 truncate">🎤 {{ c.anadidaPor || 'Anónimo' }} · {{ c.canal }}</div>
              </div>
            </div>

            <!-- Ya cantadas (historial): solo ponerla la siguiente o volver a ponerla en la cola -->
            <ng-container *ngIf="situacion(i) === 'cantada'">
              <button type="button" (click)="repetir(c, 'siguiente')" title="Ponerla la siguiente" aria-label="Ponerla la siguiente"
                      class="grid place-items-center w-8 shrink-0 rounded-lg border border-slate-600 bg-slate-700/40 text-slate-300 hover:bg-slate-600 hover:text-white active:scale-95 transition">
                <svg viewBox="0 0 24 24" class="w-[18px] h-[18px]" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l9 6-9 6z" fill="currentColor"/><path d="M19 5v14"/></svg>
              </button>
              <button type="button" (click)="repetir(c, 'final')" title="Volver a ponerla en la cola" aria-label="Volver a ponerla en la cola"
                      class="grid place-items-center w-10 shrink-0 rounded-lg bg-gradient-to-br from-sky-500 to-indigo-500 text-white shadow-md shadow-indigo-900/50 hover:from-sky-400 hover:to-indigo-400 active:scale-95 transition">
                <svg viewBox="0 0 24 24" class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
              </button>
            </ng-container>

            <!-- Sonando / por cantar: reordenar (▲▼) y, a la derecha y a toda la altura, cantar ahora -->
            <ng-container *ngIf="situacion(i) !== 'cantada'">
              <div class="flex flex-col gap-1 w-7 shrink-0">
                <button type="button" (click)="mover(c, i - 1)" [disabled]="!puedeSubir(i)" title="Subir" aria-label="Subir"
                        class="grid place-items-center flex-1 rounded-lg border border-slate-600 bg-slate-700/40 text-slate-300 hover:bg-slate-600 hover:text-white active:scale-95 transition disabled:opacity-25 disabled:hover:bg-slate-700/40 disabled:hover:text-slate-300">
                  <svg viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>
                </button>
                <button type="button" (click)="mover(c, i + 1)" [disabled]="!puedeBajar(i)" title="Bajar" aria-label="Bajar"
                        class="grid place-items-center flex-1 rounded-lg border border-slate-600 bg-slate-700/40 text-slate-300 hover:bg-slate-600 hover:text-white active:scale-95 transition disabled:opacity-25 disabled:hover:bg-slate-700/40 disabled:hover:text-slate-300">
                  <svg viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
                </button>
              </div>
              <button type="button" (click)="reproducir(c)" title="Cantar ahora" aria-label="Cantar ahora"
                      [class.invisible]="situacion(i) === 'actual'" [disabled]="situacion(i) === 'actual'"
                      class="grid place-items-center w-10 shrink-0 rounded-lg bg-gradient-to-br from-sky-500 to-indigo-500 text-white shadow-md shadow-indigo-900/50 hover:from-sky-400 hover:to-indigo-400 active:scale-95 transition">
                <svg viewBox="0 0 24 24" class="w-5 h-5" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a1 1 0 001.5.86l10.5-6.5a1 1 0 000-1.72L9.5 4.64A1 1 0 008 5.5z"/></svg>
              </button>
            </ng-container>
          </li>
        </ng-container>
      </ul>
    </div>
  `
})
export class KaraokeColaComponent {
  @Input({ required: true }) estado!: EstadoKaraoke;
  @Input({ required: true }) codigo = '';

  mostrarCantadas = false;

  constructor(private salas: SalaService) {}

  get resumen(): { canciones: number; segundos: number } {
    return resumenPendiente(this.estado);
  }

  minutosTotales(): number {
    return Math.max(1, Math.round(this.resumen.segundos / 60));
  }

  /** Cuántas canciones de la lista ya se han cantado (las que están antes del puntero). */
  numCantadas(): number {
    if (this.estado.indice < 0) return 0;
    return this.estado.fase === 'parado' ? this.estado.indice + 1 : this.estado.indice;
  }

  situacion(i: number): SituacionFila {
    const est = this.estado;
    if (est.indice < 0) return 'pendiente';
    if (i < est.indice) return 'cantada';
    if (i === est.indice) {
      if (est.fase === 'parado') return 'cantada';
      return est.fase === 'intermedio' ? 'siguiente' : 'actual';
    }
    return i === est.indice + 1 && est.fase !== 'intermedio' ? 'siguiente' : 'pendiente';
  }

  clasesFila(i: number): string {
    const base = '';
    switch (this.situacion(i)) {
      case 'actual': return base + 'bg-purple-900/60 border-yellow-400';
      case 'siguiente': return base + 'bg-slate-800 border-cyan-500/60';
      case 'cantada': return base + 'bg-slate-900/60 border-slate-800 opacity-60';
      default: return base + 'bg-slate-800 border-slate-700';
    }
  }

  /** Se reordena la que suena y las pendientes; las ya cantadas no se tocan y nada puede pasar por delante de ellas. */
  puedeSubir(i: number): boolean { return i > primeraPendiente(this.estado); }
  puedeBajar(i: number): boolean { return i >= primeraPendiente(this.estado) && i < this.estado.cola.length - 1; }

  porUid(_: number, c: CancionKaraoke): string { return c.uid; }
  miniatura(id: string): string { return miniaturaYoutube(id, 'default'); }
  duracion(seg: number): string { return duracionOGuion(seg); }
  minutos(i: number): number { return minutosHasta(this.estado, i); }
  limpiarTitulo(titulo: string): string { return limpiarTitulo(titulo); }
  variantes(titulo: string): string[] { return extraerVariantes(titulo); }

  private cambiar(fn: (est: EstadoKaraoke) => boolean): void {
    void this.salas.mutarKaraoke(this.codigo, fn, false);
  }

  reproducir(c: CancionKaraoke): void { this.cambiar(est => reproducirCancion(est, c.uid)); }
  repetir(c: CancionKaraoke, posicion: 'final' | 'siguiente'): void {
    const nombre = c.anadidaPor;
    this.cambiar(est => repetirCancion(est, c.uid, nombre, posicion));
  }
  mover(c: CancionKaraoke, destino: number): void { this.cambiar(est => moverCancion(est, c.uid, destino)); }

  quitar(c: CancionKaraoke, i: number): void {
    if (this.situacion(i) === 'actual' && !confirm(`¿Quitar "${c.titulo}"? Está sonando ahora.`)) return;
    this.cambiar(est => eliminarCancion(est, c.uid));
  }

  limpiar(): void { this.cambiar(limpiarCantadas); }

  vaciar(): void {
    if (!confirm('¿Vaciar toda la cola, incluidas las canciones ya cantadas?')) return;
    this.cambiar(vaciarCola);
  }
}
