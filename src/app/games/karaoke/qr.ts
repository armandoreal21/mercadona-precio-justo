/**
 * Generador de códigos QR (modo byte, versiones 1-10, corrección L/M/Q/H).
 * Sin dependencias: se usa para el QR de acceso a la sala de karaoke.
 * Cubre hasta unos 210 caracteres con corrección M, de sobra para una URL de sala.
 */

export type NivelCorreccionQr = 'L' | 'M' | 'Q' | 'H';

const VERSION_MAX = 10;
const NIVELES: Record<NivelCorreccionQr, { indice: number }> = {
  L: { indice: 0 },
  M: { indice: 1 },
  Q: { indice: 2 },
  H: { indice: 3 }
};

// Indexadas por [nivel][versión - 1]
const CODIGOS_ECC_POR_BLOQUE: number[][] = [
  [7, 10, 15, 20, 26, 18, 20, 24, 30, 18],
  [10, 16, 26, 18, 24, 16, 18, 22, 22, 26],
  [13, 22, 18, 26, 18, 24, 18, 22, 20, 24],
  [17, 28, 22, 16, 22, 28, 26, 26, 24, 28]
];
const NUM_BLOQUES: number[][] = [
  [1, 1, 1, 1, 1, 2, 2, 2, 2, 4],
  [1, 1, 1, 2, 2, 4, 4, 4, 5, 5],
  [1, 1, 2, 2, 4, 4, 6, 6, 8, 8],
  [1, 1, 2, 4, 4, 4, 5, 6, 8, 8]
];

function bit(valor: number, i: number): boolean {
  return ((valor >>> i) & 1) !== 0;
}

function modulosDeDatosBrutos(ver: number): number {
  let r = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const n = Math.floor(ver / 7) + 2;
    r -= (25 * n - 10) * n - 55;
    if (ver >= 7) r -= 36;
  }
  return r;
}

function codigosDeDatos(ver: number, nivel: number): number {
  return Math.floor(modulosDeDatosBrutos(ver) / 8) - CODIGOS_ECC_POR_BLOQUE[nivel][ver - 1] * NUM_BLOQUES[nivel][ver - 1];
}

function posicionesAlineacion(ver: number): number[] {
  if (ver === 1) return [];
  const n = Math.floor(ver / 7) + 2;
  const paso = Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
  const pos = [6];
  for (let p = ver * 4 + 10; pos.length < n; p -= paso) pos.splice(1, 0, p);
  return pos;
}

// --- Reed-Solomon sobre GF(256), polinomio 0x11D ---

