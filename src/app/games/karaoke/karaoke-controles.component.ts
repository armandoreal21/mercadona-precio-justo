import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { EstadoKaraoke } from '../../core/models/sala.model';
import { SalaService } from '../../sala.service';
import {
  alternarPausa, cancionActual, cancionAnterior, fijarVolumen, reiniciarCancion, saltarTiempo, siguienteCancion
} from './karaoke.logic';

/** Botonera de transporte (anterior, ±10 s, pausa, siguiente, reiniciar) y volumen. Las órdenes las ejecuta el dispositivo que reproduce. */
@Component({
  selector: 'app-karaoke-controles',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="flex flex-col gap-2" [class.items-center]="compacto">
      <div class="flex items-center justify-center gap-1.5 sm:gap-2 flex-wrap">
        <button type="button" (click)="anterior()" [disabled]="!hayCola()" title="Canción anterior"
                [class]="boton">⏮</button>
        <button type="button" (click)="saltar(-10)" [disabled]="!sonando()" title="Retroceder 10 segundos"
                [class]="botonPequeno">−10s</button>
        <button type="button" (click)="pausa()" [disabled]="!puedeReproducir()" [title]="estado.fase === 'reproduciendo' ? 'Pausa' : 'Reproducir'"
                class="w-14 h-14 rounded-full bg-gradient-to-br from-yellow-400 to-amber-500 text-purple-950 text-2xl font-black shadow-lg hover:from-yellow-300 hover:to-amber-400 active:scale-95 transition disabled:opacity-40">
          {{ estado.fase === 'reproduciendo' ? '⏸' : '▶' }}
        </button>
        <button type="button" (click)="saltar(10)" [disabled]="!sonando()" title="Adelantar 10 segundos"
                [class]="botonPequeno">+10s</button>
        <button type="button" (click)="siguiente()" [disabled]="!haySiguiente()" title="Canción siguiente"
                [class]="boton">⏭</button>
        <button type="button" (click)="reiniciar()" [disabled]="!sonando()" title="Empezar la canción otra vez"
                [class]="boton">🔁</button>
      </div>

      <div class="flex items-center gap-2 w-full max-w-md" [class.mx-auto]="true">
        <button type="button" (click)="silencio()" title="Silenciar / restaurar volumen"
                class="text-lg w-8 shrink-0 hover:scale-110 transition">{{ estado.volumen === 0 ? '🔇' : (estado.volumen < 50 ? '🔉' : '🔊') }}</button>
        <input type="range" min="0" max="100" step="5" [value]="estado.volumen"
               (change)="cambiarVolumen($any($event.target).value)"
               class="flex-1 accent-yellow-400 h-2" aria-label="Volumen" />
        <span class="text-xs text-slate-300 w-8 text-right tabular-nums">{{ estado.volumen }}</span>
      </div>
    </div>
  `
})
export class KaraokeControlesComponent {
  @Input({ required: true }) estado!: EstadoKaraoke;
  @Input({ required: true }) codigo = '';
  @Input() compacto = false;

  private volumenPrevio = 60;

  readonly boton = 'min-w-11 h-11 px-3 rounded-xl bg-slate-700 hover:bg-slate-600 text-lg font-bold active:scale-95 transition disabled:opacity-40 disabled:hover:bg-slate-700';
  readonly botonPequeno = 'h-11 px-2.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-xs font-bold active:scale-95 transition disabled:opacity-40 disabled:hover:bg-slate-700';

  constructor(private salas: SalaService) {}

  hayCola(): boolean { return this.estado.cola.length > 0 && this.estado.indice >= 0; }
  sonando(): boolean { return this.estado.fase === 'reproduciendo' || this.estado.fase === 'pausado'; }
  haySiguiente(): boolean { return this.hayCola() && this.estado.fase !== 'parado'; }
  puedeReproducir(): boolean {
    if (this.estado.fase === 'parado') return this.estado.indice + 1 < this.estado.cola.length;
    return !!cancionActual(this.estado);
  }

  private cambiar(fn: (est: EstadoKaraoke) => boolean): void {
    // Sin reintentos: si la orden no cambia nada (p. ej. 'siguiente' al final de la cola) no hay que repetirla
    void this.salas.mutarKaraoke(this.codigo, fn, false);
  }

  anterior(): void { this.cambiar(cancionAnterior); }
  siguiente(): void { this.cambiar(siguienteCancion); }
  pausa(): void { this.cambiar(alternarPausa); }
  reiniciar(): void { this.cambiar(reiniciarCancion); }
  saltar(seg: number): void { this.cambiar(est => saltarTiempo(est, seg)); }

  cambiarVolumen(valor: string): void {
    const v = Number(valor);
    if (isFinite(v)) this.cambiar(est => fijarVolumen(est, v));
  }

  silencio(): void {
    if (this.estado.volumen > 0) {
      this.volumenPrevio = this.estado.volumen;
      this.cambiar(est => fijarVolumen(est, 0));
    } else {
      this.cambiar(est => fijarVolumen(est, this.volumenPrevio));
    }
  }
}
