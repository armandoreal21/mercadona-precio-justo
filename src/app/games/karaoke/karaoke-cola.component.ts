import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { CancionKaraoke, EstadoKaraoke } from '../../core/models/sala.model';
import { SalaService } from '../../sala.service';
import {
  duracionOGuion, eliminarCancion, limpiarCantadas, miniaturaYoutube, minutosHasta, moverCancion,
  ponerSiguiente, reproducirCancion, repetirCancion, resumenPendiente, vaciarCola
} from './karaoke.logic';

type SituacionFila = 'cantada' | 'actual' | 'siguiente' | 'pendiente';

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
        <span class="text-slate-400 font-normal">· toca ↺ para volver a cantarla</span>
      </button>

      <div *ngIf="estado.cola.length === 0"
           class="text-center py-10 px-4 rounded-2xl border-2 border-dashed border-slate-700 text-slate-400 text-sm">
        <div class="text-4xl mb-2">🎶</div>
        La cola está vacía.<br />Busca una canción y añádela para empezar.
      </div>

      <ul class="space-y-2">
        <ng-container *ngFor="let c of estado.cola; let i = index; trackBy: porUid">
          <li *ngIf="mostrarCantadas || i >= numCantadas()"
              draggable="true"
              (dragstart)="alIniciarArrastre($event, c.uid)"
              (dragover)="alSobrevolar($event, c.uid)"
              (drop)="alSoltar($event, c.uid)"
              (dragend)="alTerminarArrastre()"
              class="rounded-xl border p-2 flex gap-2 items-center transition"
              [ngClass]="clasesFila(i, c)">
            <div class="text-slate-500 cursor-grab select-none hidden sm:block" title="Arrastra para reordenar">⠿</div>

            <div class="relative shrink-0">
              <img [src]="miniatura(c.videoId)" alt="" loading="lazy" class="w-20 h-12 object-cover rounded-md bg-slate-800" />
              <span class="absolute bottom-0.5 right-0.5 bg-black/80 text-[10px] px-1 rounded tabular-nums">{{ duracion(c.duracionSeg) }}</span>
            </div>

            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5 flex-wrap mb-0.5">
                <span *ngIf="situacion(i) === 'actual'" class="text-[10px] font-black uppercase tracking-wide bg-yellow-400 text-purple-950 px-1.5 py-0.5 rounded">
                  {{ estado.fase === 'pausado' ? '⏸ En pausa' : '🎤 Sonando' }}
                </span>
                <span *ngIf="situacion(i) === 'siguiente'" class="text-[10px] font-black uppercase tracking-wide bg-cyan-400 text-slate-950 px-1.5 py-0.5 rounded">Siguiente</span>
                <span *ngIf="situacion(i) === 'pendiente' && estado.indice >= 0" class="text-[10px] text-slate-400">en ~{{ minutos(i) }} min</span>
                <span *ngIf="c.error" class="text-[10px] font-bold text-rose-300" [title]="c.error">⚠ No se pudo reproducir</span>
              </div>
              <div class="text-sm font-semibold leading-tight line-clamp-2" [title]="c.titulo">{{ c.titulo }}</div>
              <div class="text-[11px] text-slate-400 truncate">🎤 {{ c.anadidaPor || 'Anónimo' }} · {{ c.canal }}</div>
            </div>

            <div class="flex flex-col gap-1 shrink-0">
              <div class="flex gap-1">
                <button *ngIf="situacion(i) !== 'actual'" type="button" (click)="reproducir(c)"
                        [title]="situacion(i) === 'cantada' ? 'Volver a cantarla ahora' : 'Cantar ahora'"
                        class="w-9 h-9 rounded-lg bg-yellow-400 hover:bg-yellow-300 text-purple-950 font-black text-sm active:scale-95">
                  {{ situacion(i) === 'cantada' ? '↺' : '▶' }}
                </button>
                <button *ngIf="situacion(i) === 'pendiente'" type="button" (click)="siguiente(c)" title="Ponerla la siguiente"
                        class="w-9 h-9 rounded-lg bg-slate-700 hover:bg-slate-600 text-sm active:scale-95">⤒</button>
                <button *ngIf="situacion(i) === 'cantada'" type="button" (click)="repetir(c)" title="Añadirla otra vez al final"
                        class="w-9 h-9 rounded-lg bg-slate-700 hover:bg-slate-600 text-sm active:scale-95">➕</button>
              </div>
              <div class="flex gap-1">
                <button type="button" (click)="mover(c, i - 1)" [disabled]="i === 0" title="Subir"
                        class="w-9 h-7 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs disabled:opacity-30 active:scale-95">▲</button>
                <button type="button" (click)="mover(c, i + 1)" [disabled]="i === estado.cola.length - 1" title="Bajar"
                        class="w-9 h-7 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs disabled:opacity-30 active:scale-95">▼</button>
                <button type="button" (click)="quitar(c, i)" title="Quitar de la cola"
                        class="w-9 h-7 rounded-lg bg-rose-900/70 hover:bg-rose-800 text-xs active:scale-95">🗑</button>
              </div>
            </div>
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
  private arrastrando: string | null = null;
  destinoSobrevuelo: string | null = null;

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

  clasesFila(i: number, c: CancionKaraoke): string {
    const base = this.destinoSobrevuelo === c.uid && this.arrastrando !== c.uid ? 'ring-2 ring-cyan-400 ' : '';
    switch (this.situacion(i)) {
      case 'actual': return base + 'bg-purple-900/60 border-yellow-400';
      case 'siguiente': return base + 'bg-slate-800 border-cyan-500/60';
      case 'cantada': return base + 'bg-slate-900/60 border-slate-800 opacity-60';
      default: return base + 'bg-slate-800 border-slate-700';
    }
  }

  porUid(_: number, c: CancionKaraoke): string { return c.uid; }
  miniatura(id: string): string { return miniaturaYoutube(id, 'default'); }
  duracion(seg: number): string { return duracionOGuion(seg); }
  minutos(i: number): number { return minutosHasta(this.estado, i); }

  private cambiar(fn: (est: EstadoKaraoke) => boolean): void {
    void this.salas.mutarKaraoke(this.codigo, fn, false);
  }

  reproducir(c: CancionKaraoke): void { this.cambiar(est => reproducirCancion(est, c.uid)); }
  siguiente(c: CancionKaraoke): void { this.cambiar(est => ponerSiguiente(est, c.uid)); }
  repetir(c: CancionKaraoke): void {
    const nombre = c.anadidaPor;
    this.cambiar(est => repetirCancion(est, c.uid, nombre));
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

  // --- Arrastrar y soltar (escritorio y tablets); en móvil se usan los botones ▲ ▼ ---

  alIniciarArrastre(ev: DragEvent, uid: string): void {
    this.arrastrando = uid;
    if (ev.dataTransfer) {
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', uid);
    }
  }

  alSobrevolar(ev: DragEvent, uid: string): void {
    if (!this.arrastrando) return;
    ev.preventDefault();
    this.destinoSobrevuelo = uid;
  }

  alSoltar(ev: DragEvent, uid: string): void {
    ev.preventDefault();
    const origen = this.arrastrando;
    this.alTerminarArrastre();
    if (!origen || origen === uid) return;
    this.cambiar(est => {
      const destino = est.cola.findIndex(c => c.uid === uid);
      return destino >= 0 && moverCancion(est, origen, destino);
    });
  }

  alTerminarArrastre(): void {
    this.arrastrando = null;
    this.destinoSobrevuelo = null;
  }
}
