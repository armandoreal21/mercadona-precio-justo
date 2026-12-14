import { Component, Input, OnChanges, SimpleChanges } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { EstadoKaraoke, Sala } from '../../core/models/sala.model';
import { SalaService } from '../../sala.service';
import { KaraokeBuscadorComponent } from './karaoke-buscador.component';
import { KaraokeCatalogoComponent } from './karaoke-catalogo.component';
import { KaraokeColaComponent } from './karaoke-cola.component';
import { KaraokeControlesComponent } from './karaoke-controles.component';
import { KaraokeQrComponent } from './karaoke-qr.component';
import { KaraokeReproductorComponent } from './karaoke-reproductor.component';
import { cancionActual, estadoKaraokeInicial, miniaturaYoutube, normalizarEstadoKaraoke, resumenPendiente } from './karaoke.logic';

type VistaKaraoke = 'pantalla' | 'mando';
type PestanaKaraoke = 'cola' | 'buscar' | 'catalogo';

/**
 * Karaoke: sala compartida donde todos pueden gestionar la cola.
 * - Vista "pantalla" (TV o tablet): reproduce el vídeo, enseña el QR y permite buscar y gestionar la cola.
 * - Vista "mando" (móvil): no reproduce; busca canciones, gestiona la cola y controla la pantalla.
 * Si solo hay un dispositivo, la vista "pantalla" lo hace todo.
 */
