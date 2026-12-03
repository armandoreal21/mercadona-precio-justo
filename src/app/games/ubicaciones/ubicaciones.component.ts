import { Component, ElementRef, Input, NgZone, OnChanges, OnDestroy, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Sala, UbicacionAportada } from '../../core/models/sala.model';
import { SalaService } from '../../sala.service';
import { Coordenada, distanciaAPieM, parsearCoordenada } from './ubicaciones.logic';

/**
 * Pantalla de Ubicaciones.
 * modo 'sala': juego independiente (estado en sala.estadoUbicaciones).
 * modo 'minijuego': una ronda dentro de Minijuegos por equipos (estado en el turno).
 *
 * El punto se elige con un pin fijo en el centro del mapa (se mueve el mapa y se pulsa "Usar este lugar").
 * Los pines de los puntos y el pin central los dibuja Angular, no Leaflet.
 */
@Component({
  selector: 'app-ubicaciones',
  standalone: true,
  imports: [CommonModule, FormsModule],
  styles: [`
    .mapa-ubicacion { background: #e2e8f0; }
    .pin-centro {
      position: absolute;
      left: 50%;
      top: 50%;
      transform: translate(-50%, -100%);
      font-size: 34px;
      line-height: 1;
      pointer-events: none;
      z-index: 1000;
      text-shadow: 0 0 3px #fff, 0 2px 4px rgba(0, 0, 0, 0.6);
    }
    .punto-mapa {
      position: absolute;
      transform: translate(-50%, -100%);
      font-size: 24px;
      line-height: 1;
      pointer-events: none;
      z-index: 900;
      text-shadow: 0 0 3px #fff, 0 2px 4px rgba(0, 0, 0, 0.6);
    }
    .punto-mapa.oculto { display: none; }
    .etiqueta-punto {
      position: absolute;
      left: 50%;
      bottom: -16px;
      transform: translateX(-50%);
      white-space: nowrap;
      font-size: 10px;
      line-height: 1.2;
      color: #fff;
      background: rgba(15, 23, 42, 0.85);
      padding: 0 4px;
      border-radius: 4px;
      text-shadow: none;
    }
    /* Reglas mínimas de Leaflet por si su CSS no se aplica o un reset global deforma las teselas */
    :host ::ng-deep .leaflet-container { overflow: hidden; }
    :host ::ng-deep .leaflet-pane,
    :host ::ng-deep .leaflet-tile,
    :host ::ng-deep .leaflet-tile-container { position: absolute; left: 0; top: 0; }
    :host ::ng-deep .leaflet-container img.leaflet-tile {
      max-width: none !important;
      max-height: none !important;
      width: 256px !important;
      height: 256px !important;
      filter: none !important;
      opacity: 1 !important;
    }
    :host ::ng-deep .leaflet-tile { visibility: hidden; }
    :host ::ng-deep .leaflet-tile-loaded { visibility: inherit; }
  `],
  template: `
    <div *ngIf="sala" class="flex flex-col items-center gap-4 w-full">
      <div class="bg-slate-900 p-6 rounded-xl w-full max-w-lg mx-auto">
        <div class="flex justify-between items-center text-xs mb-2">
          <span class="font-bold text-cyan-300">📍 Ubicaciones</span>
          <span *ngIf="est" class="text-slate-300">{{ modo === 'minijuego' ? 'Ronda interna' : 'Ronda' }} {{ est.ronda }} de {{ est.totalRondas }}</span>
        </div>

        <!-- APORTANDO: cada jugador elige su punto -->
        <ng-container *ngIf="!est || est.fase === 'aportando'">
          <div class="text-center space-y-1">
            <div class="text-[11px] uppercase tracking-wider text-cyan-300">Tu punto</div>
            <div class="text-xs text-slate-400">
              Elige un lugar real y dile a los demás qué es. Luego se cruzan dos puntos al azar y todos estiman cuántos metros hay andando entre ellos.
            </div>
          </div>

          <!-- Ya has añadido tu punto -->
          <div *ngIf="yaAporto" class="mt-4 rounded-xl bg-emerald-900/30 border border-emerald-600/40 px-4 py-3 text-center">
            <div class="text-sm font-semibold text-emerald-300">✓ Ya has añadido tu punto</div>
            <div class="text-xs text-slate-300 mt-1" *ngIf="miPunto as mp">{{ mp.descripcion }}</div>
          </div>

          <!-- Formulario para elegir el punto -->
          <div *ngIf="currentName && !yaAporto" class="mt-4 space-y-3" [ngClass]="ampliado ? 'fixed inset-0 z-[70] bg-slate-900 p-3 flex flex-col gap-3 overflow-y-auto' : ''">

            <!-- Paso 1: lugar -->
            <div class="space-y-2">
              <div class="text-xs font-bold text-white">1 · Elige el lugar</div>
              <div class="flex gap-2">
                <input [(ngModel)]="busqueda" (keyup.enter)="buscarLugar()" placeholder="Buscar un lugar (ej: Puerta del Sol)"
                       class="flex-1 min-w-0 bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-white text-sm" />
                <button (click)="buscarLugar()" [disabled]="buscando"
                        class="shrink-0 bg-slate-700 hover:bg-slate-600 disabled:opacity-60 text-white font-bold px-4 py-2 rounded-lg text-sm">
                  {{ buscando ? 'Buscando…' : 'Buscar' }}
                </button>
              </div>
              <div *ngIf="resultados.length > 0" class="space-y-1">
                <button *ngFor="let r of resultados" (click)="elegirResultado(r)"
                        class="w-full text-left text-xs bg-slate-800 hover:bg-slate-700 rounded-lg px-3 py-2 text-slate-200">
                  {{ r.nombre }}
                </button>
              </div>

              <div class="relative w-full rounded-xl border border-slate-600 overflow-hidden"
                   [ngClass]="ampliado ? 'flex-1 min-h-[55vh]' : 'h-64'">
                <div #mapaEl class="mapa-ubicacion absolute inset-0"></div>
                <div class="pin-centro">📍</div>
                <div class="absolute right-2 top-2 z-[1000] flex flex-col gap-1">
                  <button type="button" (click)="alternarAmpliado()" [title]="ampliado ? 'Reducir mapa' : 'Ampliar mapa'"
                          class="w-9 h-9 rounded-lg bg-slate-900/85 border border-slate-500 text-white font-black text-base">{{ ampliado ? '✕' : '⤢' }}</button>
                  <button type="button" (click)="zoomMas()" title="Acercar"
                          class="w-9 h-9 rounded-lg bg-slate-900/85 border border-slate-500 text-white font-black text-lg">+</button>
                  <button type="button" (click)="zoomMenos()" title="Alejar"
                          class="w-9 h-9 rounded-lg bg-slate-900/85 border border-slate-500 text-white font-black text-lg">−</button>
                </div>
                <div *ngFor="let p of puntosMapa" class="punto-mapa" [class.oculto]="ocultarPuntos"
                     [style.left.px]="p.x" [style.top.px]="p.y" [title]="p.jugador + ': ' + p.descripcion">
                  📍<span class="etiqueta-punto">{{ p.jugador }}</span>
                </div>
              </div>
              <div class="text-[11px] text-slate-500 text-center">Mueve el mapa para colocar el pin sobre el lugar</div>

              <div class="flex items-center gap-2 rounded-lg bg-slate-950 border border-slate-700 px-3 py-2">
                <span class="text-base">{{ coordElegida ? '📍' : '○' }}</span>
                <div class="flex-1 min-w-0">
                  <div class="text-[11px] text-slate-400">Lugar elegido</div>
                  <div class="text-xs text-white font-mono truncate">{{ coordElegida ? textoCoordenadasElegidas : 'Ninguno todavía' }}</div>
                </div>
                <button type="button" (click)="usarCentro()"
                        class="shrink-0 bg-cyan-400 hover:bg-cyan-300 text-slate-900 font-bold px-3 py-2 rounded-lg text-xs">
                  Usar este lugar
                </button>
              </div>

              <details class="text-xs text-slate-400">
                <summary class="cursor-pointer hover:text-slate-200">Pegar coordenadas de Google Maps</summary>
                <input [(ngModel)]="textoCoord" (change)="aplicarTexto()" placeholder="40.4168, -3.7038"
                       class="mt-2 w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-white text-sm" />
              </details>
            </div>

            <!-- Paso 2: descripción -->
            <div class="space-y-2">
              <div class="text-xs font-bold text-white">2 · Di qué es</div>
              <input [(ngModel)]="descripcion" (input)="guardarBorrador()" maxlength="120" placeholder="Ej: Estatua de Colón"
                     class="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-white text-sm" />
              <div class="flex justify-between text-[11px]">
                <span [ngClass]="coordElegida ? 'text-emerald-300' : 'text-slate-500'">{{ coordElegida ? '✓' : '○' }} Lugar elegido</span>
                <span [ngClass]="descripcionValida ? 'text-emerald-300' : 'text-slate-500'">{{ descripcionValida ? '✓' : '○' }} Descripción (mín. 3 letras)</span>
              </div>
            </div>

            <!-- Aviso de error, encima del botón -->
            <div *ngIf="errorMsg" class="rounded-lg bg-rose-900/40 border border-rose-600/50 px-3 py-2 text-xs text-rose-200">
              {{ errorMsg }}
            </div>

            <button (click)="aportar()" [disabled]="!puntoListo"
                    class="w-full bg-cyan-400 hover:bg-cyan-300 disabled:bg-slate-700 disabled:text-slate-400 text-slate-900 font-black py-3 rounded-lg text-sm transition">
              Añadir mi punto
            </button>
          </div>
        </ng-container>

        <!-- Mapa de resumen con todos los puntos -->
        <div *ngIf="!(currentName && !yaAporto) && listaAportes.length > 0 && (!est || est.fase === 'aportando')" class="mt-4 space-y-2">
          <div class="text-[11px] uppercase tracking-wider text-slate-400">Puntos de la partida</div>
          <div class="relative w-full rounded-xl border border-slate-600 overflow-hidden"
               [ngClass]="ampliadoResumen ? 'fixed inset-0 z-[70] rounded-none border-0' : 'h-64'">
            <div #mapaResumen class="mapa-ubicacion absolute inset-0"></div>
            <div class="absolute right-2 top-2 z-[1000] flex flex-col gap-1">
              <button type="button" (click)="alternarAmpliadoResumen()" title="Ampliar o reducir"
                      class="w-9 h-9 rounded-lg bg-slate-900/85 border border-slate-500 text-white font-black text-base">{{ ampliadoResumen ? '✕' : '⤢' }}</button>
              <button type="button" (click)="zoomMasResumen()" title="Acercar"
                      class="w-9 h-9 rounded-lg bg-slate-900/85 border border-slate-500 text-white font-black text-lg">+</button>
              <button type="button" (click)="zoomMenosResumen()" title="Alejar"
                      class="w-9 h-9 rounded-lg bg-slate-900/85 border border-slate-500 text-white font-black text-lg">−</button>
            </div>
            <div *ngFor="let p of puntosResumen" class="punto-mapa" [class.oculto]="ocultarPuntosResumen"
                 [style.left.px]="p.x" [style.top.px]="p.y">
              📍<span class="etiqueta-punto">{{ p.jugador }}</span>
            </div>
          </div>
        </div>

        <!-- Quién ha puesto punto y quién falta -->
        <div *ngIf="!est || est.fase === 'aportando'" class="mt-4 space-y-2">
          <div class="flex justify-between text-[11px] text-slate-400">
            <span>Puntos añadidos</span>
            <span>{{ listaAportes.length }}/{{ sala.jugadores.length }}</span>
          </div>
          <div *ngIf="listaAportes.length > 0" class="space-y-1 max-h-48 overflow-y-auto pr-1">
            <div *ngFor="let u of listaAportes" class="flex justify-between items-center gap-2 bg-slate-800 rounded-lg px-3 py-2 text-xs">
              <span class="font-bold text-white whitespace-nowrap">📍 {{ u.jugador }}</span>
              <span class="text-slate-300 truncate">{{ u.descripcion }}</span>
            </div>
          </div>
          <div *ngIf="pendientes.length > 0" class="text-xs text-amber-300">
            Falta: {{ pendientes.join(', ') }}
          </div>
        </div>

        <div *ngIf="isAdmin && (!est || est.fase === 'aportando')" class="w-full mt-4 p-4 bg-slate-900 rounded-xl border border-slate-700">
          <div class="text-sm text-slate-300 font-semibold mb-2">Opciones de la partida (Admin)</div>
          <button (click)="empezarRondas()" [disabled]="listaAportes.length < 2"
                  class="w-full px-4 py-2 bg-yellow-400 text-purple-900 rounded-lg font-bold transition-all hover:bg-yellow-300 disabled:opacity-60">
            ▶ Empezar rondas
          </button>
          <div *ngIf="listaAportes.length < 2" class="text-[11px] text-slate-500 text-center mt-2">Hacen falta al menos 2 puntos.</div>
        </div>

        <!-- ESTIMANDO: se muestran los dos puntos y se estima la distancia -->
        <ng-container *ngIf="est?.fase === 'estimando' && pareja as p">
          <h3 class="text-xl font-bold text-center">{{ p.a.descripcion }} ⇄ {{ p.b.descripcion }}</h3>
          <div class="text-xs text-slate-400 text-center mt-1">Propuestos por {{ p.a.jugador }} y {{ p.b.jugador }}</div>

          <div class="mt-4 w-full">
            <button (click)="abrirClasificacion()"
                    class="bg-slate-700 text-slate-100 px-4 py-2 rounded w-full hover:bg-slate-600 transition">
              Ver clasificación
            </button>
          </div>

          <div class="mt-4 w-full max-w-md mx-auto">
            <div *ngIf="currentName && !yaEstime" class="flex flex-col sm:flex-row sm:items-center sm:gap-3">
              <input type="number" min="0" [(ngModel)]="estimacionValor" placeholder="Distancia"
                     class="w-full sm:flex-1 text-center bg-slate-700 rounded px-3 py-2 text-white font-bold" />
              <select [(ngModel)]="unidad" class="mt-2 sm:mt-0 sm:ml-2 bg-slate-700 rounded px-2 py-2 text-white text-sm">
                <option value="m">Metros</option>
                <option value="km">Kilómetros</option>
              </select>
              <button (click)="enviarEstimacion()"
                      class="mt-3 sm:mt-0 sm:ml-2 w-full sm:w-auto bg-cyan-400 text-slate-900 font-bold px-4 py-2 rounded text-sm hover:bg-cyan-300 transition">
                Enviar
              </button>
            </div>
            <div *ngIf="yaEstime" class="mt-2 text-xs text-emerald-400 text-center font-semibold">✓ Estimación enviada</div>
            <div *ngIf="errorMsg" class="mt-2 rounded-lg bg-rose-900/40 border border-rose-600/50 px-3 py-2 text-xs text-rose-200">{{ errorMsg }}</div>
          </div>

          <div *ngIf="isAdmin" class="w-full mt-6 p-4 bg-slate-900 rounded-xl border border-slate-700">
            <div class="text-sm text-slate-300 font-semibold mb-2">Opciones de la partida (Admin)</div>
            <button (click)="revelar()" [disabled]="calculando"
                    class="w-full px-4 py-2 bg-yellow-400 text-purple-900 rounded-lg font-bold transition-all hover:bg-yellow-300 disabled:opacity-60">
              {{ calculando ? 'Calculando la ruta…' : 'Revelar distancia' }}
            </button>
          </div>
        </ng-container>

        <!-- REVELACIÓN: el resultado se muestra en la ventana de resultados -->
        <ng-container *ngIf="est?.fase === 'revelacion' && est?.resultado">
          <div class="text-center text-sm text-slate-300">
            Distancia real: <b class="text-yellow-300">{{ formatearMetros(est.resultado.metrosReales) }}</b>
          </div>
          <div class="mt-4 w-full">
            <button (click)="abrirClasificacion()"
                    class="bg-slate-700 text-slate-100 px-4 py-2 rounded w-full hover:bg-slate-600 transition">
              Ver clasificación
            </button>
          </div>
          <div *ngIf="isAdmin" class="w-full mt-6 p-4 bg-slate-900 rounded-xl border border-slate-700">
            <div class="text-sm text-slate-300 font-semibold mb-2">Opciones de la partida (Admin)</div>
            <button (click)="siguienteRonda()"
                    class="w-full px-4 py-2 bg-yellow-400 text-purple-900 rounded-lg font-bold transition-all hover:bg-yellow-300">
              {{ modo === 'minijuego' && est && est.ronda >= est.totalRondas ? 'Terminar y dar el punto' : 'Siguiente ronda' }}
            </button>
          </div>
        </ng-container>

        <!-- TERMINADO (solo juego independiente) -->
        <ng-container *ngIf="modo === 'sala' && est?.fase === 'terminado'">
          <div class="text-center space-y-1 mt-2">
            <div class="text-sm font-black text-yellow-300">🏁 Fin del juego</div>
            <div *ngIf="est?.ganadorJugador" class="text-sm text-white">
              Gana {{ est?.ganadorJugador }}<span *ngIf="est?.ganadorEquipoId"> · punto para su equipo</span>
            </div>
          </div>
          <button *ngIf="isAdmin" (click)="reiniciar()" class="mt-4 w-full bg-orange-400 text-slate-950 font-black py-2.5 rounded-lg text-sm">
            Reiniciar juego
          </button>
        </ng-container>
      </div>

      <!-- Esperando estimaciones (como "Esperando apuestas" en Precio Justo) -->
      <div *ngIf="esperandoVisible && est?.fase === 'estimando'" class="fixed inset-0 z-40 flex items-center justify-center p-4">
        <div class="absolute inset-0 bg-black/50" (click)="esperandoVisible = false"></div>
        <div class="relative max-w-md w-full bg-slate-800 rounded-xl p-4 text-white">
          <h4 class="text-lg font-bold mb-2">Esperando estimaciones</h4>
          <ul class="space-y-2 max-h-72 overflow-y-auto">
            <li *ngFor="let e of estadoEstimaciones" class="flex justify-between items-center p-2 bg-slate-900 rounded">
              <div class="text-sm">{{ e.nombre }}</div>
              <div class="text-sm" [class.text-green-400]="e.estimado" [class.text-slate-400]="!e.estimado">
                {{ e.estimado ? 'Estimado' : 'Sin estimar' }}
              </div>
            </li>
          </ul>
          <div class="mt-4 flex justify-end">
            <button (click)="esperandoVisible = false" class="px-4 py-2 rounded bg-slate-700 hover:bg-slate-600 transition">Cerrar</button>
          </div>
        </div>
      </div>

      <!-- Resultados (como "Resultados" en Precio Justo) -->
      <div *ngIf="resultadosVisible && est?.fase === 'revelacion' && est?.resultado" class="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div class="absolute inset-0 bg-black/60" (click)="resultadosVisible = false"></div>
        <div class="relative max-w-lg w-full bg-slate-800 rounded-xl p-4 text-white">
          <h4 class="text-lg font-bold mb-2">Resultados - Distancia real: {{ formatearMetros(est.resultado.metrosReales) }}</h4>
          <ul class="space-y-2 max-h-64 overflow-auto">
            <li *ngFor="let f of filasResultados" class="flex justify-between items-center p-2 bg-slate-900 rounded">
              <div>
                <div class="font-semibold"><strong>{{ f.nombre }}</strong></div>
                <div class="text-sm text-slate-400">
                  Desviación: {{ formatearMetros(f.delta) }}
                  <span> — Estimación: {{ formatearMetros(f.metros) }}</span>
                  <span *ngIf="f.metros > est.resultado.metrosReales" class="text-emerald-300"> (arriba)</span>
                  <span *ngIf="f.metros < est.resultado.metrosReales" class="text-rose-300"> (abajo)</span>
                  <span *ngIf="f.metros === est.resultado.metrosReales"> (exacto)</span>
                </div>
              </div>
              <div class="text-yellow-300 font-bold">+{{ f.puntos }}</div>
            </li>
          </ul>
          <div *ngIf="filasResultados.length === 0" class="text-center text-slate-400 p-4">No hay estimaciones en esta ronda.</div>
          <div class="mt-4 flex justify-end">
            <button (click)="resultadosVisible = false" class="px-4 py-2 rounded bg-slate-700 hover:bg-slate-600 transition">Cerrar</button>
          </div>
        </div>
      </div>

      <!-- Clasificación (como "Ver clasificación" en Precio Justo) -->
      <div *ngIf="clasificacionVisible" class="fixed inset-0 z-40 flex items-center justify-center p-4">
        <div class="absolute inset-0 bg-black/50" (click)="clasificacionVisible = false"></div>
        <div class="relative max-w-md w-full bg-slate-800 rounded-xl p-4 text-white">
          <h4 class="text-lg font-bold mb-2">Clasificación</h4>
          <ul class="space-y-2 max-h-72 overflow-y-auto">
            <li *ngFor="let r of rankingPuntos; let i = index" class="flex justify-between items-center p-2 bg-slate-900 rounded">
              <div class="text-sm">{{ i + 1 }}. {{ r.nombre }}</div>
              <div class="text-sm font-bold text-yellow-300">{{ r.puntos }} pts</div>
            </li>
            <li *ngIf="rankingPuntos.length === 0" class="text-center text-slate-400 p-4">No hay puntuaciones todavía.</li>
          </ul>
          <div class="mt-4 flex justify-end">
            <button (click)="clasificacionVisible = false" class="px-4 py-2 rounded bg-slate-700 hover:bg-slate-600 transition">Cerrar</button>
          </div>
        </div>
      </div>
    </div>
  `
})
export class UbicacionesComponent implements OnChanges, OnDestroy {
  @Input() sala!: Sala;
  @Input() currentName: string | null = null;
  @Input() isAdmin = false;
  @Input() modo: 'sala' | 'minijuego' = 'sala';
  /** Turno de minijuego (solo en modo 'minijuego'): su estado está en turno.ubicaciones. */
  @Input() turno: any = null;