function multiplicarGf(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function divisorRs(grado: number): number[] {
  const r: number[] = new Array(grado).fill(0);
  r[grado - 1] = 1;
  let raiz = 1;
  for (let i = 0; i < grado; i++) {
    for (let j = 0; j < r.length; j++) {
      r[j] = multiplicarGf(r[j], raiz);
      if (j + 1 < r.length) r[j] ^= r[j + 1];
    }
    raiz = multiplicarGf(raiz, 2);
  }
  return r;
}

function restoRs(datos: number[], divisor: number[]): number[] {
  const r: number[] = divisor.map(() => 0);
  for (const b of datos) {
    const factor = b ^ (r.shift() as number);
    r.push(0);
    divisor.forEach((coef, i) => (r[i] ^= multiplicarGf(coef, factor)));
  }
  return r;
}

// --- Construcción de la matriz ---

class Matriz {
  readonly tam: number;
  readonly m: boolean[][];
  private readonly fija: boolean[][];

  constructor(private ver: number, private nivel: number) {
    this.tam = ver * 4 + 17;
    this.m = [];
    this.fija = [];
    for (let i = 0; i < this.tam; i++) {
      this.m.push(new Array(this.tam).fill(false));
      this.fija.push(new Array(this.tam).fill(false));
    }
  }

  private poner(x: number, y: number, oscuro: boolean): void {
    this.m[y][x] = oscuro;
    this.fija[y][x] = true;
  }

  dibujarPatronesFijos(): void {
    const t = this.tam;
    for (let i = 0; i < t; i++) {
      this.poner(6, i, i % 2 === 0);
      this.poner(i, 6, i % 2 === 0);
    }
    this.buscador(3, 3);
    this.buscador(t - 4, 3);
    this.buscador(3, t - 4);
    const pos = posicionesAlineacion(this.ver);
    const n = pos.length;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue;
        this.alineacion(pos[i], pos[j]);
      }
    }
    this.dibujarFormato(0);
    this.dibujarVersion();
  }

  private buscador(x: number, y: number): void {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        const xx = x + dx;
        const yy = y + dy;
        if (xx >= 0 && xx < this.tam && yy >= 0 && yy < this.tam) this.poner(xx, yy, d !== 2 && d !== 4);
      }
    }
  }

  private alineacion(x: number, y: number): void {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) this.poner(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }

  dibujarFormato(mascara: number): void {
    const datos = (NIVELES_FORMATO[this.nivel] << 3) | mascara;
    let rem = datos;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((datos << 10) | rem) ^ 0x5412;
    const t = this.tam;
    for (let i = 0; i <= 5; i++) this.poner(8, i, bit(bits, i));
    this.poner(8, 7, bit(bits, 6));
    this.poner(8, 8, bit(bits, 7));
    this.poner(7, 8, bit(bits, 8));
    for (let i = 9; i < 15; i++) this.poner(14 - i, 8, bit(bits, i));
    for (let i = 0; i < 8; i++) this.poner(t - 1 - i, 8, bit(bits, i));
    for (let i = 8; i < 15; i++) this.poner(8, t - 15 + i, bit(bits, i));
    this.poner(8, t - 8, true);
  }

  private dibujarVersion(): void {
    if (this.ver < 7) return;
    let rem = this.ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (this.ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const color = bit(bits, i);
      const a = this.tam - 11 + (i % 3);
      const b = Math.floor(i / 3);
      this.poner(a, b, color);
      this.poner(b, a, color);
    }
  }

  dibujarCodigos(datos: number[]): void {
    const t = this.tam;
    let i = 0;
    for (let derecha = t - 1; derecha >= 1; derecha -= 2) {
      if (derecha === 6) derecha = 5;
      for (let vert = 0; vert < t; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = derecha - j;
          const subiendo = ((derecha + 1) & 2) === 0;
          const y = subiendo ? t - 1 - vert : vert;
          if (!this.fija[y][x] && i < datos.length * 8) {
            this.m[y][x] = bit(datos[i >>> 3], 7 - (i & 7));
            i++;
          }
        }
      }
    }
  }

  aplicarMascara(mascara: number): void {
    for (let y = 0; y < this.tam; y++) {
      for (let x = 0; x < this.tam; x++) {
        let invertir: boolean;
        switch (mascara) {
          case 0: invertir = (x + y) % 2 === 0; break;
          case 1: invertir = y % 2 === 0; break;
          case 2: invertir = x % 3 === 0; break;
          case 3: invertir = (x + y) % 3 === 0; break;
          case 4: invertir = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
          case 5: invertir = ((x * y) % 2) + ((x * y) % 3) === 0; break;
          case 6: invertir = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0; break;
          default: invertir = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0; break;
        }
        if (!this.fija[y][x] && invertir) this.m[y][x] = !this.m[y][x];
      }
    }
  }

  penalizacion(): number {
    const t = this.tam;
    let r = 0;
    for (let y = 0; y < t; y++) {
      let color = false;
      let racha = 0;
      const hist = [0, 0, 0, 0, 0, 0, 0];
      for (let x = 0; x < t; x++) {
        if (this.m[y][x] === color) {
          racha++;
          if (racha === 5) r += 3;
          else if (racha > 5) r++;
        } else {
          this.historial(racha, hist);
          if (!color) r += this.patronesBuscador(hist) * 40;
          color = this.m[y][x];
          racha = 1;
        }
      }
      r += this.terminarYContar(color, racha, hist) * 40;
    }
    for (let x = 0; x < t; x++) {
      let color = false;
      let racha = 0;
      const hist = [0, 0, 0, 0, 0, 0, 0];
      for (let y = 0; y < t; y++) {
        if (this.m[y][x] === color) {
          racha++;
          if (racha === 5) r += 3;
          else if (racha > 5) r++;
        } else {
          this.historial(racha, hist);
          if (!color) r += this.patronesBuscador(hist) * 40;
          color = this.m[y][x];
          racha = 1;
        }
      }
      r += this.terminarYContar(color, racha, hist) * 40;
    }
    for (let y = 0; y < t - 1; y++) {
      for (let x = 0; x < t - 1; x++) {
        const c = this.m[y][x];
        if (c === this.m[y][x + 1] && c === this.m[y + 1][x] && c === this.m[y + 1][x + 1]) r += 3;
      }
    }
    let oscuros = 0;
    for (const fila of this.m) for (const c of fila) if (c) oscuros++;
    const total = t * t;
    r += (Math.ceil(Math.abs(oscuros * 20 - total * 10) / total) - 1) * 10;
    return r;
  }

  private patronesBuscador(h: number[]): number {
    const n = h[1];
    const nucleo = n > 0 && h[2] === n && h[3] === n * 3 && h[4] === n && h[5] === n;
    return (nucleo && h[0] >= n * 4 && h[6] >= n ? 1 : 0) + (nucleo && h[6] >= n * 4 && h[0] >= n ? 1 : 0);
  }

  private terminarYContar(colorActual: boolean, rachaActual: number, h: number[]): number {
    if (colorActual) {
      this.historial(rachaActual, h);
      rachaActual = 0;
    }
    rachaActual += this.tam;
    this.historial(rachaActual, h);
    return this.patronesBuscador(h);
  }

  private historial(racha: number, h: number[]): void {
    if (h[0] === 0) racha += this.tam;
    h.pop();
    h.unshift(racha);
  }
}

