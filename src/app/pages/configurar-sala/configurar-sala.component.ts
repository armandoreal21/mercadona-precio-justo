import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { SalaService } from '../../sala.service';
import { getJuegoById } from '../../games/games.registry';
import { GameDefinition, ModoJuego } from '../../core/models/game.model';
import { Equipo, DificultadPalabras } from '../../core/models/sala.model';

@Component({
  selector: 'app-configurar-sala',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  template: `
    <div class="min-h-screen bg-radial-gradient from-purple-900 to-slate-900 p-4 flex flex-col items-center justify-center text-white">
      <div class="w-full max-w-lg bg-slate-800 rounded-3xl border-4 border-purple-500 shadow-2xl p-6 sm:p-8">

        <!-- Header -->
        <div class="text-center mb-6">
          <span class="text-4xl">{{ juego?.icono || '🏛️' }}</span>
          <h2 class="text-2xl font-black text-yellow-400 uppercase tracking-wide mt-2">
            Configurar Sala: {{ juego?.nombre || 'Juego' }}
          </h2>
          <p class="text-xs text-slate-400 mt-1">Define las reglas para esta partida</p>
        </div>

        <div class="space-y-4">
          <!-- Room name -->
          <div>
            <label class="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">Nombre de la Sala</label>
            <input [(ngModel)]="nombre" type="text" placeholder="Ej: Sala de los Cracks"
                   class="w-full bg-slate-700 border-2 border-slate-600 rounded-xl px-4 py-3 text-white font-semibold focus:outline-none focus:border-yellow-400 transition" />
          </div>

          <!-- Game mode selector (if multiple are supported) -->
          <div *ngIf="juego && juego.modosSoportados.length > 1">
            <label class="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">Modo de Juego</label>
            <select [(ngModel)]="modoSeleccionado"
                    class="w-full bg-slate-700 border-2 border-slate-600 rounded-xl px-4 py-3 text-white font-semibold focus:outline-none focus:border-yellow-400 transition">
              <option *ngFor="let modo of juego.modosSoportados" [value]="modo">
                {{ getEtiquetaModo(modo) }}
              </option>
            </select>
          </div>

          <!-- NOTA: Los ajustes de palabras (dificultad, nº de letras) se configurarán después de crear la sala en la pantalla de administración -->

          <!-- Total rounds (specific to precio-justo or round-based games) -->
          <div *ngIf="juegoId !== 'karaoke'">
            <label class="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">Rondas Totales</label>
            <input [(ngModel)]="rondas" type="number" min="1" max="50"
                   class="w-28 bg-slate-700 border-2 border-slate-600 rounded-xl px-3 py-2 text-white font-semibold focus:outline-none focus:border-yellow-400 transition" />
            <p class="text-xs text-slate-400 mt-1">Número de rondas de la partida (ej: 5)</p>
          </div>

          <!-- Team setup if mode requires teams -->
          <div *ngIf="requiereEquipos()" class="p-4 bg-slate-900 rounded-2xl border border-slate-700 space-y-3">
            <label class="block text-xs font-bold uppercase tracking-wider text-yellow-400">Configuración de Equipos</label>
            <div *ngFor="let eq of equipos; let idx = index" class="flex gap-2 items-center">
              <input type="text" [(ngModel)]="eq.nombre" placeholder="Nombre equipo"
                     class="flex-1 bg-slate-800 border border-slate-600 rounded-lg px-3 py-1.5 text-sm" />
              <button *ngIf="equipos.length > 2" (click)="quitarEquipo(idx)" class="text-rose-400 hover:text-rose-300 text-xs px-2">✕</button>
            </div>
            <button *ngIf="juegoId !== 'codigo-secreto'" (click)="agregarEquipo()" class="text-xs text-cyan-400 hover:text-cyan-300 font-bold">+ Añadir equipo</button>
          </div>

          <!-- Submit -->
          <button (click)="generar()" [disabled]="creando"
                  class="w-full bg-gradient-to-r from-yellow-400 to-amber-500 text-purple-950 font-black text-lg py-3 rounded-xl shadow-lg hover:from-yellow-300 hover:to-amber-400 active:translate-y-0.5 transition uppercase tracking-wider mt-4 disabled:opacity-60">
            {{ creando ? '⏳ Creando Sala...' : '🚀 Generar Sala' }}
          </button>

          <!-- feedback area -->
          <div *ngIf="resultado" class="mt-4 p-4 rounded-xl bg-slate-900 text-sm border border-slate-700">
            <div *ngIf="resultado.creado" class="text-green-400 font-bold flex flex-col gap-2">
              <span>✅ Sala creada con éxito: código <strong class="text-white text-base font-mono tracking-widest bg-slate-800 px-2 py-0.5 rounded">{{ resultado.sala?.codigo }}</strong></span>
              <button (click)="mostrarDialogoAdmin()"
                      class="mt-2 w-full bg-cyan-400 text-slate-900 font-black py-2.5 rounded-lg hover:bg-cyan-300 transition uppercase tracking-wide">
                Entrar a la Sala como Admin 👉
              </button>
            </div>
            <div *ngIf="resultado.error" class="text-rose-400">Error: {{ resultado.error }}</div>
          </div>

          <!-- Modal para pedir nombre del admin y equipo si es necesario -->
          <div *ngIf="showNombreAdminModal" class="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div class="absolute inset-0 bg-black/70" (click)="cerrarDialogoAdmin()"></div>
            <div class="relative max-w-sm w-full bg-slate-800 rounded-2xl p-6 border border-slate-700 text-white shadow-2xl">
              <h3 class="text-xl font-bold mb-3 text-yellow-400">¿Cuál es tu nombre?</h3>
              <p class="text-sm text-slate-300 mb-4">Ingresa tu nombre para entrar como administrador de la sala</p>
              
              <input [(ngModel)]="nombreAdmin" type="text" placeholder="Tu nombre / nickname"
                     (keyup.enter)="entrarComoAdmin()"
                     [disabled]="procesandoAdmin"
                     class="w-full bg-slate-700 border-2 border-slate-600 rounded-xl px-4 py-3 text-white font-semibold focus:outline-none focus:border-yellow-400 transition mb-4 disabled:opacity-60" 
                     autofocus />
              
              <!-- Selector de equipo si es modo equipos -->
              <div *ngIf="requiereEquipos() && equipos.length > 0" class="mb-4">
                <label class="block text-sm font-bold text-slate-300 mb-2">Selecciona tu equipo:</label>
                <select [(ngModel)]="equipoAdminSeleccionado"
                        [disabled]="procesandoAdmin"
                        class="w-full bg-slate-700 border-2 border-slate-600 rounded-xl px-4 py-3 text-white font-semibold focus:outline-none focus:border-yellow-400 transition disabled:opacity-60">
                  <option value="" disabled selected>-- Elige un equipo --</option>
                  <option *ngFor="let eq of equipos" [value]="eq.id">{{ eq.nombre }}</option>
                </select>
              </div>
              
              <div *ngIf="errorAdmin" class="mb-3 p-2 bg-rose-900/30 border border-rose-600 rounded-lg text-rose-300 text-sm">
                {{ errorAdmin }}
              </div>
              
              <div class="flex gap-2">
                <button (click)="entrarComoAdmin()" 
                        [disabled]="!nombreAdmin.trim() || (requiereEquipos() && !equipoAdminSeleccionado) || procesandoAdmin"
                        class="flex-1 bg-cyan-400 hover:bg-cyan-300 disabled:opacity-50 text-slate-900 font-black py-2.5 rounded-lg transition uppercase tracking-wide">
                  {{ procesandoAdmin ? '⏳ Entrando...' : 'Entrar 👉' }}
                </button>
                <button (click)="cerrarDialogoAdmin()" [disabled]="procesandoAdmin"
                        class="flex-1 bg-slate-700 hover:bg-slate-600 disabled:opacity-60 text-white font-semibold py-2.5 rounded-lg transition">
                  Cancelar
                </button>
              </div>
            </div>
          </div>

          <!-- Mantenimiento / Limpieza de salas inactivas (como estaba antes en admin) -->
          <div class="mt-6 pt-4 border-t border-slate-700">
            <div *ngIf="!cleanupPreview">
              <button (click)="checkCleanup()"
                      class="w-full bg-slate-700 hover:bg-slate-600 text-slate-300 font-bold py-2 px-3 rounded-xl transition text-xs flex items-center justify-center gap-1">
                🧹 Comprobar y limpiar salas inactivas (>1 día)
              </button>
              <div *ngIf="cleanupResult" class="mt-2 text-xs text-slate-300 text-center">{{ cleanupResult }}</div>
            </div>

            <div *ngIf="cleanupPreview" class="p-3 bg-slate-900 rounded-xl border border-slate-700">
              <div class="text-xs text-slate-200 mb-2 font-semibold">Se eliminarían {{ cleanupPreview.eliminadas }} sala(s) inactivas:</div>
              <ul class="text-xs text-slate-400 space-y-1 max-h-28 overflow-auto mb-3">
                <li *ngFor="let c of cleanupPreview.removedCodes">• Sala código: <span class="font-mono text-yellow-300">{{ c }}</span></li>
              </ul>
              <div class="flex gap-2">
                <button (click)="executeCleanup()" [disabled]="cleaning"
                        class="flex-1 bg-rose-600 hover:bg-rose-500 text-white font-bold py-1.5 rounded-lg text-xs transition">
                  Confirmar eliminación
                </button>
                <button (click)="cancelCleanup()" [disabled]="cleaning"
                        class="flex-1 bg-slate-700 hover:bg-slate-600 text-white font-bold py-1.5 rounded-lg text-xs">
                  Cancelar
                </button>
              </div>
            </div>
          </div>

          <div class="mt-4 text-center">
            <a routerLink="/juegos" class="text-xs text-slate-400 hover:text-slate-300 underline">
              ← Cambiar de juego
            </a>
          </div>
        </div>

      </div>
    </div>
  `
})
export class ConfigurarSalaComponent implements OnInit {
  juegoId = 'precio-justo';
  juego: GameDefinition | null = null;

