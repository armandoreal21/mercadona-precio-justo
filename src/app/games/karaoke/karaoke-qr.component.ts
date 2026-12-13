import { Component, Input, OnChanges, SimpleChanges } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { generarMatrizQr, matrizQrAPath } from './qr';

const CLAVE_BASE = 'mpj_karaoke_base_url';

/**
 * QR de acceso a la sala: lleva a /unirse con el código ya escrito.
 * Si la app se abre desde localhost, el móvil no podría llegar a esa dirección: se avisa y se permite
 * escribir la dirección de la red local (se recuerda en este dispositivo).
 */
@Component({
  selector: 'app-karaoke-qr',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="flex flex-col items-center gap-2 w-full">
      <div class="bg-white rounded-2xl p-1.5 shadow-lg shrink-0" [style.width.px]="tamano" [style.height.px]="tamano">
        <svg *ngIf="qr" [attr.viewBox]="'0 0 ' + qr.tam + ' ' + qr.tam" class="w-full h-full"
             shape-rendering="crispEdges" role="img" aria-label="Código QR para unirse a la sala">
          <path [attr.d]="qr.path" fill="#0f172a" />
        </svg>
        <div *ngIf="!qr" class="w-full h-full flex items-center justify-center text-center text-xs text-slate-600 p-2">
          No se pudo generar el QR
        </div>
      </div>

      <div *ngIf="mostrarEnlace" class="text-[11px] text-slate-300 text-center break-all leading-snug max-w-full">{{ url }}</div>

      <div *ngIf="editable && esLocal && !baseGuardada"
           class="w-full text-[11px] bg-amber-900/40 border border-amber-500/50 text-amber-200 rounded-lg p-2">
        Estás en <strong>localhost</strong>: el móvil no podrá abrir este enlace. Escribe la dirección de esta app en tu red
        (por ejemplo <span class="font-mono">http://192.168.1.20:4200</span>).
      </div>

      <div *ngIf="editable && (esLocal || editando)" class="w-full flex gap-1.5">
        <input [(ngModel)]="baseEditada" type="text" placeholder="http://192.168.1.20:4200"
               (keyup.enter)="guardarBase()"
               class="flex-1 min-w-0 bg-slate-800 border border-slate-600 rounded-lg px-2 py-1 text-xs text-white focus:outline-none focus:border-cyan-400" />
        <button type="button" (click)="guardarBase()"
                class="px-2.5 py-1 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold">Usar</button>
      </div>
      <div *ngIf="errorBase" class="text-[11px] text-rose-300">{{ errorBase }}</div>

      <button *ngIf="editable && !esLocal && !editando" type="button" (click)="editando = true"
              class="text-[11px] text-slate-400 hover:text-slate-200 underline">Cambiar dirección</button>
    </div>
  `
})
export class KaraokeQrComponent implements OnChanges {
  @Input({ required: true }) codigo = '';
  @Input() tamano = 180;
  @Input() mostrarEnlace = true;
  @Input() editable = true;

  qr: { path: string; tam: number } | null = null;
  url = '';
  esLocal = false;
  baseGuardada = false;
  editando = false;
  baseEditada = '';
  errorBase: string | null = null;

  ngOnChanges(_: SimpleChanges): void {
    this.calcular();
  }

  private baseUrl(): string {
    try {
      const guardada = localStorage.getItem(CLAVE_BASE);
      this.baseGuardada = !!guardada;
      if (guardada) return guardada;
    } catch (e) { /* sin localStorage */ }
    return typeof window !== 'undefined' && window.location ? window.location.origin : '';
  }

  private calcular(): void {
    const base = this.baseUrl();
    this.esLocal = typeof window !== 'undefined' && /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(window.location.hostname);
    this.url = `${base}/unirse?codigo=${encodeURIComponent(this.codigo)}`;
    try {
      this.qr = base ? matrizQrAPath(generarMatrizQr(this.url, 'M')) : null;
    } catch (e) {
      this.qr = null;
    }
  }

  guardarBase(): void {
    this.errorBase = null;
    const valor = (this.baseEditada || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+/i.test(valor)) {
      this.errorBase = 'Escribe la dirección completa, empezando por http:// o https://';
      return;
    }
    try {
      localStorage.setItem(CLAVE_BASE, valor);
    } catch (e) { /* sin localStorage */ }
    this.editando = false;
    this.baseEditada = '';
    this.calcular();
  }
}