const NIVELES_FORMATO = [1, 0, 3, 2]; // por índice de nivel: L, M, Q, H

function codificarBytes(texto: string): number[] {
  const bytes: number[] = [];
  const utf8 = unescape(encodeURIComponent(texto));
  for (let i = 0; i < utf8.length; i++) bytes.push(utf8.charCodeAt(i));
  return bytes;
}

function anadirEccEIntercalar(datos: number[], ver: number, nivel: number): number[] {
  const numBloques = NUM_BLOQUES[nivel][ver - 1];
  const eccBloque = CODIGOS_ECC_POR_BLOQUE[nivel][ver - 1];
  const brutos = Math.floor(modulosDeDatosBrutos(ver) / 8);
  const numCortos = numBloques - (brutos % numBloques);
  const largoCorto = Math.floor(brutos / numBloques);
  const bloques: number[][] = [];
  const div = divisorRs(eccBloque);
  for (let i = 0, k = 0; i < numBloques; i++) {
    const dat = datos.slice(k, k + largoCorto - eccBloque + (i < numCortos ? 0 : 1));
    k += dat.length;
    const ecc = restoRs(dat, div);
    if (i < numCortos) dat.push(0);
    bloques.push(dat.concat(ecc));
  }
  const resultado: number[] = [];
  for (let i = 0; i < bloques[0].length; i++) {
    bloques.forEach((b, j) => {
      if (i !== largoCorto - eccBloque || j >= numCortos) resultado.push(b[i]);
    });
  }
  return resultado;
}

/**
 * Genera la matriz del QR (true = módulo oscuro).
 * Lanza un error si el texto no cabe en la versión 10.
 */
export function generarMatrizQr(texto: string, correccion: NivelCorreccionQr = 'M'): boolean[][] {
  const nivel = NIVELES[correccion].indice;
  const bytes = codificarBytes(texto);
  let ver = 1;
  for (; ver <= VERSION_MAX; ver++) {
    const bitsContador = ver < 10 ? 8 : 16;
    if (4 + bitsContador + bytes.length * 8 <= codigosDeDatos(ver, nivel) * 8) break;
  }
  if (ver > VERSION_MAX) throw new Error('El texto es demasiado largo para el QR');

  // Flujo de bits: modo byte (0100) + contador + datos + terminador + relleno
  const bits: number[] = [];
  const empujar = (valor: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) bits.push((valor >>> i) & 1);
  };
  empujar(0x4, 4);
  empujar(bytes.length, ver < 10 ? 8 : 16);
  bytes.forEach(b => empujar(b, 8));
  const capacidad = codigosDeDatos(ver, nivel) * 8;
  empujar(0, Math.min(4, capacidad - bits.length));
  empujar(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacidad; pad ^= 0xec ^ 0x11) empujar(pad, 8);
  const datos: number[] = new Array(bits.length / 8).fill(0);
  bits.forEach((b, i) => (datos[i >>> 3] |= b << (7 - (i & 7))));

  const matriz = new Matriz(ver, nivel);
  matriz.dibujarPatronesFijos();
  matriz.dibujarCodigos(anadirEccEIntercalar(datos, ver, nivel));

  let mejor = 0;
  let mejorPuntos = Infinity;
  for (let mascara = 0; mascara < 8; mascara++) {
    matriz.aplicarMascara(mascara);
    matriz.dibujarFormato(mascara);
    const puntos = matriz.penalizacion();
    if (puntos < mejorPuntos) {
      mejor = mascara;
      mejorPuntos = puntos;
    }
    matriz.aplicarMascara(mascara); // deshacer
  }
  matriz.aplicarMascara(mejor);
  matriz.dibujarFormato(mejor);
  return matriz.m;
}

/** Convierte la matriz en el atributo 'd' de un <path> SVG (una pasada por filas, uniendo módulos contiguos). */
export function matrizQrAPath(matriz: boolean[][], margen = 3): { path: string; tam: number } {
  const n = matriz.length;
  let path = '';
  for (let y = 0; y < n; y++) {
    let x = 0;
    while (x < n) {
      if (!matriz[y][x]) {
        x++;
        continue;
      }
      let fin = x;
      while (fin < n && matriz[y][fin]) fin++;
      path += `M${x + margen} ${y + margen}h${fin - x}v1h-${fin - x}z`;
      x = fin;
    }
  }
  return { path, tam: n + margen * 2 };
}