  nombre = '';
  rondas = 5;
  modoSeleccionado: ModoJuego = 'individual';
  equipos: Equipo[] = [
    { id: 'eq1', nombre: 'Equipo Alfa', color: '#38bdf8' },
    { id: 'eq2', nombre: 'Equipo Beta', color: '#f43f5e' }
  ];

  // Configuración específica de La Palabra Más Larga
  dificultadPalabras: DificultadPalabras = 'facil';
  numLetrasFijo = 10;

  resultado: any = null;
  creando = false;

  // Modal para pedir nombre del admin
  showNombreAdminModal = false;
  nombreAdmin = '';
  equipoAdminSeleccionado = '';  // Nuevo: para seleccionar equipo si es modo equipos
  procesandoAdmin = false;
  errorAdmin: string | null = null;

  // Cleanup section
  cleanupResult: string | null = null;
  cleanupPreview: { eliminadas: number; removedCodes: string[] } | null = null;
  cleaning = false;

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private salaService: SalaService
  ) {}

  ngOnInit(): void {
    this.route.paramMap.subscribe(params => {
      this.juegoId = params.get('juegoId') || 'precio-justo';
      const j = getJuegoById(this.juegoId);
      if (!j) {
        this.router.navigate(['/juegos']);
        return;
      }
      this.juego = j;
      this.modoSeleccionado = j.modosSoportados[0] || 'individual';
      if (j.configDefecto?.['rondasTotales']) {
        this.rondas = j.configDefecto['rondasTotales'];
      }
    });
  }

  requiereEquipos(): boolean {
    return this.modoSeleccionado === 'equipos_sesion_unica' || this.modoSeleccionado === 'equipos_multiusuario';
  }

  agregarEquipo() {
    const num = this.equipos.length + 1;
    this.equipos.push({ id: `eq${num}`, nombre: `Equipo ${num}` });
  }

  quitarEquipo(idx: number) {
    if (this.equipos.length > 2) {
      this.equipos.splice(idx, 1);
    }
  }

  getEtiquetaModo(modo: ModoJuego): string {
    switch (modo) {
      case 'individual':
        return '👤 Individual (Todos contra todos)';
      case 'equipos_sesion_unica':
        return '👥 Equipos (1 sesión por equipo)';
      case 'equipos_multiusuario':
        return '👥 Equipos (Múltiples participantes por equipo)';
      default:
        return modo;
    }
  }

  getDescripcionDificultad(): string {
    switch (this.dificultadPalabras) {
      case 'facil':
        return 'Aproximadamente 50% vocales y letras más amigables (A, E, O, R, S, L, T). Ideal para encontrar palabras largas fácilmente.';
      case 'media':
        return 'Aproximadamente 40% vocales con distribución clásica y equilibrada.';
      case 'dificil':
        return 'Aproximadamente 30-35% vocales e inclusión de consonantes más complejas (Z, X, J, K, etc.).';
      default:
        return '';
    }
  }

  async generar() {
    console.log('[ConfigurarSala] generar() iniciado');
    console.log('[ConfigurarSala] this.nombre=', this.nombre);
    console.log('[ConfigurarSala] this.rondas=', this.rondas);
    console.log('[ConfigurarSala] this.modoSeleccionado=', this.modoSeleccionado);
    console.log('[ConfigurarSala] this.juegoId=', this.juegoId);
    console.log('[ConfigurarSala] this.dificultadPalabras=', this.dificultadPalabras);
    console.log('[ConfigurarSala] this.numLetrasFijo=', this.numLetrasFijo);
    
    if (!this.nombre || !this.nombre.trim()) {
      console.error('[ConfigurarSala] ERROR: nombre vacío');
      this.resultado = { error: 'Introduce un nombre válido para la sala' };
      return;
    }
    
    const rounds = Number(this.rondas) || 5;
    console.log('[ConfigurarSala] rounds calculadas=', rounds);
    
    const equiposConfig = this.requiereEquipos()
      ? (this.juegoId === 'codigo-secreto' ? this.equipos.slice(0, 2) : this.equipos)
      : undefined;
    console.log('[ConfigurarSala] equiposConfig=', equiposConfig);

    // Configuración de palabras: SIEMPRE usar defaults (nunca undefined)
    const configPalabras = (this.juegoId === 'palabra-mas-larga' || this.juegoId === 'subasta-respuestas') ? {
      numLetras: Number(this.numLetrasFijo) || 10,
      dificultad: this.dificultadPalabras || 'facil'
    } : undefined;
    console.log('[ConfigurarSala] configPalabras=', configPalabras);

    this.creando = true;
    this.resultado = null;
    try {
      console.log('[ConfigurarSala] Llamando a salaService.crearSala()...');
      this.resultado = await this.salaService.crearSala(
        this.nombre,
        rounds,
        this.juegoId,
        this.modoSeleccionado,
        equiposConfig,
        configPalabras
      );
      console.log('[ConfigurarSala] crearSala retornó=', this.resultado);
    } catch (e: any) {
      console.error('[ConfigurarSala] ERROR en crearSala:', e);
      this.resultado = { error: e?.message || 'Error al crear la sala' };
    } finally {
      this.creando = false;
    }
  }

  async checkCleanup() {
    this.cleanupResult = null;
    this.cleanupPreview = null;
    try {
      const preview = (this.salaService as any).previewEliminarSalasInactivas(1);
      this.cleanupPreview = { eliminadas: preview.eliminadas || 0, removedCodes: preview.removedCodes || [] };
      if (!this.cleanupPreview.eliminadas) {
        this.cleanupResult = 'No hay salas inactivas de más de 1 día.';
        this.cleanupPreview = null;
      }
    } catch (e) {
      this.cleanupResult = 'Error comprobando salas inactivas';
    }
  }

  async executeCleanup() {
    if (!confirm('¿Confirmar eliminación de las salas inactivas mostradas?')) return;
    this.cleaning = true;
    this.cleanupResult = null;
    try {
      const eliminadas = (this.salaService as any).eliminarSalasInactivas(1);
      this.cleanupResult = `Se eliminaron ${eliminadas} sala(s) inactiva(s).`;
      this.cleanupPreview = null;
    } catch (e) {
      this.cleanupResult = 'Error al ejecutar limpieza';
    } finally {
      this.cleaning = false;
      setTimeout(() => (this.cleanupResult = null), 6000);
    }
  }

  cancelCleanup() {
    this.cleanupPreview = null;
  }

  mostrarDialogoAdmin(): void {
    this.nombreAdmin = '';
    this.equipoAdminSeleccionado = '';  // Limpiar selección de equipo
    this.showNombreAdminModal = true;
  }

  cerrarDialogoAdmin(): void {
    this.showNombreAdminModal = false;
    this.nombreAdmin = '';
    this.equipoAdminSeleccionado = '';  // Limpiar selección de equipo
    this.errorAdmin = null;
  }

  async entrarComoAdmin(): Promise<void> {
    const cleanNombre = (this.nombreAdmin || '').trim();
    if (!cleanNombre) {
      return;
    }
    if (!this.resultado?.sala?.codigo) return;
    const codigo = this.resultado.sala.codigo;
    
    this.procesandoAdmin = true;
    this.errorAdmin = null;
    
    try {
      // Pasar equipoId solo si el modo requiere equipos
      const equipoId = this.requiereEquipos() ? this.equipoAdminSeleccionado : undefined;
      const res = await this.salaService.unirComoAdmin(codigo, cleanNombre, equipoId);
      
      if (!res.success) {
        this.errorAdmin = res.error || 'No se pudo entrar a la sala';
        this.procesandoAdmin = false;
        return;
      }
      
      try {
        // Karaoke: el dispositivo que crea la sala es la pantalla (reproduce); los demás entran como mando
        const vista = this.juegoId === 'karaoke' ? 'pantalla' : undefined;
        localStorage.setItem('mpj_current', JSON.stringify({ codigo, nombre: cleanNombre, esAdmin: true, equipoId, vista }));
      } catch (e) {}
      
      this.procesandoAdmin = false;
      this.router.navigate(['/sala', codigo]);
    } catch (e: any) {
      this.errorAdmin = 'Error al entrar: ' + (e?.message || 'intenta de nuevo');
      this.procesandoAdmin = false;
    }
  }
}