  /** Mapa de resumen: todos los puntos, visible cuando ya no se elige punto. */
  @ViewChild('mapaResumen') set mapaResumenEl(ref: ElementRef<HTMLElement> | undefined) {
    if (ref && ref.nativeElement) {
      this.iniciarMapaResumen(ref.nativeElement);
    } else {
      this.destruirMapaResumen();
    }
  }

  @ViewChild('mapaEl') set mapaEl(ref: ElementRef<HTMLElement> | undefined) {
    if (ref && ref.nativeElement) {
      this.iniciarMapa(ref.nativeElement);
    }
  }

  textoCoord = '';
  descripcion = '';
  coordElegida: Coordenada | null = null;
  /** Centro actual del mapa (es lo que marca el pin). */
  centro: Coordenada | null = null;
  errorMsg: string | null = null;
  estimacionValor: number | null = null;
  unidad: 'm' | 'km' = 'm';
  calculando = false;
  ampliado = false;
  ampliadoResumen = false;
  busqueda = '';
  buscando = false;
  resultados: { nombre: string; lat: number; lng: number }[] = [];
  /** Puntos ya elegidos, colocados sobre el mapa (posición en píxeles dentro del mapa). */
  puntosMapa: { jugador: string; descripcion: string; x: number; y: number; propio: boolean }[] = [];
  puntosResumen: { jugador: string; x: number; y: number; propio: boolean }[] = [];
  /** Mientras se mueve el mapa, los puntos se ocultan y reaparecen al soltar. */
  ocultarPuntos = false;
  ocultarPuntosResumen = false;
  /** Ventanas como en Precio Justo. */
  esperandoVisible = false;
  resultadosVisible = false;
  clasificacionVisible = false;
  /** Última ronda cuyos resultados ya se han mostrado (para abrir la ventana una sola vez). */
  private rondaMostrada: number | null = null;