@Component({
  selector: 'app-karaoke',
  standalone: true,
  imports: [
    CommonModule, KaraokeReproductorComponent, KaraokeColaComponent, KaraokeBuscadorComponent, KaraokeCatalogoComponent,
    KaraokeControlesComponent, KaraokeQrComponent
  ],
  template: `
    <div class="min-h-screen bg-gradient-to-b from-slate-950 via-purple-950/80 to-slate-950 text-white p-3 sm:p-4">
      <div class="mx-auto" [ngClass]="vista === 'pantalla' ? 'max-w-[1600px]' : 'max-w-xl'">

        <!-- Cabecera -->
        <header class="flex items-center justify-between gap-2 mb-3 flex-wrap">
          <div class="min-w-0">
            <h1 class="text-xl sm:text-2xl font-black bg-gradient-to-r from-yellow-300 via-pink-400 to-cyan-300 bg-clip-text text-transparent leading-tight">🎤 Karaoke</h1>
            <div class="text-xs text-slate-400 truncate">
              {{ sala.nombre }} · código <span class="font-mono font-bold text-cyan-300 tracking-widest">{{ sala.codigo }}</span>
              <span *ngIf="currentName"> · {{ currentName }}</span>
            </div>
          </div>
          <div class="flex items-center gap-1.5 flex-wrap">
            <button type="button" (click)="cambiarVista()"
                    class="px-3 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-bold active:scale-95"
                    [title]="vista === 'pantalla' ? 'Cambiar a vista de mando (sin reproducir aquí)' : 'Cambiar a vista de pantalla (reproduce aquí)'">
              {{ vista === 'pantalla' ? '📺 Pantalla' : '📱 Mando' }} ⇄
            </button>
            <button *ngIf="vista === 'mando'" type="button" (click)="mostrarQr = true"
                    class="px-3 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-bold active:scale-95">Invitar</button>
            <button type="button" (click)="salir()"
                    class="px-3 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-bold active:scale-95">Salir</button>
            <button type="button" (click)="cerrarSala()"
                    class="px-3 h-9 rounded-xl bg-rose-900/60 hover:bg-rose-800 border border-rose-700/60 text-xs font-bold text-rose-200 active:scale-95">Cerrar sala</button>
          </div>
        </header>

        <!-- ============ VISTA PANTALLA (TV / tablet) ============ -->
        <div *ngIf="vista === 'pantalla'" class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_26rem] items-start">
          <section>
            <app-karaoke-reproductor [estado]="estado" [codigo]="sala.codigo" [silenciar]="previsualizando"></app-karaoke-reproductor>
          </section>

          <aside class="space-y-3 min-w-0">
            <div class="flex items-center gap-3 bg-slate-900/80 border border-slate-700 rounded-2xl p-3">
              <app-karaoke-qr [codigo]="sala.codigo" [tamano]="116" [mostrarEnlace]="false"></app-karaoke-qr>
              <div class="text-xs text-slate-300 leading-snug">
                <div class="font-bold text-white text-sm mb-1">Únete desde el móvil</div>
                Escanea el QR para añadir canciones y gestionar la cola. Código:
                <span class="font-mono font-black text-cyan-300 tracking-widest">{{ sala.codigo }}</span>
              </div>
            </div>
            <ng-container *ngTemplateOutlet="pestanas"></ng-container>
          </aside>
        </div>

        <!-- ============ VISTA MANDO (móvil) ============ -->
        <div *ngIf="vista === 'mando'" class="space-y-3">
          <div class="bg-slate-900/80 border border-slate-700 rounded-2xl p-3 space-y-3">
            <div class="flex gap-3 items-center">
              <img *ngIf="actual" [src]="miniatura(actual.videoId)" alt="" class="w-24 aspect-video object-cover rounded-lg bg-slate-800" />
              <div *ngIf="!actual" class="w-24 aspect-video rounded-lg bg-slate-800 flex items-center justify-center text-2xl">🎶</div>
              <div class="min-w-0 flex-1">
                <div class="text-[10px] uppercase tracking-widest font-bold"
                     [ngClass]="estado.fase === 'reproduciendo' ? 'text-emerald-300' : 'text-slate-400'">{{ etiquetaFase() }}</div>
                <div class="font-bold leading-tight line-clamp-2">{{ actual ? actual.titulo : 'Nada en la cola todavía' }}</div>
                <div *ngIf="actual" class="text-xs text-yellow-300 truncate">🎤 {{ actual.anadidaPor || 'Anónimo' }}</div>
              </div>
            </div>
            <app-karaoke-controles [estado]="estado" [codigo]="sala.codigo"></app-karaoke-controles>
            <div class="text-[11px] text-slate-500 text-center">
              Este móvil controla la pantalla: el vídeo suena en el dispositivo en vista «Pantalla».
            </div>
          </div>
          <ng-container *ngTemplateOutlet="pestanas"></ng-container>
        </div>
      </div>

      <!-- Pestañas Añadir / Catálogo / Cola (compartidas por las dos vistas) -->
      <ng-template #pestanas>
        <div class="bg-slate-900/80 border border-slate-700 rounded-2xl p-3">
          <div class="grid grid-cols-3 gap-1.5 mb-3 bg-slate-950/60 p-1 rounded-xl">
            <button type="button" (click)="pestana = 'buscar'"
                    class="h-10 rounded-lg text-sm font-bold transition"
                    [ngClass]="pestana === 'buscar' ? 'bg-yellow-400 text-purple-950' : 'text-slate-300 hover:bg-slate-800'">➕ Añadir</button>
            <button type="button" (click)="pestana = 'catalogo'"
                    class="h-10 rounded-lg text-sm font-bold transition"
                    [ngClass]="pestana === 'catalogo' ? 'bg-yellow-400 text-purple-950' : 'text-slate-300 hover:bg-slate-800'">📚 Catálogo</button>
            <button type="button" (click)="pestana = 'cola'"
                    class="h-10 rounded-lg text-sm font-bold transition"
                    [ngClass]="pestana === 'cola' ? 'bg-yellow-400 text-purple-950' : 'text-slate-300 hover:bg-slate-800'">
              📋 Cola <span class="ml-1 text-xs opacity-80">({{ pendientes() }})</span>
            </button>
          </div>
          <!-- Las dos se mantienen montadas para no perder los resultados de la búsqueda -->
          <div class="overflow-y-auto overscroll-contain pr-1 min-h-[12rem]"
               [ngClass]="vista === 'pantalla' ? 'max-h-[calc(100vh-21rem)]' : 'max-h-[65vh]'">
          <div [class.hidden]="pestana !== 'buscar'">
            <app-karaoke-buscador [estado]="estado" [codigo]="sala.codigo" [usuario]="currentName || ''"
                                  (previsualizando)="previsualizando = $event"></app-karaoke-buscador>
          </div>
          <div [class.hidden]="pestana !== 'catalogo'">
            <app-karaoke-catalogo [estado]="estado" [codigo]="sala.codigo" [usuario]="currentName || ''"
                                  (previsualizando)="previsualizando = $event"></app-karaoke-catalogo>
          </div>
          <div [class.hidden]="pestana !== 'cola'">
            <app-karaoke-cola [estado]="estado" [codigo]="sala.codigo"></app-karaoke-cola>
          </div>
          </div>
        </div>
      </ng-template>

      <!-- Invitar (QR) desde el mando -->
      <div *ngIf="mostrarQr" class="fixed inset-0 z-[110] flex items-center justify-center p-4">
        <div class="absolute inset-0 bg-black/80" (click)="mostrarQr = false"></div>
        <div class="relative bg-slate-900 border border-slate-600 rounded-2xl p-5 w-full max-w-sm text-center space-y-3">
          <div class="font-black text-lg text-yellow-300">Invita a más gente</div>
          <app-karaoke-qr [codigo]="sala.codigo" [tamano]="240"></app-karaoke-qr>
          <div class="text-xs text-slate-400">Código <span class="font-mono font-black text-cyan-300 tracking-widest text-sm">{{ sala.codigo }}</span></div>
          <button type="button" (click)="mostrarQr = false" class="w-full h-10 rounded-xl bg-slate-700 hover:bg-slate-600 font-semibold text-sm">Cerrar</button>
        </div>
      </div>
    </div>
  `
})
export class KaraokeComponent implements OnChanges {
  @Input({ required: true }) sala!: Sala;
  @Input() currentName: string | null = null;
  @Input() isAdmin = true;