  private elMapa: HTMLElement | null = null;
  private mapa: any = null;
  private L: any = null;
  private capa: any = null;
  private ro: any = null;
  private errores = 0;
  private mapaResumen: any = null;
  private elResumen: HTMLElement | null = null;
  private roResumen: any = null;
  private numResumen = 0;

  constructor(private salaService: SalaService, private zone: NgZone) {}

  get est(): any {
    if (this.modo === 'minijuego') {
      return this.turno?.ubicaciones ?? null;
    }
    return this.sala?.estadoUbicaciones ?? null;
  }

  get clave(): string {
    return this.currentName ? this.salaService.claveJugador(this.currentName) : '';
  }

  get yaAporto(): boolean {
    return !!this.est && !!this.clave && !!this.est.ubicaciones?.[this.clave];
  }

  /** Mi punto ya añadido (para mostrarlo en la tarjeta de "ya has añadido"). */
  get miPunto(): UbicacionAportada | null {
    return this.yaAporto ? this.est.ubicaciones[this.clave] : null;
  }

  get listaAportes(): UbicacionAportada[] {
    return Object.values(this.est?.ubicaciones || {}) as UbicacionAportada[];
  }

  get pareja(): { a: UbicacionAportada; b: UbicacionAportada } | null {
    const p = this.est?.parejaActual;
    if (!p || !this.est) return null;
    const a = this.est.ubicaciones?.[this.salaService.claveJugador(p.jugadorA)];
    const b = this.est.ubicaciones?.[this.salaService.claveJugador(p.jugadorB)];
    return a && b ? { a, b } : null;
  }

  get yaEstime(): boolean {
    return !!this.est && !!this.clave && this.est.estimaciones?.[this.clave] !== undefined;
  }

  /** Lugar y descripción válidos: se puede añadir el punto. */
  get descripcionValida(): boolean {
    return this.descripcion.trim().length >= 3;
  }

  get puntoListo(): boolean {
    return !!this.coordElegida && this.descripcionValida;
  }

  get textoCoordenadasElegidas(): string {
    return this.coordElegida ? `${this.coordElegida.lat.toFixed(5)}, ${this.coordElegida.lng.toFixed(5)}` : '';
  }

  /** Jugadores de la sala que todavía no han añadido su punto. */
  get pendientes(): string[] {
    if (!this.sala) return [];
    const ubicaciones = this.est?.ubicaciones || {};
    return this.sala.jugadores
      .filter(j => !ubicaciones[this.salaService.claveJugador(j.nombre)])
      .map(j => j.nombre);
  }

  /** Quién ya ha estimado y quién falta (lista de "Esperando estimaciones"). */
  get estadoEstimaciones(): { nombre: string; estimado: boolean }[] {
    if (!this.sala) return [];
    const estimaciones = this.est?.estimaciones || {};
    return this.sala.jugadores.map(j => ({
      nombre: j.nombre,
      estimado: estimaciones[this.salaService.claveJugador(j.nombre)] !== undefined
    }));
  }