  estado: EstadoKaraoke = estadoKaraokeInicial();
  vista: VistaKaraoke = 'pantalla';
  pestana: PestanaKaraoke = 'buscar';
  previsualizando = false;
  mostrarQr = false;
  private vistaLeida = false;

  constructor(private salas: SalaService, private router: Router) {}

  ngOnChanges(cambios: SimpleChanges): void {
    if (cambios['sala'] && this.sala) {
      this.estado = normalizarEstadoKaraoke(this.sala.estadoKaraoke || estadoKaraokeInicial());
      if (!this.vistaLeida) {
        this.vistaLeida = true;
        this.vista = this.leerVistaInicial();
      }
    }
  }

  get actual() { return cancionActual(this.estado); }

  miniatura(id: string): string { return miniaturaYoutube(id, 'mqdefault'); }

  pendientes(): number { return resumenPendiente(this.estado).canciones; }

  etiquetaFase(): string {
    switch (this.estado.fase) {
      case 'reproduciendo': return 'Sonando ahora';
      case 'pausado': return 'En pausa';
      case 'intermedio': return 'Siguiente canción';
      default: return this.estado.cola.length ? 'Cola terminada' : 'Sin canciones';
    }
  }

  // --- Vista (pantalla o mando) ---

  private clave(): string { return `mpj_karaoke_vista_${this.sala.codigo}`; }

  private leerVistaInicial(): VistaKaraoke {
    try {
      const guardada = localStorage.getItem(this.clave());
      if (guardada === 'pantalla' || guardada === 'mando') return guardada;
      const actual = JSON.parse(localStorage.getItem('mpj_current') || 'null');
      if (actual && actual.codigo === this.sala.codigo && (actual.vista === 'pantalla' || actual.vista === 'mando')) return actual.vista;
    } catch (e) { /* sin localStorage */ }
    return 'pantalla';
  }

  cambiarVista(): void {
    this.vista = this.vista === 'pantalla' ? 'mando' : 'pantalla';
    try { localStorage.setItem(this.clave(), this.vista); } catch (e) { /* sin localStorage */ }
  }

  // --- Salir / cerrar ---

  salir(): void {
    void this.router.navigate(['/unirse']);
  }

  cerrarSala(): void {
    if (!confirm('¿Cerrar la sala para todos? Se perderá la cola de canciones.')) return;
    this.salas.eliminarSala(this.sala.codigo);
    void this.router.navigate(['/unirse']);
  }
}