  /** Resultados de la última ronda, del que más se acerca al que menos (como en Precio Justo). */
  get filasResultados(): { nombre: string; metros: number; delta: number; puntos: number }[] {
    const historial: any[] = this.est?.historial || [];
    const ultima = historial[historial.length - 1];
    if (!ultima) return [];
    return (ultima.estimaciones || [])
      .map((e: any) => ({
        nombre: e.nombre,
        metros: e.metros,
        delta: Math.abs(e.metros - ultima.metrosReales),
        puntos: Number(e.puntos || 0)
      }))
      .sort((a: any, b: any) => a.delta - b.delta);
  }

  /** Clasificación acumulada de la partida (como en Precio Justo). */
  get rankingPuntos(): { nombre: string; puntos: number }[] {
    const puntos = this.est?.puntos || {};
    return Object.entries(puntos)
      .map(([clave, p]) => ({
        nombre: this.sala?.jugadores.find(j => this.salaService.claveJugador(j.nombre) === clave)?.nombre ?? clave,
        puntos: Number(p)
      }))
      .sort((a, b) => b.puntos - a.puntos);
  }

  get centroTexto(): string {
    return this.centro ? `${this.centro.lat.toFixed(5)}, ${this.centro.lng.toFixed(5)}` : '—';
  }

  formatearMetros(metros: number): string {
    return metros >= 1000 ? `${(metros / 1000).toFixed(2)} km` : `${Math.round(metros)} m`;
  }

  abrirClasificacion(): void {
    this.clasificacionVisible = true;
  }

  /** Cuando cambian los puntos o las estimaciones, se recolocan sobre los mapas y se abren las ventanas que toquen. */
  ngOnChanges(): void {
    this.refrescarPuntos();
    if (this.listaAportes.length !== this.numResumen) {
      this.numResumen = this.listaAportes.length;
      this.ajustarResumen();
    }
    this.refrescarPuntosResumen();
    // Al revelar una ronda nueva, se muestran sus resultados una vez
    if (this.est?.fase === 'revelacion' && this.est?.ronda !== this.rondaMostrada) {
      this.rondaMostrada = this.est.ronda;
      this.resultadosVisible = true;
    }
  }

  /** Coloca cada punto elegido en su posición del mapa de elección. */
  private refrescarPuntos(): void {
    if (!this.mapa) {
      this.puntosMapa = [];
      return;
    }
    this.puntosMapa = this.listaAportes.map(a => {
      const pt = this.mapa.latLngToContainerPoint([a.lat, a.lng]);
      return { jugador: a.jugador, descripcion: a.descripcion, x: pt.x, y: pt.y, propio: a.jugador === this.currentName };
    });
  }

  /** Crea el mapa de elección (solo en el navegador). Fuera de la zona de Angular para no frenar la app. */
  private async iniciarMapa(el: HTMLElement): Promise<void> {
    if (el === this.elMapa) return;
    this.destruirMapa();
    this.elMapa = el;
    if (typeof window === 'undefined') return;
    // Leaflet se carga aquí (solo en el navegador) y sin tipos propios: se trata como any.
    // @ts-ignore
    const modulo: any = await import('leaflet');
    const L: any = modulo.default ?? modulo;
    if (this.elMapa !== el) return;
    this.L = L;
    this.cargarBorrador();

    this.zone.runOutsideAngular(() => {
      const inicio: [number, number] = this.coordElegida
        ? [this.coordElegida.lat, this.coordElegida.lng]
        : [40.4168, -3.7038];
      const zoom = this.coordElegida ? 15 : 6;
      this.mapa = L.map(el, { zoomControl: false, zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false })
        .setView(inicio, zoom);
      this.capa = this.crearCapa(L, 'satelite');
      this.capa.addTo(this.mapa);
      // El mapa se redibuja cada vez que cambia su tamaño; si no, solo se pinta la parte del tamaño inicial
      this.ro = new ResizeObserver(() => this.redibujarMapa());
      this.ro.observe(el);
      [0, 150, 600, 1500].forEach(ms => setTimeout(() => this.redibujarMapa(), ms));
      this.mapa.on('movestart', () => this.zone.run(() => { this.ocultarPuntos = true; }));
      // Al mover o hacer zoom, se actualiza el centro (el pin está fijo en el centro)
      this.mapa.on('moveend', () => {
        const c = this.mapa.getCenter();
        this.zone.run(() => { this.centro = { lat: c.lat, lng: c.lng }; this.ocultarPuntos = false; this.refrescarPuntos(); });
      });
      // Un clic en el mapa centra el mapa en ese lugar
      this.mapa.on('click', (e: any) => this.mapa.setView(e.latlng, this.mapa.getZoom(), { animate: false }));
      // Se ven todos los puntos ya elegidos, no solo el centro de España
      this.ajustarVistaPuntos(this.listaAportes);
    });
    const c = this.mapa.getCenter();
    this.centro = { lat: c.lat, lng: c.lng };
    this.refrescarPuntos();
  }

  private destruirMapa(): void {
    if (this.ro) {
      this.ro.disconnect();
      this.ro = null;
    }
    if (this.mapa) {
      this.mapa.remove();
    }
    this.mapa = null;
    this.capa = null;
    this.elMapa = null;
    this.errores = 0;
  }

  /** Ajusta la vista para que se vean todos los puntos (si están en la misma ciudad, se ve la ciudad). */
  private ajustarVistaPuntos(aportes: UbicacionAportada[]): void {
    if (!this.mapa || !this.L || aportes.length === 0) return;
    const latlngs = aportes.map(a => [a.lat, a.lng]);
    this.mapa.fitBounds(this.L.latLngBounds(latlngs), { padding: [40, 40], maxZoom: 15, animate: false });
  }

  /** Crea el mapa de resumen con todos los puntos. Solo en el navegador. */
  private async iniciarMapaResumen(el: HTMLElement): Promise<void> {
    if (el === this.elResumen) return;
    this.destruirMapaResumen();
    this.elResumen = el;
    if (typeof window === 'undefined') return;
    // @ts-ignore
    const modulo: any = await import('leaflet');
    const L: any = modulo.default ?? modulo;
    if (this.elResumen !== el) return;
    this.L = L;
    this.zone.runOutsideAngular(() => {
      this.mapaResumen = L.map(el, { zoomControl: false, zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false })
        .setView([40.4168, -3.7038], 6);
      L.tileLayer('https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 18,
        attribution: 'Sources: Esri, Maxar, Earthstar Geographics, and the GIS User Community'
      }).addTo(this.mapaResumen);
      this.roResumen = new ResizeObserver(() => this.redibujarResumen());
      this.roResumen.observe(el);
      [0, 150, 600].forEach(ms => setTimeout(() => this.redibujarResumen(), ms));
      this.mapaResumen.on('movestart', () => this.zone.run(() => { this.ocultarPuntosResumen = true; }));
      this.mapaResumen.on('moveend', () => this.zone.run(() => { this.ocultarPuntosResumen = false; this.refrescarPuntosResumen(); }));
      this.ajustarResumen();
      this.numResumen = this.listaAportes.length;
    });
    this.zone.run(() => this.refrescarPuntosResumen());
  }

  private destruirMapaResumen(): void {
    if (this.roResumen) {
      this.roResumen.disconnect();
      this.roResumen = null;
    }
    if (this.mapaResumen) {
      this.mapaResumen.remove();
    }
    this.mapaResumen = null;
    this.elResumen = null;
    this.puntosResumen = [];
  }

  /** Ajusta la vista del resumen para que se vean todos los puntos. */
  private ajustarResumen(): void {
    if (!this.mapaResumen || !this.L || this.listaAportes.length === 0) return;
    const latlngs = this.listaAportes.map(a => [a.lat, a.lng]);
    this.mapaResumen.fitBounds(this.L.latLngBounds(latlngs), { padding: [30, 30], maxZoom: 15, animate: false });
  }

  private refrescarPuntosResumen(): void {
    if (!this.mapaResumen) {
      this.puntosResumen = [];
      return;
    }
    this.puntosResumen = this.listaAportes.map(a => {
      const pt = this.mapaResumen.latLngToContainerPoint([a.lat, a.lng]);
      return { jugador: a.jugador, x: pt.x, y: pt.y, propio: a.jugador === this.currentName };
    });
  }

  /** Amplía o reduce el mapa de elección y lo redibuja al nuevo tamaño. */
  alternarAmpliado(): void {
    this.ampliado = !this.ampliado;
    [0, 120, 400].forEach(ms => setTimeout(() => this.redibujarMapa(), ms));
  }

  /** Amplía o reduce el mapa de resumen y lo redibuja al nuevo tamaño. */
  alternarAmpliadoResumen(): void {
    this.ampliadoResumen = !this.ampliadoResumen;
    [0, 120, 400].forEach(ms => setTimeout(() => this.redibujarResumen(), ms));
  }

  zoomMasResumen(): void {
    if (this.mapaResumen) this.mapaResumen.zoomIn();
  }

  zoomMenosResumen(): void {
    if (this.mapaResumen) this.mapaResumen.zoomOut();
  }

  private redibujarResumen(): void {
    if (!this.mapaResumen) return;
    this.mapaResumen.invalidateSize({ animate: false });
    this.mapaResumen.setView(this.mapaResumen.getCenter(), this.mapaResumen.getZoom(), { animate: false });
    this.zone.run(() => this.refrescarPuntosResumen());
  }

  /** Recalcula el tamaño y vuelve a pedir las teselas de toda la vista. */
  private redibujarMapa(): void {
    if (!this.mapa) return;
    this.mapa.invalidateSize({ animate: false });
    this.mapa.setView(this.mapa.getCenter(), this.mapa.getZoom(), { animate: false });
    this.zone.run(() => this.refrescarPuntos());
  }

  zoomMas(): void {
    if (this.mapa) this.mapa.zoomIn();
  }

  zoomMenos(): void {
    if (this.mapa) this.mapa.zoomOut();
  }

  /** Capa de teselas: satélite (Esri, sin clave) o mapa de calles (OpenStreetMap). Si falla mucho la satélite, cambia a OpenStreetMap. */
  private crearCapa(L: any, proveedor: 'satelite' | 'osm'): any {
    const urls = {
      satelite: 'https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      osm: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
    };
    const capa = L.tileLayer(urls[proveedor], {
      maxZoom: 18,
      keepBuffer: 1,
      attribution: proveedor === 'satelite'
        ? 'Sources: Esri, Maxar, Earthstar Geographics, and the GIS User Community'
        : '&copy; OpenStreetMap contributors'
    });
    capa.on('tileerror', () => {
      this.errores += 1;
      if (proveedor === 'satelite' && this.errores > 8 && this.mapa) {
        this.mapa.removeLayer(capa);
        this.errores = 0;
        this.capa = this.crearCapa(this.L, 'osm');
        this.capa.addTo(this.mapa);
      }
    });
    return capa;
  }

  /** Mueve el mapa a un punto (el pin queda en el centro) y lo guarda como elegido. */
  private irAPunto(lat: number, lng: number, zoom?: number): void {
    this.coordElegida = { lat, lng };
    this.textoCoord = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
    this.errorMsg = null;
    this.guardarBorrador();
    if (this.mapa) {
      this.mapa.setView([lat, lng], zoom ?? Math.max(this.mapa.getZoom(), 15), { animate: false });
    }
  }

  /** Pulsa "Usar este lugar": el punto elegido es el centro del mapa (donde está el pin). */
  usarCentro(): void {
    if (!this.centro) return;
    this.coordElegida = { lat: this.centro.lat, lng: this.centro.lng };
    this.textoCoord = `${this.centro.lat.toFixed(6)}, ${this.centro.lng.toFixed(6)}`;
    this.errorMsg = null;
    this.guardarBorrador();
  }

  /** Coordenadas pegadas a mano (por ejemplo, copiadas de Google Maps). */
  aplicarTexto(): void {
    const c = parsearCoordenada(this.textoCoord);
    if (!c) {
      this.errorMsg = 'No reconozco esas coordenadas. Usa el formato 40.4168, -3.7038';
      return;
    }
    this.irAPunto(c.lat, c.lng);
  }

  async aportar(): Promise<void> {
    this.errorMsg = null;
    if (!this.currentName || !this.coordElegida) {
      this.errorMsg = 'Primero elige el lugar: mueve el mapa y pulsa "Usar este lugar".';
      return;
    }
    if (!this.descripcionValida) {
      this.errorMsg = 'Escribe qué es el lugar (mínimo 3 letras).';
      return;
    }
    const { lat, lng } = this.coordElegida;
    const ok = this.modo === 'minijuego'
      ? await this.salaService.aportarUbicacionMinijuego(this.sala.codigo, this.currentName, lat, lng, this.descripcion)
      : await this.salaService.aportarUbicacion(this.sala.codigo, this.currentName, lat, lng, this.descripcion);
    if (!ok) {
      this.errorMsg = 'No se pudo añadir el punto. Revisa la conexión e inténtalo de nuevo.';
      return;
    }
    try { sessionStorage.removeItem(this.claveBorrador()); } catch (e) { /* sin almacenamiento */ }
  }

  /** Clave del borrador (punto y descripción) de esta persona en esta sala. */
  private claveBorrador(): string {
    return `ubicacion_borrador_${this.sala?.codigo}_${this.currentName}`;
  }

  /** Guarda el punto y la descripción mientras se escribe, por si el componente se vuelve a crear. */
  guardarBorrador(): void {
    try {
      if (typeof window === 'undefined') return;
      sessionStorage.setItem(this.claveBorrador(), JSON.stringify({ coord: this.coordElegida, descripcion: this.descripcion }));
    } catch (e) { /* sin almacenamiento */ }
  }

  /** Recupera el borrador guardado, si lo hay. */
  private cargarBorrador(): void {
    try {
      if (typeof window === 'undefined') return;
      const raw = sessionStorage.getItem(this.claveBorrador());
      if (!raw) return;
      const b = JSON.parse(raw);
      if (!this.coordElegida && b.coord) {
        this.coordElegida = b.coord;
        this.textoCoord = `${b.coord.lat.toFixed(6)}, ${b.coord.lng.toFixed(6)}`;
      }
      if (!this.descripcion && b.descripcion) this.descripcion = b.descripcion;
    } catch (e) { /* borrador no válido */ }
  }

  /** Busca un lugar con OpenStreetMap (Nominatim). Solo al pulsar Buscar, para no hacer peticiones continuas. */
  async buscarLugar(): Promise<void> {
    const q = this.busqueda.trim();
    if (q.length < 3) {
      this.errorMsg = 'Escribe al menos 3 letras para buscar.';
      return;
    }
    this.buscando = true;
    this.errorMsg = null;
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&accept-language=es&q=${encodeURIComponent(q)}`;
      const res = await fetch(url);
      const datos: any[] = res.ok ? await res.json() : [];
      this.resultados = datos.map(d => ({ nombre: d.display_name, lat: Number(d.lat), lng: Number(d.lon) }));
      if (this.resultados.length === 0) this.errorMsg = 'No he encontrado ese lugar. Prueba con más detalle o mueve el mapa a mano.';
    } catch (e) {
      this.errorMsg = 'No se pudo buscar ahora. Puedes mover el mapa a mano.';
    } finally {
      this.buscando = false;
    }
  }

  /** Al elegir un resultado, el mapa se centra allí (el pin queda sobre el lugar). */
  elegirResultado(r: { nombre: string; lat: number; lng: number }): void {
    this.resultados = [];
    this.irAPunto(r.lat, r.lng, 16);
  }

  async empezarRondas(): Promise<void> {
    if (!this.currentName) return;
    if (this.modo === 'minijuego') {
      await this.salaService.abrirRondaUbicacionesMinijuego(this.sala.codigo, this.currentName);
    } else {
      await this.salaService.abrirRondaUbicaciones(this.sala.codigo, this.currentName);
    }
  }

  async enviarEstimacion(): Promise<void> {
    this.errorMsg = null;
    if (!this.currentName || this.estimacionValor === null || this.estimacionValor < 0) {
      this.errorMsg = 'Escribe una distancia válida.';
      return;
    }
    const metros = this.unidad === 'km' ? this.estimacionValor * 1000 : this.estimacionValor;
    const ok = this.modo === 'minijuego'
      ? await this.salaService.enviarEstimacionUbicacionesMinijuego(this.sala.codigo, this.currentName, metros)
      : await this.salaService.enviarEstimacionUbicaciones(this.sala.codigo, this.currentName, metros);
    if (!ok) {
      this.errorMsg = 'No se pudo enviar la estimación.';
      return;
    }
    this.esperandoVisible = true;
  }

  /** Calcula la distancia a pie entre los dos puntos y la revela. */
  async revelar(): Promise<void> {
    const p = this.pareja;
    if (!p || !this.currentName) return;
    this.calculando = true;
    const ruta = await distanciaAPieM(
      { lat: p.a.lat, lng: p.a.lng },
      { lat: p.b.lat, lng: p.b.lng }
    );
    if (this.modo === 'minijuego') {
      await this.salaService.revelarUbicacionesMinijuego(this.sala.codigo, this.currentName, ruta.metros, ruta.fuente);
    } else {
      await this.salaService.revelarUbicaciones(this.sala.codigo, this.currentName, ruta.metros, ruta.fuente);
    }
    this.calculando = false;
  }

  async siguienteRonda(): Promise<void> {
    if (!this.currentName) return;
    if (this.modo === 'minijuego') {
      await this.salaService.avanzarUbicacionesMinijuego(this.sala.codigo, this.currentName);
    } else {
      await this.salaService.abrirRondaUbicaciones(this.sala.codigo, this.currentName);
    }
  }

  async reiniciar(): Promise<void> {
    if (!this.currentName) return;
    await this.salaService.reiniciarUbicaciones(this.sala.codigo, this.currentName);
  }

  ngOnDestroy(): void {
    this.destruirMapa();
    this.destruirMapaResumen();
  }
}
