import { Component, Input, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { Sala, EstadoMinijuegos } from '../../core/models/sala.model';
import { SalaService } from '../../sala.service';
import { NOMBRE_MINIJUEGO, SEG_TURNO_DEFAULT, TIPOS_MINIJUEGO, PROTOCOLO_REACTOR, ganadoresRondaPalabras, validarLetrasPalabras } from './minijuegos.logic';
import { UbicacionesComponent } from '../ubicaciones/ubicaciones.component';

interface LineaMapa { eje: 'fila' | 'columna'; indice: number; muros: boolean[]; }
interface LineaMetro { tipo: 'linea' | 'hecho'; color?: string; estaciones?: string[]; texto?: string; cerrada?: boolean; }
interface CeldaMapa { texto: string; clase: string; }

const INSTRUCCIONES: Record<string, { resumen: string; ejemplo: string }> = {
  vof: { resumen: 'Esta ronda tiene varias minirondas (las que marques en Rondas internas). En cada minironda, cada equipo recibe una afirmación. El equipo debate en voz alta si es verdadera o falsa y el capitán decide pulsando Verdadero o Falso. Al resolver se muestra la respuesta y una explicación, y el acierto suma 1 punto. Después pasa el otro equipo.', ejemplo: 'Ejemplo: "El pulpo tiene tres corazones". El equipo duda, el capitán pulsa Verdadero y la explicación dice que dos bombean la sangre a las branquias y uno al resto del cuerpo: acierto, +1 punto.' },
  mimica: { resumen: 'El capitán recibe una frase conocida (refrán, película o frase famosa) y la representa con mímica: sin hablar y sin señalar objetos. Todos ven la categoría y el equipo intenta adivinarla. Cuando la adivinan, el capitán pulsa Siguiente: cuenta como acierto pendiente y sale otra frase. Al acabar el tiempo, el capitán del otro equipo revisa cada acierto y desmarca los que no sean válidos. Luego juega el otro equipo.', ejemplo: 'Ejemplo: el capitán finge que pela una patata con un cuchillo imaginario, categoría Acción... el equipo lo adivina, el capitán pulsa Siguiente y el rival lo deja marcado como válido.' },
  dibujo: { resumen: 'El capitán recibe una frase conocida (refrán, película o frase famosa) y la dibuja en el lienzo. Todos ven el dibujo y la categoría, y el equipo intenta adivinarla. Cuando la adivinan, el capitán pulsa Siguiente: cuenta como acierto pendiente y sale otra frase. Borrar dibujo limpia el lienzo. Al acabar el tiempo, el capitán del otro equipo revisa cada acierto y desmarca los que no sean válidos (cada válido suma 1 punto). Luego juega el otro equipo.', ejemplo: 'Ejemplo: el capitán dibuja una casa con una ola y un sol, categoría Refrán: "Camarón que se duerme"... el equipo lo adivina, el capitán pulsa Siguiente y el rival lo deja marcado como válido.' },
  ranking: { resumen: 'Cada equipo juega por turnos, sin cronómetro. Aparece un criterio (por ejemplo, la altura de edificios famosos) y varios elementos desordenados, cada uno con una pista. El equipo debate en voz alta y el capitán coloca los elementos hasta ponerlos en orden. Cuando lo tiene, pulsa Resolver etapa: cada elemento bien colocado suma 1 punto. Luego pasa a la siguiente etapa: 3 elementos, después 4 y por último 5. Al terminar, le toca al otro equipo.', ejemplo: 'Ejemplo: criterio "Altura de edificios famosos (de más alto a más bajo)": Empire State (443 m), Torre Eiffel (330 m) y Big Ben (96 m). Si colocáis bien 2 de 3, sumáis 2 puntos.' },
  linea: { resumen: 'Cada equipo juega por turnos, sin cronómetro. El capitán ve los eventos desordenados (todos los ven) y los coloca de más antiguo a más reciente con las flechas. Cuando lo tiene, pulsa Resolver: cada evento bien colocado suma 1 punto. Luego pasa a la siguiente etapa: 3 eventos, después 4 y por último 5. Al terminar, le toca al otro equipo.', ejemplo: 'Ejemplo: 1492 (Colón) va antes que 1605 (El Quijote), que va antes que 1969 (la Luna). Si colocas bien 2 de 3, sumas 2 puntos.' },
  secuencia: { resumen: 'En pantalla aparece una fila de símbolos. Cada símbolo tiene un valor del 0 al 9, que el equipo recibe en sus pistas. Hay que traducir la fila a números, uno por símbolo, y escribirlos seguidos.', ejemplo: 'Ejemplo: pantalla ⬡ ✦ ⬡ · pistas: "⬡ vale 4" y "✦ vale 7" → respuesta: 474.' },
  cableado: { resumen: 'Hay varios cables numerados, cada uno de un color. La regla dice qué cable cortar (por ejemplo, "el azul que sea grueso"). Cada persona recibe datos sobre los cables (grosor, conectado o aislado). Hay que cruzar los datos para saber cuál cumple la regla y responder con su número.', ejemplo: 'Ejemplo: regla "Corta el cable AZUL que sea GRUESO". Pistas: "El cable 2 es fino" y "El cable 4 es grueso" → respuesta: 4.' },
  mapa: { resumen: 'Un robot sale de la S y debe llegar a la G sin pisar muros. Las pistas dibujan filas o columnas con sus muros. Se responde con los movimientos: U (arriba), D (abajo), L (izquierda), R (derecha).', ejemplo: 'Ejemplo: S arriba a la izquierda, G arriba a la derecha y un muro justo en medio. Camino válido: D, R, R, U → respuesta: DRRU.' },
  codigo: { resumen: 'Hay que adivinar un código de dígitos. Cada pista descarta combinaciones: un dígito exacto, si es par o impar, si dos dígitos son iguales o cuánto suman. Hay que escribir el código completo.', ejemplo: 'Ejemplo: código de 3 cifras. Pistas: "El dígito 1 es 4", "El dígito 3 es 9" y "La suma de todos es 15" → 4 + ? + 9 = 15 → respuesta: 429.' },
  metro: { resumen: 'Hay varias líneas de metro con sus estaciones. Hay que ir de la estación origen a la destino con el menor número de transbordos. Cambiar de línea en una estación cuenta como un transbordo. Las líneas cerradas por obras no sirven.', ejemplo: 'Ejemplo: de Plaza Norte a Puente Real. Línea azul: Plaza Norte → Mercado. Línea roja: Mercado → Puente Real. Respuesta: 1 transbordo (en Mercado).' },
  ecuacion: { resumen: 'La operación usa símbolos en lugar de signos. Cada símbolo es una operación (suma, resta, multiplicación o división exacta) y las pistas dicen cuál. Hay que calcular el resultado.', ejemplo: 'Ejemplo: pantalla 8 ▲ 3. Pista: "▲ es la resta" → 8 − 3 = 5 → respuesta: 5.' },
  palabra: { resumen: 'Aparecen letras desordenadas. Hay que formar la palabra usando todas las letras, una sola vez cada una. El capitán pulsa las letras en orden. Si os atascais: 💡 Pista (−1 punto) fija 2 letras al azar, y 🔄 Cambiar palabra (−2 puntos) cambia la palabra por otra del mismo nivel.', ejemplo: 'Ejemplo: en pantalla aparecen O · S · A · C · A → la palabra es CASA.' },
  carrera: { resumen: 'Se muestran corredores y un objetivo. Las pistas comparan sus llegadas: quién llegó antes, en qué puesto o si está entre los tres primeros. Hay que deducir el puesto final del objetivo.', ejemplo: 'Ejemplo: pista "Marta llegó en la posición 2" y pregunta por Marta → respuesta: 2.' },
  torres: { resumen: 'Hay tres torres y varios discos de distinto tamaño. Al principio están todos en la torre 1. Hay que pasarlos a las torres de la pista. Solo se mueve el disco de arriba, y nunca un disco grande sobre uno pequeño.', ejemplo: 'Ejemplo: toca la torre 1 y después la torre 3 para mover su disco de arriba. Si la pista dice "Torre 3, de abajo a arriba: 3, 2, 1", el disco grande es el primero en ir a la torre 3.' },
  pinta: { resumen: 'Hay una cuadrícula en blanco y las pistas describen cada fila con sus colores. Cada toque en una casilla cambia su color en este orden: blanco, azul, rojo, verde, amarillo. Hay que dejarla igual que el patrón.', ejemplo: 'Ejemplo: pista de la fila 1: azul, rojo, blanco → casilla 1 azul, casilla 2 roja, casilla 3 sin color.' },
  mezcla: { resumen: 'Hay un color objetivo que hay que igualar mezclando rojo, azul y amarillo. Las pistas dicen cuántas partes de cada color lleva la mezcla. Sube o baja cada color con sus botones hasta igualar el objetivo.', ejemplo: 'Ejemplo: pistas "Rojo: 2 partes", "Azul: 1 parte", "Amarillo: 0". Sube el rojo dos veces y el azul una vez.' },
  deslizante: { resumen: 'Hay fichas numeradas y un hueco. Solo se puede mover una ficha que esté justo al lado del hueco. Hay que dejar las fichas en orden, con el hueco al final.', ejemplo: 'Ejemplo: tablero 1 2 3 / 4 _ 6 / 7 5 8. Toca el 5 (junto al hueco) → 1 2 3 / 4 5 6 / 7 _ 8. Toca el 8 → 1 2 3 / 4 5 6 / 7 8 _. Listo.' },
  fraude: { resumen: 'Pasan piezas por la cinta: cada una tiene forma, color y puede llevar arandela. Vuestros compañeros os dan normas (por ejemplo, "se RECHAZAN las piezas azules"). Hay que ACEPTAR o RECHAZAR cada pieza. A mitad de cinta cambia la norma, así que atención.', ejemplo: 'Ejemplo: norma 1 "Se RECHAZAN las piezas redondas". Pieza redonda → RECHAZAR. Pieza cuadrada → ACEPTAR.' },
  reactor: { resumen: 'Aparecen alertas en pantalla que solo ve el capitán. Cada alerta exige girar ciertos controles hasta su posición. Los controles están repartidos: cada persona tiene los suyos y los gira cuando el capitán lo pide. Cada alerta necesita controles de personas distintas.', ejemplo: 'Ejemplo: la alerta "Fuga en Refrigeración" pide la Válvula 2 en posición 3 y el Interruptor 5 en posición 1. Cada persona gira su control hasta marcar esa posición.' },
  puntero: { resumen: 'El cursor láser sale de la casilla de inicio y hay que llevarlo a la diana. Los muros lo paran y las minas lo devuelven a la salida. Cada botón (izquierda, derecha, arriba, abajo) lo maneja una persona del equipo.', ejemplo: 'Ejemplo: la diana está a la derecha y abajo. El capitán pide "¡Derecha!" (la tiene Ana) y "¡Abajo!" (la tiene Luis), esquivando las minas.' },
  semaforo: { resumen: 'Un cruce con coches que llegan por cuatro calles: Norte, Sur, Este y Oeste. Cada persona controla un semáforo y el tráfico avanza con cada cambio de luz. Un coche con verde cruza. Si cruza mientras un coche del eje contrario está sin verde, chocan.', ejemplo: 'Ejemplo: Norte en verde deja pasar su coche. Si a la vez hay un coche del Este esperando en rojo, chocan: mejor cambiar primero Norte a rojo.' },
  barco: { resumen: 'Un barco avanza por un canal con rocas. Los remos "Derecha" e "Izquierda" bajan una fila moviendo el barco en diagonal; los de atrás lo suben. Una roca bloquea la remada y cuesta 5 segundos. Llegar al puerto de abajo es el acierto.', ejemplo: 'Ejemplo: el barco está en el centro. "Derecha" lo mueve en diagonal hacia abajo a la derecha y "Izquierda" hacia abajo a la izquierda. Si hay roca en esa diagonal, se pierden 5 segundos.' },
  cocina: { resumen: 'Hay que preparar un plato. Los ingredientes se echan en el orden de la receta y cada uno en la sartén que le toca (1 o 2). Además, cada fuego debe quedar en el punto que marca el panel. Cada persona controla un ingrediente o un fuego. Un error resta 5 segundos.', ejemplo: 'Ejemplo: receta Tomate (sartén 1), después Arroz (sartén 2). Echar el Arroz primero es un error. Orden correcto: Tomate en sartén 1, luego Arroz en sartén 2, y los fuegos al punto.' },
  grua: { resumen: 'Hay que llevar la caja del suelo a la zona de destino con una grúa. Cada persona tiene un control: mover (izquierda, derecha, adelante, atrás), subir o bajar el cable, o la pinza. La pinza solo agarra a nivel del suelo, encima de la caja. Los edificios solo se cruzan con el cable arriba. Soltar fuera del destino resta 5 segundos.', ejemplo: 'Ejemplo: 1) Mover hasta encima de la caja. 2) Pinza para agarrar. 3) Subir, mover hasta el destino y bajar. 4) Pinza para soltar → caja entregada.' },
  quien: { resumen: 'La pantalla muestra una palabra y el módulo tiene seis botones. El manual está repartido entre el equipo: cada persona tiene una parte. Hay que averiguar qué botón pulsar en cada etapa, y solo el capitán pulsa. Un fallo resta 5 segundos.', ejemplo: 'Ejemplo: "La pantalla dice MONITOR. ¿Quién tiene MONITOR? Posición 6. ¿Qué botón hay en la 6? VA. ¿Quién tiene VA?"' },
  subasta: { resumen: 'Se propone una categoría y todos escribís respuestas a la vez. Cada equipo elige las suyas y confirma; el árbitro (admin) invalida las que no valgan. Cada respuesta válida suma punto (2 en difícil). El equipo con más puntos gana la ronda interna.', ejemplo: 'Ejemplo: categoría "Animales de granja": todos escribís lo que se os ocurra, eligís las mejores y confirmáis.' },
  precio: { resumen: 'Todos adivináis el precio de un producto del catálogo. Cada uno pone su apuesta sin ver las de los demás. Puntúan los más cercanos, con bonus por acertar exacto. Gana quien más puntos acumule; su equipo suma el punto del minijuego.', ejemplo: 'Ejemplo: "Yo digo 2,50 €." Si el precio real es 2,40 €, sumas 10 puntos si eres el más cercano.' },
  palabras: { resumen: 'Todos los equipos buscan la palabra más larga con las letras que aparecen en pantalla, a la vez. Hay varias rondas internas; el equipo que gane más rondas suma el punto del minijuego. Si las palabras se empatan, ganan los dos equipos esa ronda.', ejemplo: 'Ejemplo: "Con las letras A, R, T, O, S, E, N, I, L, P, todos escribid la palabra más larga que podáis formar."' },
  simon: { resumen: 'El módulo muestra un código y una secuencia de destellos de colores. Cada destello hay que responderlo con el color que indica la tabla de ese código. Hay códigos parecidos que sirven de trampa: hay que mirar siempre el código que dice el capitán. Solo el capitán pulsa; cada error resta tiempo según la configuración del admin.', ejemplo: 'Ejemplo: "Código 263: el destello rojo se responde con el azul. ¿Quién tiene el rojo?"' },
  ubicaciones: { resumen: 'Todos marcáis un punto en el mapa (o pegáis coordenadas de Google Maps) y escribís qué es. Luego, en varias rondas, se cruzan dos puntos al azar y los demás estimáis cuántos metros hay andando entre ellos. Gana la estimación más cercana y ese jugador suma 1 punto. Al final, el jugador con más puntos da el punto a su equipo.', ejemplo: 'Ejemplo: el punto A es "Estatua de Colón" y el B "Puerta del Sol". Si la estimación de Ana es 1.800 m y la real es 2.100 m, Ana gana la ronda.' },
  balanza: { resumen: 'Hay objetos, cada uno con un peso que aparece en las pistas. Hay que repartirlos en dos bandejas para que pesen lo mismo. Todos los objetos deben quedar en alguna bandeja.', ejemplo: 'Ejemplo: 🍎 pesa 3, 🧱 pesa 5, 📦 pesa 8. Bandeja A: 🍎 y 🧱 (8). Bandeja B: 📦 (8). Pesan igual.' }
};

// Vista visual: lo que ve el capitán y lo que ve el equipo (ayudantes). Ejemplos ilustrativos.
const VISTAS_TEXTO: Record<string, { capitan: string[]; ayudante: string[] }> = {
  secuencia: {
    capitan: ['Fila de símbolos:   ⬡  ✦  ⬡', 'Escribe el valor de cada uno, seguidos.'],
    ayudante: ['⬡ vale 4', '✦ vale 7']
  },
  cableado: {
    capitan: ['Regla: corta el cable AZUL que sea GRUESO', '', '  1 🔴 rojo    2 🔵 azul    3 🟢 verde', '  4 🔵 azul    5 🟡 amarillo'],
    ayudante: ['El cable 2 es fino.', 'El cable 4 es grueso.', 'El cable 1 NO está conectado.']
  },
  mapa: {
    capitan: ['┌───┬───┬───┐', '│ 🤖 │   │ 🏁 │', '├───┼───┼───┤', '│   │   │   │', '└───┴───┴───┘', 'Mueves el robot con las flechas.'],
    ayudante: ['Fila 1:   🤖  ⬛  🏁', 'Fila 2:   ⬜  ⬜  ⬜', 'Fila 3:   ⬜  ⬜  ⬜', '⬛ = muro, no se puede pasar']
  },
  codigo: {
    capitan: ['Código de 3 cifras:', '   [ _ ]  [ _ ]  [ _ ]'],
    ayudante: ['El dígito 1 es 4.', 'El dígito 3 es 9.', 'La suma de todos es 15.']
  },
  metro: {
    capitan: ['Origen:   🟢 Plaza Norte', 'Destino:  🏁 Puente Real', 'Transbordos: [ _ ]'],
    ayudante: ['🔵 Azul:  Plaza Norte ── Mercado', '🔴 Roja:  Mercado ── Puente Real', '⚫ Gris:  cerrada por obras ✖']
  },
  ecuacion: {
    capitan: ['      8   ▲   3   =   [ ? ]'],
    ayudante: ['▲ es la resta.', '■ es la suma.']
  },
  palabra: {
    capitan: ['Letras en pantalla:', '   [O] [S] [A] [C] [A]', 'Escribe la palabra que diga el equipo.'],
    ayudante: ['Mismas letras en tu pantalla.', 'Decid la palabra en voz alta al capitán.']
  },
  carrera: {
    capitan: ['Corredores:  Ana · Luis · Marta · Pablo', 'Objetivo:    Marta', 'Puesto final: [ _ ]'],
    ayudante: ['🏅 Pista: "Marta llegó en la posición 2".']
  },
  torres: {
    capitan: ['Torre 1:  ▬ ▬▬ ▬▬▬   (▬ = disco)', 'Torre 2:  (vacía)', 'Torre 3:  (vacía)', 'Toca origen y después destino.'],
    ayudante: ['Torre 1:  (vacía)', 'Torre 2:  (vacía)', 'Torre 3:  ▬▬▬ ▬▬ ▬  (de abajo a arriba)']
  },
  pinta: {
    capitan: ['⬜ ⬜ ⬜', '⬜ ⬜ ⬜', '⬜ ⬜ ⬜', 'Toca cada casilla para cambiar su color.'],
    ayudante: ['Fila 1:  🟦 🟥 ⬜', 'Fila 2:  ⬜ 🟩 🟨', 'Fila 3:  🟦 ⬜ ⬜']
  },
  mezcla: {
    capitan: ['Color objetivo:  🟪', 'Tu mezcla:  🟥 0   🟦 0   🟨 0', 'Sube o baja cada color.'],
    ayudante: ['Rojo: 2 partes', 'Azul: 1 parte', 'Amarillo: 0 partes']
  },
  deslizante: {
    capitan: ['[ 1 ][ 2 ][ 3 ]', '[ 4 ][ _ ][ 6 ]', '[ 7 ][ 5 ][ 8 ]', 'Toca una ficha junto al hueco.'],
    ayudante: ['Objetivo:', '[ 1 ][ 2 ][ 3 ]', '[ 4 ][ 5 ][ 6 ]', '[ 7 ][ 8 ][ _ ]']
  },
  fraude: {
    capitan: ['Pieza en la cinta:  🟦 cuadrada con arandela', '[ ✅ ACEPTAR ]   [ ❌ RECHAZAR ]', '(no ves la norma: la dice el equipo)'],
    ayudante: ['Norma 1: "Se RECHAZAN las piezas redondas".', 'Norma 2: llegará a mitad de cinta.']
  },
  reactor: {
    capitan: ['⚠️ Fuga en Refrigeración', '⚠️ Sobrecalentamiento en Motor 1', 'Gira controles para resolverlas.'],
    ayudante: ['Tus controles:', '🔧 Válvula 2 → posición actual: 1', '🔘 Interruptor 5 → posición actual: 2']
  },
  puntero: {
    capitan: ['  🔴 ·  ·  ·', '  ·  ⬛ ·  ·', '  ·  ·  ·  💣', '  ·  ·  ·  🎯', 'Llévalo a la diana sin pisar 💣.'],
    ayudante: ['⬅️ izquierda → Ana', '➡️ derecha → Luis', '⬆️ arriba → Marta', '⬇️ abajo → Pablo']
  },
  semaforo: {
    capitan: ['        ↓ Norte  🟢', '  Oeste 🔴 ┼ 🔴 Este', '        ↑ Sur    🔴', 'Coches esperando: N 2 · E 1'],
    ayudante: ['Tu semáforo: Norte', 'Verde = el coche cruza.', 'Rojo = espera.']
  },
  barco: {
    capitan: ['      ⛵', '   ·    🪨    ·', '      ·       ·', '      ⚓ puerto'],
    ayudante: ['🛶 Derecha  ↘', '🛶 Izquierda  ↙', '🛶 Atrás derecha  ↗', '🛶 Atrás izquierda  ↖']
  },
  cocina: {
    capitan: ['Receta: Tomate → Arroz', 'Sartén 1 [ ]    Sartén 2 [ ]', 'Fuego 1: 🔥 ▓▓▓░░  (punto 4)', 'Fuego 2: 🔥 ▓▓░░░  (punto 2)'],
    ayudante: ['🥫 Tu ingrediente: Tomate (sartén 1)', '🔥 Tu fuego: el 1']
  },
  grua: {
    capitan: ['  🏗️ grúa             🏁 destino', '  ⬜ ⬜ 🏢 ⬜ 🏁', '  ⬜ 🏢 ⬜ ⬜ ⬜', '  📦 ⬜ ⬜ ⬜ ⬜', 'Cable: altura 2 (arriba)'],
    ayudante: ['🕹️ Mover: izquierda · derecha · adelante · atrás', '🪢 Cable: subir · bajar', '🤏 Pinza: agarrar · soltar']
  },
  quien: {
    capitan: ['Pantalla:  [ MONITOR ]', 'Botones: [ESPERA] [¿QUÉ?] [NO]', '         [OTRO] [¿CÓMO?] [LISTO]', 'Pulsa el botón que diga el manual.'],
    ayudante: ['📖 MONITOR → botón en posición 6', '📖 VA → busca en tu parte del manual']
  },
  subasta: {
    capitan: ['Categoría: Animales de granja', '✏️ [ vaca ]  [ oveja ]  [ gallina ]', '✅ Confirmar     ❌ Quitar'],
    ayudante: ['Escribid vuestras respuestas.', 'Votad: 🐄 vaca · 🐑 oveja · 🐔 gallina']
  },
  precio: {
    capitan: ['Producto: Jamón Serrano 100 g', 'Tu apuesta: [ 2,50 € ]'],
    ayudante: ['🥓 Mirad el producto en el catálogo.', 'Apostad en silencio: solo el capitán lo escribe.']
  },
  palabras: {
    capitan: ['Letras:  A · R · T · O · S · E · N · I · L · P', 'Tiempo: 45 s', 'Palabra del equipo: [ ________ ]'],
    ayudante: ['Mismas letras en tu pantalla.', 'Escribid la palabra más larga que os salga.']
  },
  simon: {
    capitan: ['Código: 263', 'Destello:  🔴', 'Tu respuesta:  [🔴] [🔵] [🟢] [🟡]'],
    ayudante: ['Tabla del código 263:', '🔴 rojo → 🔵 azul', '🔵 azul → 🟡 amarillo', '🟢 verde → 🔴 rojo', '🟡 amarillo → 🟢 verde']
  },
  balanza: {
    capitan: ['Mesa:  🍎 🧱 📦', 'Bandeja A: (vacía)', 'Bandeja B: (vacía)'],
    ayudante: ['🍎 pesa 3', '🧱 pesa 5', '📦 pesa 8']
  }
};

// Vista gráfica: celdas con el mismo aspecto que las pantallas reales del juego.
interface VCelda { t: string; c: string; }
interface VFila { txt?: string; celdas?: VCelda[]; titulo?: boolean; }
const vtxt = (s: string): VFila => ({ txt: s });
const vfila = (...celdas: VCelda[]): VFila => ({ celdas });
const vcel = (t: string, c: string): VCelda => ({ t, c });

const V_PARED = 'bg-slate-900 text-slate-600';
const V_PASO = 'bg-slate-200 text-slate-800';
const V_ROBOT = 'bg-amber-400 text-slate-950 font-black';
const V_META = 'bg-emerald-500 text-slate-950 font-black';
const V_OCULTO = 'bg-slate-800 text-slate-500';
const V_VACIO = 'bg-slate-800';
const V_AMB = 'bg-amber-300 text-slate-950 font-black';
const V_TILE = 'bg-cyan-600 text-white font-black';
const V_HUECO = 'bg-slate-950';

const VISTAS_GRAFICAS: Record<string, { capitan: VFila[]; ayudante: VFila[] }> = {
  secuencia: {
    capitan: [
      vfila(vcel('⬡', 'bg-slate-700 text-white'), vcel('✦', 'bg-slate-700 text-white'), vcel('⬡', 'bg-slate-700 text-white')),
      vtxt('Escribid el valor de cada símbolo:'),
      vfila(vcel('?', 'border-2 border-cyan-500 bg-slate-950 text-cyan-300 font-black'), vcel('?', 'border-2 border-cyan-500 bg-slate-950 text-cyan-300 font-black'), vcel('?', 'border-2 border-cyan-500 bg-slate-950 text-cyan-300 font-black'))
    ],
    ayudante: [
      vfila(vcel('⬡', 'bg-slate-700 text-white'), vcel('vale', 'bg-transparent text-slate-400'), vcel('4', 'bg-slate-950 text-cyan-300 font-black')),
      vfila(vcel('✦', 'bg-slate-700 text-white'), vcel('vale', 'bg-transparent text-slate-400'), vcel('7', 'bg-slate-950 text-cyan-300 font-black'))
    ]
  },
  cableado: {
    capitan: [
      vfila(vcel('1', 'bg-red-500 text-white'), vcel('2', 'bg-blue-500 text-white'), vcel('3', 'bg-green-500 text-white'), vcel('4', 'bg-blue-500 text-white'), vcel('5', 'bg-yellow-400 text-slate-950')),
      vtxt('Regla: corta el cable AZUL que sea GRUESO')
    ],
    ayudante: [
      vfila(vcel('2', 'bg-blue-500 text-white'), vcel('fino', 'bg-slate-800 text-slate-200')),
      vfila(vcel('4', 'bg-blue-500 text-white'), vcel('grueso', 'bg-slate-800 text-slate-200')),
      vfila(vcel('1', 'bg-red-500 text-white'), vcel('NO conectado', 'bg-rose-900 text-rose-200'))
    ]
  },
  mapa: {
    capitan: [
      vfila(vcel('🤖', V_ROBOT), vcel('?', V_OCULTO), vcel('🏁', V_META)),
      vfila(vcel('?', V_OCULTO), vcel('?', V_OCULTO), vcel('?', V_OCULTO)),
      vfila(vcel('?', V_OCULTO), vcel('?', V_OCULTO), vcel('?', V_OCULTO)),
      vtxt('Mueves el robot con las flechas. No veis los muros.')
    ],
    ayudante: [
      vfila(vcel('🤖', V_ROBOT), vcel('', V_PARED), vcel('🏁', V_META)),
      vfila(vcel('', V_PASO), vcel('', V_PASO), vcel('', V_PASO)),
      vfila(vcel('', V_PASO), vcel('', V_PASO), vcel('', V_PASO)),
      vtxt('Oscuro = muro · Claro = paso libre')
    ]
  },
  codigo: {
    capitan: [
      vfila(vcel('', 'border-2 border-cyan-500 bg-slate-950'), vcel('', 'border-2 border-cyan-500 bg-slate-950'), vcel('', 'border-2 border-cyan-500 bg-slate-950')),
      vtxt('Introducid las 3 cifras')
    ],
    ayudante: [
      vfila(vcel('dígito 1', V_VACIO + ' text-slate-300'), vcel('4', 'bg-slate-950 text-cyan-300 font-black')),
      vfila(vcel('dígito 3', V_VACIO + ' text-slate-300'), vcel('9', 'bg-slate-950 text-cyan-300 font-black')),
      vfila(vcel('suma total', V_VACIO + ' text-slate-300'), vcel('15', 'bg-slate-950 text-cyan-300 font-black'))
    ]
  },
  metro: {
    capitan: [
      vfila(vcel('🟢 Plaza Norte', 'bg-slate-800 text-white'), vcel('→', 'bg-transparent text-slate-400'), vcel('🏁 Puente Real', 'bg-slate-800 text-white')),
      vtxt('¿Cuántos transbordos? Escribe el número.')
    ],
    ayudante: [
      vfila(vcel('Línea azul', 'bg-blue-600 text-white'), vcel('Plaza Norte', 'bg-blue-600 text-white'), vcel('Mercado', 'bg-blue-600 text-white')),
      vfila(vcel('Línea roja', 'bg-red-600 text-white'), vcel('Mercado', 'bg-red-600 text-white'), vcel('Puente Real', 'bg-red-600 text-white')),
      vfila(vcel('Línea gris', 'bg-slate-700 text-slate-400'), vcel('cerrada por obras', 'bg-slate-700 text-slate-400'))
    ]
  },
  ecuacion: {
    capitan: [
      vfila(vcel('8', 'bg-slate-800 text-white font-black'), vcel('▲', 'bg-slate-700 text-amber-300 font-black'), vcel('3', 'bg-slate-800 text-white font-black'), vcel('=', 'bg-transparent text-white'), vcel('?', 'bg-slate-950 border-2 border-cyan-500 text-cyan-300 font-black'))
    ],
    ayudante: [
      vfila(vcel('▲', 'bg-slate-700 text-amber-300 font-black'), vcel('es la resta', 'bg-transparent text-slate-300')),
      vfila(vcel('■', 'bg-slate-700 text-amber-300 font-black'), vcel('es la suma', 'bg-transparent text-slate-300'))
    ]
  },
  palabra: {
    capitan: [
      vfila(vcel('O', V_AMB), vcel('S', V_AMB), vcel('A', V_AMB), vcel('C', V_AMB), vcel('A', V_AMB)),
      vtxt('Decid la palabra en voz alta al capitán')
    ],
    ayudante: [
      vfila(vcel('O', V_AMB), vcel('S', V_AMB), vcel('A', V_AMB), vcel('C', V_AMB), vcel('A', V_AMB)),
      vtxt('Mismas letras en tu pantalla')
    ]
  },
  carrera: {
    capitan: [
      vfila(vcel('Ana', 'bg-slate-800 text-white'), vcel('Luis', 'bg-slate-800 text-white'), vcel('Marta', V_AMB), vcel('Pablo', 'bg-slate-800 text-white')),
      vtxt('Objetivo: Marta · Puesto final: [ _ ]')
    ],
    ayudante: [
      vfila(vcel('🏅 Marta', 'bg-slate-950 text-amber-300 font-black'), vcel('posición 2', 'bg-slate-800 text-white'))
    ]
  },
  torres: {
    capitan: [
      vfila(vcel('Torre 1', 'bg-slate-900 text-slate-300'), vcel('Torre 2', 'bg-slate-900 text-slate-300'), vcel('Torre 3', 'bg-slate-900 text-slate-300')),
      vfila(vcel('▬ ▬▬ ▬▬▬', 'bg-slate-800 text-cyan-300 font-black'), vcel('vacía', V_HUECO + ' text-slate-600'), vcel('vacía', V_HUECO + ' text-slate-600')),
      vtxt('Toca origen y después destino')
    ],
    ayudante: [
      vfila(vcel('Torre 1', 'bg-slate-900 text-slate-300'), vcel('vacía', V_HUECO + ' text-slate-600')),
      vfila(vcel('Torre 2', 'bg-slate-900 text-slate-300'), vcel('vacía', V_HUECO + ' text-slate-600')),
      vfila(vcel('Torre 3', 'bg-slate-900 text-slate-300'), vcel('▬▬▬ ▬▬ ▬ (abajo → arriba)', 'bg-slate-800 text-cyan-300 font-black'))
    ]
  },
  pinta: {
    capitan: [
      vfila(vcel('', V_VACIO), vcel('', V_VACIO), vcel('', V_VACIO)),
      vfila(vcel('', V_VACIO), vcel('', V_VACIO), vcel('', V_VACIO)),
      vfila(vcel('', V_VACIO), vcel('', V_VACIO), vcel('', V_VACIO)),
      vtxt('Toca cada casilla para cambiar su color')
    ],
    ayudante: [
      vfila(vcel('', 'bg-blue-500'), vcel('', 'bg-red-500'), vcel('', V_VACIO)),
      vfila(vcel('', V_VACIO), vcel('', 'bg-green-500'), vcel('', 'bg-yellow-400')),
      vfila(vcel('', 'bg-blue-500'), vcel('', V_VACIO), vcel('', V_VACIO))
    ]
  },
  mezcla: {
    capitan: [
      vfila(vcel('objetivo', 'bg-purple-500 text-white font-bold')),
      vfila(vcel('🔴 0', 'bg-red-600 text-white'), vcel('🔵 0', 'bg-blue-600 text-white'), vcel('🟡 0', 'bg-yellow-400 text-slate-950')),
      vtxt('Sube o baja cada color hasta igualar el objetivo')
    ],
    ayudante: [
      vfila(vcel('Rojo', 'bg-red-600 text-white'), vcel('2 partes', 'bg-slate-800 text-slate-200')),
      vfila(vcel('Azul', 'bg-blue-600 text-white'), vcel('1 parte', 'bg-slate-800 text-slate-200')),
      vfila(vcel('Amarillo', 'bg-yellow-400 text-slate-950'), vcel('0 partes', 'bg-slate-800 text-slate-200'))
    ]
  },
  deslizante: {
    capitan: [
      vfila(vcel('1', V_TILE), vcel('2', V_TILE), vcel('3', V_TILE)),
      vfila(vcel('4', V_TILE), vcel('', V_HUECO), vcel('6', V_TILE)),
      vfila(vcel('7', V_TILE), vcel('5', V_TILE), vcel('8', V_TILE)),
      vtxt('Toca una ficha junto al hueco')
    ],
    ayudante: [
      vfila(vcel('1', V_TILE), vcel('2', V_TILE), vcel('3', V_TILE)),
      vfila(vcel('4', V_TILE), vcel('5', V_TILE), vcel('6', V_TILE)),
      vfila(vcel('7', V_TILE), vcel('8', V_TILE), vcel('', V_HUECO)),
      vtxt('Objetivo: el hueco al final')
    ]
  },
  fraude: {
    capitan: [
      vfila(vcel('cuadrada · azul · con arandela', 'bg-slate-800 text-white')),
      vfila(vcel('✅ ACEPTAR', 'bg-emerald-600 text-white font-black'), vcel('❌ RECHAZAR', 'bg-rose-600 text-white font-black')),
      vtxt('No veis la norma: la dice el equipo')
    ],
    ayudante: [
      vfila(vcel('RECHAZAR si', 'bg-rose-900 text-rose-200 font-black'), vcel('redonda', 'bg-slate-300 text-slate-900 rounded-full')),
      vfila(vcel('ACEPTAR si', 'bg-emerald-900 text-emerald-200 font-black'), vcel('cuadrada', 'bg-slate-300 text-slate-900'))
    ]
  },
  reactor: {
    capitan: [
      vfila(vcel('⚠️ Fuga en Refrigeración', 'bg-rose-900 text-rose-200 font-bold')),
      vfila(vcel('⚠️ Sobrecalentamiento en Motor 1', 'bg-rose-900 text-rose-200 font-bold')),
      vtxt('Gira los controles hasta la posición pedida')
    ],
    ayudante: [
      vfila(vcel('🔧 Válvula 2', 'bg-slate-800 text-white'), vcel('actual 1', 'bg-slate-950 text-slate-400'), vcel('→ 3', V_TILE)),
      vfila(vcel('🔘 Interruptor 5', 'bg-slate-800 text-white'), vcel('actual 2', 'bg-slate-950 text-slate-400'), vcel('→ 1', V_TILE))
    ]
  },
  puntero: {
    capitan: [
      vfila(vcel('🔴', 'bg-red-500 text-white'), vcel('', V_VACIO), vcel('', V_VACIO), vcel('', V_VACIO)),
      vfila(vcel('', V_VACIO), vcel('', V_PARED), vcel('', V_VACIO), vcel('', V_VACIO)),
      vfila(vcel('', V_VACIO), vcel('', V_VACIO), vcel('', V_VACIO), vcel('💣', V_VACIO)),
      vfila(vcel('', V_VACIO), vcel('', V_VACIO), vcel('', V_VACIO), vcel('🎯', V_META)),
      vtxt('Llevad el cursor a la diana sin pisar minas')
    ],
    ayudante: [
      vfila(vcel('⬅️ izquierda', 'bg-slate-800 text-white'), vcel('Ana', V_AMB)),
      vfila(vcel('➡️ derecha', 'bg-slate-800 text-white'), vcel('Luis', V_AMB)),
      vfila(vcel('⬆️ arriba', 'bg-slate-800 text-white'), vcel('Marta', V_AMB)),
      vfila(vcel('⬇️ abajo', 'bg-slate-800 text-white'), vcel('Pablo', V_AMB))
    ]
  },
  semaforo: {
    capitan: [
      vfila(vcel('', V_VACIO), vcel('N 🟢 2 coches', 'bg-green-600 text-white'), vcel('', V_VACIO)),
      vfila(vcel('O 🔴 1', 'bg-red-600 text-white'), vcel('✚', 'bg-slate-700 text-white'), vcel('E 🔴 1', 'bg-red-600 text-white')),
      vfila(vcel('', V_VACIO), vcel('S 🔴', 'bg-red-600 text-white'), vcel('', V_VACIO)),
      vtxt('Un coche con verde cruza')
    ],
    ayudante: [
      vfila(vcel('Tu semáforo: Norte', 'bg-slate-800 text-white'), vcel('🟢', 'bg-green-600')),
      vfila(vcel('Tu semáforo: Sur', 'bg-slate-800 text-white'), vcel('🔴', 'bg-red-600'))
    ]
  },
  barco: {
    capitan: [
      vfila(vcel('', 'bg-sky-900'), vcel('', 'bg-sky-900'), vcel('⛵', 'bg-sky-600'), vcel('', 'bg-sky-900'), vcel('', 'bg-sky-900')),
      vfila(vcel('', 'bg-sky-900'), vcel('🪨', 'bg-slate-600'), vcel('', 'bg-sky-900'), vcel('', 'bg-sky-900'), vcel('', 'bg-sky-900')),
      vfila(vcel('', 'bg-sky-900'), vcel('', 'bg-sky-900'), vcel('', 'bg-sky-900'), vcel('', 'bg-sky-900'), vcel('', 'bg-sky-900')),
      vfila(vcel('', 'bg-sky-900'), vcel('', 'bg-sky-900'), vcel('', 'bg-sky-900'), vcel('', 'bg-sky-900'), vcel('⚓', 'bg-emerald-700')),
      vtxt('Remad hacia el puerto')
    ],
    ayudante: [
      vfila(vcel('🛶 Derecha ↘', 'bg-sky-800 text-white'), vcel('🛶 Izquierda ↙', 'bg-sky-800 text-white')),
      vfila(vcel('🛶 Atrás derecha ↗', 'bg-sky-900 text-white'), vcel('🛶 Atrás izquierda ↖', 'bg-sky-900 text-white'))
    ]
  },
  cocina: {
    capitan: [
      vfila(vcel('Sartén 1', V_VACIO + ' text-white'), vcel('Sartén 2', V_VACIO + ' text-white')),
      vfila(vcel('Fuego 1', 'bg-slate-900 text-slate-300'), vcel('1', V_VACIO), vcel('2', V_VACIO), vcel('3', V_VACIO), vcel('4', V_AMB), vcel('5', V_VACIO)),
      vfila(vcel('Fuego 2', 'bg-slate-900 text-slate-300'), vcel('1', V_VACIO), vcel('2', V_AMB), vcel('3', V_VACIO)),
      vtxt('Punto marcado en amarillo')
    ],
    ayudante: [
      vfila(vcel('🥫 Tomate', V_VACIO + ' text-white'), vcel('sartén 1', 'bg-slate-950 text-cyan-300')),
      vfila(vcel('🔥 Fuego 1', V_VACIO + ' text-white'), vcel('sube a 4', 'bg-slate-950 text-amber-300'))
    ]
  },
  grua: {
    capitan: [
      vfila(vcel('🏗️', 'bg-slate-700'), vcel('', V_VACIO), vcel('🏢', 'bg-slate-600'), vcel('', V_VACIO), vcel('🏁', V_META)),
      vfila(vcel('', V_VACIO), vcel('🏢', 'bg-slate-600'), vcel('', V_VACIO), vcel('', V_VACIO), vcel('', V_VACIO)),
      vfila(vcel('📦', 'bg-amber-600'), vcel('', V_VACIO), vcel('', V_VACIO), vcel('', V_VACIO), vcel('', V_VACIO)),
      vtxt('Cable arriba: altura 2')
    ],
    ayudante: [
      vfila(vcel('🕹️ Mover', V_VACIO + ' text-white'), vcel('izq · der · adelante · atrás', 'bg-transparent text-slate-300 text-xs')),
      vfila(vcel('🪢 Cable', V_VACIO + ' text-white'), vcel('subir · bajar', 'bg-transparent text-slate-300 text-xs')),
      vfila(vcel('🤏 Pinza', V_VACIO + ' text-white'), vcel('agarrar · soltar', 'bg-transparent text-slate-300 text-xs'))
    ]
  },
  quien: {
    capitan: [
      vfila(vcel('MONITOR', 'bg-slate-950 text-cyan-300 font-black')),
      vfila(vcel('ESPERA', V_AMB), vcel('¿QUÉ?', V_AMB), vcel('NO', V_AMB)),
      vfila(vcel('OTRO', V_AMB), vcel('¿CÓMO?', V_AMB), vcel('LISTO', V_AMB)),
      vtxt('Pulsad el botón que indique el manual')
    ],
    ayudante: [
      vfila(vcel('📖 MONITOR', V_VACIO + ' text-white'), vcel('→ botón 6', V_TILE)),
      vfila(vcel('📖 VA', V_VACIO + ' text-white'), vcel('busca en tu parte', 'bg-slate-950 text-slate-300'))
    ]
  },
  subasta: {
    capitan: [
      vtxt('Categoría: Animales de granja'),
      vfila(vcel('vaca', V_VACIO + ' text-white'), vcel('oveja', V_VACIO + ' text-white'), vcel('gallina', V_VACIO + ' text-white')),
      vfila(vcel('✅ Confirmar', 'bg-emerald-600 text-white font-black'), vcel('❌ Quitar', 'bg-rose-600 text-white font-black'))
    ],
    ayudante: [
      vfila(vcel('🐄 vaca', V_VACIO + ' text-white'), vcel('🐑 oveja', V_VACIO + ' text-white'), vcel('🐔 gallina', V_VACIO + ' text-white')),
      vtxt('Votad la mejor respuesta')
    ]
  },
  precio: {
    capitan: [
      vfila(vcel('Jamón Serrano 100 g', 'bg-white text-slate-900 font-bold')),
      vfila(vcel('2,50 €', 'bg-slate-950 border-2 border-cyan-500 text-cyan-300 font-black'))
    ],
    ayudante: [
      vfila(vcel('🛒 Catálogo', V_VACIO + ' text-white')),
      vtxt('Apostad en silencio. Solo el capitán escribe.')
    ]
  },
  palabras: {
    capitan: [
      vfila(vcel('A', V_AMB), vcel('R', V_AMB), vcel('T', V_AMB), vcel('O', V_AMB), vcel('S', V_AMB), vcel('E', V_AMB), vcel('N', V_AMB), vcel('I', V_AMB), vcel('L', V_AMB), vcel('P', V_AMB)),
      vtxt('Tiempo: 45 s')
    ],
    ayudante: [
      vfila(vcel('A', V_AMB), vcel('R', V_AMB), vcel('T', V_AMB), vcel('O', V_AMB), vcel('S', V_AMB), vcel('E', V_AMB), vcel('N', V_AMB), vcel('I', V_AMB), vcel('L', V_AMB), vcel('P', V_AMB)),
      vtxt('Escribid la palabra más larga que os salga')
    ]
  },
  simon: {
    capitan: [
      vfila(vcel('SIMÓN DICE', 'bg-slate-950 text-cyan-300 font-black tracking-widest')),
      vfila(vcel('263 🔴', 'bg-red-500 text-white font-black'), vcel('→ 🔵', 'bg-slate-800 text-white'), vcel('581 🔵', 'bg-blue-500 text-white font-black')),
      vtxt('Sale uno nuevo: repites las respuestas en orden y respondes al último.'),
      vfila(vcel('🔴', 'bg-red-500'), vcel('🔵', 'bg-blue-500'), vcel('🟢', 'bg-green-500'), vcel('🟡', 'bg-yellow-400')),
      vtxt('Si fallas, empiezas otra vez desde el principio.')
    ],
    ayudante: [
      vfila(vcel('263', 'bg-slate-950 text-cyan-300'), vcel('🔴 → 🔵', V_VACIO + ' text-white')),
      vfila(vcel('263', 'bg-slate-950 text-cyan-300'), vcel('🔵 → 🟡', V_VACIO + ' text-white')),
      vfila(vcel('263', 'bg-slate-950 text-cyan-300'), vcel('🟢 → 🔴', V_VACIO + ' text-white')),
      vfila(vcel('263', 'bg-slate-950 text-cyan-300'), vcel('🟡 → 🟢', V_VACIO + ' text-white'))
    ]
  },
  balanza: {
    capitan: [
      vfila(vcel('🍎', V_VACIO), vcel('🧱', V_VACIO), vcel('📦', V_VACIO)),
      vfila(vcel('Bandeja A', 'bg-slate-900 text-slate-400 border border-slate-700'), vcel('Bandeja B', 'bg-slate-900 text-slate-400 border border-slate-700')),
      vtxt('Repartid los objetos para que pesen igual')
    ],
    ayudante: [
      vfila(vcel('🍎 pesa 3', V_VACIO + ' text-white')),
      vfila(vcel('🧱 pesa 5', V_VACIO + ' text-white')),
      vfila(vcel('📦 pesa 8', V_VACIO + ' text-white'))
    ]
  }
};

// Juegos de todo el equipo (sin capitán): una sola pantalla que ven todos, con el aspecto real del juego.
const VISTAS_UNICAS: Record<string, VFila[]> = {
  ubicaciones: [
    { txt: '📍 Ubicaciones', titulo: true },
    { txt: 'Cada jugador marca su punto en el mapa al empezar el turno.' },
    { txt: 'Después, en cada ronda se cruzan dos puntos y se estima la distancia andando.' }
  ],
  linea: [
    { txt: '🕰️ Línea de tiempo · Ronda 1 de 3', titulo: true },
    vfila(vcel('1', 'bg-amber-400 text-slate-950 font-black'), vcel('Descubrimiento de América', 'bg-slate-800 text-white'), vcel('▲▼', 'bg-slate-700 text-cyan-300')),
    vfila(vcel('2', 'bg-amber-400 text-slate-950 font-black'), vcel('Publicación de El Quijote', 'bg-slate-800 text-white'), vcel('▲▼', 'bg-slate-700 text-cyan-300')),
    vfila(vcel('3', 'bg-amber-400 text-slate-950 font-black'), vcel('Llegada a la Luna', 'bg-slate-800 text-white'), vcel('▲▼', 'bg-slate-700 text-cyan-300')),
    { txt: 'Ordenad de más antiguo a más reciente.' }
  ],
  palabras: [
    { txt: '🔤 La Palabra Más Larga · Ronda 1 de 3', titulo: true },
    vfila(vcel('⏱ 45 s', 'bg-rose-600 text-white font-black')),
    vfila(vcel('A', 'bg-gradient-to-b from-amber-200 to-amber-400 text-slate-950 font-black shadow-lg'), vcel('R', 'bg-gradient-to-b from-amber-200 to-amber-400 text-slate-950 font-black shadow-lg'), vcel('T', 'bg-gradient-to-b from-amber-200 to-amber-400 text-slate-950 font-black shadow-lg'), vcel('O', 'bg-gradient-to-b from-amber-200 to-amber-400 text-slate-950 font-black shadow-lg'), vcel('S', 'bg-gradient-to-b from-amber-200 to-amber-400 text-slate-950 font-black shadow-lg'), vcel('E', 'bg-gradient-to-b from-amber-200 to-amber-400 text-slate-950 font-black shadow-lg'), vcel('N', 'bg-gradient-to-b from-amber-200 to-amber-400 text-slate-950 font-black shadow-lg'), vcel('I', 'bg-gradient-to-b from-amber-200 to-amber-400 text-slate-950 font-black shadow-lg'), vcel('L', 'bg-gradient-to-b from-amber-200 to-amber-400 text-slate-950 font-black shadow-lg'), vcel('P', 'bg-gradient-to-b from-amber-200 to-amber-400 text-slate-950 font-black shadow-lg')),
    vfila(vcel('RATONES', 'bg-slate-900 border-2 border-cyan-400 text-cyan-300 font-black tracking-widest'), vcel('Añadir', 'bg-cyan-400 text-slate-900 font-black')),
    vfila(vcel('✅ RATONES · 7 letras', 'bg-emerald-600 text-white font-black'), vcel('TREN · 4 letras', 'bg-slate-700 text-slate-300')),
    { txt: 'Gana el equipo con la palabra más larga. Si empatan, ganan los dos.' }
  ],
  subasta: [
    { txt: '🧠 La Subasta de Respuestas · Ronda 1 de 3', titulo: true },
    { txt: 'CATEGORÍA', titulo: true },
    vfila(vcel('Países con playas famosas', 'bg-yellow-300 text-slate-950 font-black text-sm')),
    vfila(vcel('⏱ 45 s', 'bg-slate-800 text-yellow-300 font-black')),
    vfila(vcel('✅ Maldivas', 'bg-emerald-600 text-white font-bold'), vcel('✅ Tailandia', 'bg-emerald-600 text-white font-bold'), vcel('Bora Bora', 'bg-slate-700 text-slate-200 font-bold')),
    vfila(vcel('Escribe una respuesta', 'bg-slate-900 border-2 border-slate-600 text-slate-400'), vcel('Enviar', 'bg-cyan-400 text-slate-900 font-black')),
    { txt: 'Después cada equipo elige sus mejores respuestas y confirma. Cada respuesta válida suma punto.' }
  ],
  precio: [
    { txt: '🛒 El Precio Justo · Ronda 1 de 3', titulo: true },
    vfila(vcel('🥓', 'bg-white text-3xl'), vcel('Jamón Serrano 100 g', 'bg-white text-slate-900 font-black text-sm')),
    vfila(vcel('⏱ 45 s', 'bg-slate-800 text-yellow-300 font-black'), vcel('Tu apuesta', 'bg-slate-800 text-slate-300'), vcel('2,50 €', 'bg-slate-950 border-2 border-cyan-400 text-cyan-300 font-black text-lg')),
    vfila(vcel('Precio real: 2,40 €', 'bg-slate-700 text-white font-bold'), vcel('+10 puntos', 'bg-emerald-600 text-white font-black')),
    { txt: 'Cada uno apuesta en silencio. Gana el más cercano. Mira la clasificación con el botón 🏆.' }
  ]
};

@Component({
  selector: 'app-minijuegos-equipos',
  standalone: true,
  imports: [CommonModule, FormsModule, UbicacionesComponent],
  template: `
    <div class="w-full max-w-3xl mx-auto space-y-4" *ngIf="sala">

      <!-- ===================== ESPERANDO ===================== -->
      <div *ngIf="!est || est.fase === 'esperando'" class="bg-slate-900 p-4 rounded-2xl border border-slate-700 space-y-3">
        <div class="text-sm font-bold text-cyan-300">🧩 Minijuegos por equipos</div>
        <div class="text-xs text-slate-400">
          Cada equipo elige un capitán. Durante su turno, el equipo resuelve todos los puzles que pueda antes de que se acabe el tiempo.
        </div>

        <div *ngFor="let eq of equipos" class="flex items-center justify-between gap-2">
          <span class="text-sm text-white">🛡️ {{ eq.nombre }}</span>
          <select *ngIf="isAdmin" [(ngModel)]="capitanBorrador[eq.id]"
                  class="bg-slate-800 border border-slate-600 rounded-lg px-2 py-1 text-white text-sm">
            <option [ngValue]="undefined" disabled>Elegir capitán</option>
            <option *ngFor="let m of miembros(eq.id)" [ngValue]="m">{{ m }}</option>
          </select>
          <span *ngIf="!isAdmin" class="text-xs text-slate-300">Capitán: {{ est?.capitanes?.[eq.id] || 'pendiente' }}</span>
        </div>

        <div *ngIf="isAdmin" class="space-y-1">
          <button type="button" (click)="juegosAbiertos = !juegosAbiertos" class="w-full flex justify-between items-center text-left">
            <span class="text-sm text-white">🎲 Juegos que pueden salir <span class="text-xs text-slate-400">({{ juegosMarcadosCount }}/{{ juegosHabilitados.length }})</span></span>
            <span class="text-xs text-slate-400">{{ juegosAbiertos ? '▲' : '▼' }}</span>
          </button>
          <ng-container *ngIf="juegosAbiertos">
            <button type="button" (click)="toggleTodosJuegos()" class="text-xs text-cyan-300 hover:text-cyan-200 underline">
              {{ todosHabilitadosMarcados ? 'Deseleccionar todo' : 'Seleccionar todo' }}
            </button>
            <div class="flex flex-col gap-2">
              <ng-container *ngFor="let grupo of gruposJuegos"><button type="button" (click)="toggleGrupo(grupo.id)" class="w-full flex justify-between items-center text-left text-[11px] font-black uppercase tracking-wider text-cyan-300 pt-1"><span>{{ grupo.titulo }} <span class="text-slate-400">({{ contarMarcadosGrupo(grupo) }}/{{ grupo.juegos.length }})</span></span><span class="text-slate-400">{{ gruposAbiertos[grupo.id] ? '▲' : '▼' }}</span></button><div *ngFor="let j of juegosVisibles(grupo)" class="rounded-xl border border-slate-700 bg-slate-950/60 p-2 space-y-2">
                <label class="flex items-center gap-2 text-sm font-semibold text-slate-100 cursor-pointer">
                  <input type="checkbox" [(ngModel)]="juegosMarcados[j]" [disabled]="juegosEnDesarrollo.includes(j)" class="accent-cyan-500 w-4 h-4 disabled:opacity-40" />
                  {{ nombreMinijuego[j] }}<span *ngIf="juegosEnDesarrollo.includes(j)" class="text-[10px] font-normal text-slate-500">(en desarrollo)</span>
                </label>

                <div *ngIf="juegosMarcados[j] && j === 'mapa'" class="pl-6">
                  <label class="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" [(ngModel)]="mostrarMetaBorrador" class="accent-cyan-500" />🗺️ En el mapa, los ayudantes ven la S y la G</label>
                </div>

                <div *ngIf="juegosMarcados[j] && j === 'simon'" class="pl-6">
                  <label class="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" [(ngModel)]="penalizacionSimonBorrador" class="accent-cyan-500" />Restar 5 segundos por error</label>
                </div>

                <div *ngIf="juegosMarcados[j] && j === 'palabras'" class="pl-6 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <label class="flex flex-col gap-1 text-slate-300">Rondas internas
                    <select [(ngModel)]="rondasPalabrasBorrador" class="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-white"><option [ngValue]="1">1</option><option [ngValue]="2">2</option><option [ngValue]="3">3</option><option [ngValue]="4">4</option><option [ngValue]="5">5</option></select>
                  </label>
                  <label class="flex flex-col gap-1 text-slate-300">Letras
                    <select [(ngModel)]="numLetrasPalabrasBorrador" class="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-white"><option [ngValue]="8">8</option><option [ngValue]="10">10</option><option [ngValue]="12">12</option></select>
                  </label>
                  <label class="flex flex-col gap-1 text-slate-300">Tiempo por ronda
                    <select [(ngModel)]="tiempoPalabrasBorrador" class="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-white"><option [ngValue]="30">30 s</option><option [ngValue]="45">45 s</option><option [ngValue]="60">60 s</option><option [ngValue]="90">90 s</option></select>
                  </label>
                  <label class="flex flex-col gap-1 text-slate-300">Dificultad
                    <select [(ngModel)]="dificultadPalabrasBorrador" class="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-white"><option value="facil">Fácil</option><option value="media">Media</option><option value="dificil">Difícil</option></select>
                  </label>
                </div>

                <div *ngIf="juegosMarcados[j] && j === 'subasta'" class="pl-6 grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                  <label class="flex flex-col gap-1 text-slate-300">Rondas internas
                    <select [(ngModel)]="rondasSubastaBorrador" class="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-white"><option [ngValue]="1">1</option><option [ngValue]="2">2</option><option [ngValue]="3">3</option><option [ngValue]="4">4</option><option [ngValue]="5">5</option></select>
                  </label>
                  <label class="flex flex-col gap-1 text-slate-300">Tiempo por ronda
                    <select [(ngModel)]="tiempoSubastaBorrador" class="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-white"><option [ngValue]="30">30 s</option><option [ngValue]="45">45 s</option><option [ngValue]="60">60 s</option><option [ngValue]="90">90 s</option></select>
                  </label>
                  <label class="flex flex-col gap-1 text-slate-300">Dificultad
                    <select [(ngModel)]="dificultadSubastaBorrador" class="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-white"><option value="facil">Fácil</option><option value="media">Media</option><option value="dificil">Difícil</option></select>
                  </label>
                </div>

                <div *ngIf="juegosMarcados[j] && j === 'linea'" class="pl-6 grid grid-cols-2 gap-2 text-xs">
                  <label class="flex flex-col gap-1 text-slate-300">Desde
                    <input type="number" [max]="anioHastaLineaBorrador" [(ngModel)]="anioDesdeLineaBorrador" class="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-white" />
                  </label>
                  <label class="flex flex-col gap-1 text-slate-300">Hasta
                    <input type="number" [min]="anioDesdeLineaBorrador" [max]="anioActualLinea" [(ngModel)]="anioHastaLineaBorrador" class="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-white" />
                  </label>
                </div>

                <div *ngIf="juegosMarcados[j] && j === 'vof'" class="pl-6 grid grid-cols-2 gap-2 text-xs">
                  <label class="flex flex-col gap-1 text-slate-300">Rondas internas
                    <select [(ngModel)]="rondasVofBorrador" class="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-white"><option [ngValue]="1">1</option><option [ngValue]="2">2</option><option [ngValue]="3">3</option><option [ngValue]="4">4</option><option [ngValue]="5">5</option></select>
                  </label>
                </div>

                <div *ngIf="juegosMarcados[j] && j === 'ubicaciones'" class="pl-6 grid grid-cols-2 gap-2 text-xs">
                  <label class="flex flex-col gap-1 text-slate-300">Rondas internas
                    <select [(ngModel)]="ubicacionesRondasBorrador" class="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-white"><option [ngValue]="1">1</option><option [ngValue]="2">2</option><option [ngValue]="3">3</option><option [ngValue]="4">4</option><option [ngValue]="5">5</option></select>
                  </label>
                </div>

                <div *ngIf="juegosMarcados[j] && j === 'precio'" class="pl-6 grid grid-cols-2 gap-2 text-xs">
                  <label class="flex flex-col gap-1 text-slate-300">Rondas internas
                    <select [(ngModel)]="rondasPrecioBorrador" class="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-white"><option [ngValue]="1">1</option><option [ngValue]="2">2</option><option [ngValue]="3">3</option><option [ngValue]="4">4</option><option [ngValue]="5">5</option></select>
                  </label>
                  <label class="flex flex-col gap-1 text-slate-300">Tiempo por ronda
                    <select [(ngModel)]="tiempoPrecioBorrador" class="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-white"><option [ngValue]="30">30 s</option><option [ngValue]="45">45 s</option><option [ngValue]="60">60 s</option><option [ngValue]="90">90 s</option></select>
                  </label>
                </div>
              </div>
              </ng-container>
            </div>
            <div class="text-[11px] text-slate-500">Con 5 o más marcados no se repite ninguno. Con menos, alguno se repetirá.</div>
          </ng-container>
        </div>

        <div *ngIf="isAdmin" class="flex items-center justify-between gap-2">
          <span class="text-sm text-white">⏱️ Segundos por turno</span>
          <input type="number" min="15" max="300" [(ngModel)]="segundosBorrador"
                 class="w-24 bg-slate-800 border border-slate-600 rounded-lg px-2 py-1 text-white text-sm text-center" />
        </div>
        <div *ngIf="isAdmin" class="flex items-center justify-between gap-2">
          <span class="text-sm text-white">🔁 Rondas del minijuego</span>
          <input type="number" min="1" max="20" [ngModel]="rondasMinijuegos" (ngModelChange)="rondasMinijuegosBorrador = $event"
                 class="w-24 bg-slate-800 border border-slate-600 rounded-lg px-2 py-1 text-white text-sm text-center" />
        </div>

        <div *ngIf="isAdmin" class="text-center">
          <button (click)="iniciar()"
                  class="bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black px-5 py-2 rounded-xl uppercase text-xs tracking-wide">
            ▶ Empezar
          </button>
        </div>
        <div *ngIf="!isAdmin" class="text-center text-xs text-slate-500">Esperando a que el admin empiece la partida.</div>
        <div *ngIf="error" class="p-2 bg-rose-900/30 border border-rose-600 rounded-lg text-rose-300 text-xs text-center">⚠️ {{ error }}</div>
      </div>

      <!-- ===================== JUGANDO ===================== -->
      <div *ngIf="est && est.fase === 'jugando' && est.turno && !est.turno.iniciado" class="bg-slate-900 p-5 rounded-2xl border-2 border-cyan-500 space-y-4">
        <div class="text-center space-y-1">
          <div class="text-xs uppercase text-slate-400 tracking-wider">Siguiente turno</div>
          <div class="text-xl font-black text-white">🛡️ {{ est.turno.equipoId === 'todos' ? 'Todos los equipos' : nombreEquipo(est.turno.equipoId) }}</div>
          <div class="text-sm text-cyan-300">🧩 {{ nombreMinijuego[est.turno.tipo] }}</div>
        </div>
        <div class="text-sm text-slate-200">{{ instruccionActual.resumen }}</div>
        <div class="text-xs text-slate-300 bg-slate-800 rounded-lg p-3">{{ instruccionActual.ejemplo }}</div>
        <div *ngIf="instruccionActual.unica" class="bg-slate-950 border border-cyan-500/40 rounded-2xl p-4 space-y-3">
          <div class="text-[10px] uppercase tracking-[0.3em] text-cyan-300 text-center">🖥️ Lo que veis todos</div>
          <ng-container *ngFor="let f of instruccionActual.capitan">
            <div *ngIf="f.celdas; else txtUnica" class="flex flex-wrap justify-center gap-2">
              <div *ngFor="let c of f.celdas" class="min-w-[3rem] px-3 h-14 rounded-xl flex items-center justify-center text-base shadow" [ngClass]="c.c">{{ c.t }}</div>
            </div>
            <ng-template #txtUnica><div class="text-center" [ngClass]="f.titulo ? 'text-sm font-black text-cyan-300 uppercase tracking-widest' : 'text-xs text-slate-400'">{{ f.txt }}</div></ng-template>
          </ng-container>
        </div>
        <div *ngIf="!instruccionActual.unica" class="grid grid-cols-1 gap-2">
          <div class="bg-slate-950 border border-amber-500/40 rounded-lg p-3 space-y-2">
            <div class="text-[10px] uppercase tracking-wider text-amber-300">👑 Lo que ve el capitán</div>
            <ng-container *ngFor="let f of instruccionActual.capitan">
              <div *ngIf="f.celdas; else txtCap" class="flex flex-wrap justify-center gap-1">
                <div *ngFor="let c of f.celdas" class="min-w-[2.25rem] px-1 h-9 rounded-md flex items-center justify-center text-xs" [ngClass]="c.c">{{ c.t }}</div>
              </div>
              <ng-template #txtCap><div class="text-xs text-slate-300 text-center">{{ f.txt }}</div></ng-template>
            </ng-container>
          </div>
          <div class="bg-slate-950 border border-cyan-500/40 rounded-lg p-3 space-y-2">
            <div class="text-[10px] uppercase tracking-wider text-cyan-300">👥 Lo que ve el equipo</div>
            <ng-container *ngFor="let f of instruccionActual.ayudante">
              <div *ngIf="f.celdas; else txtAyu" class="flex flex-wrap justify-center gap-1">
                <div *ngFor="let c of f.celdas" class="min-w-[2.25rem] px-1 h-9 rounded-md flex items-center justify-center text-xs" [ngClass]="c.c">{{ c.t }}</div>
              </div>
              <ng-template #txtAyu><div class="text-xs text-slate-300 text-center">{{ f.txt }}</div></ng-template>
            </ng-container>
          </div>
        </div>
        <div class="text-xs text-slate-400 text-center">{{ (est.turno?.tipo === 'linea' || est.turno?.tipo === 'ranking') ? '⏱️ Sin tiempo: el equipo resuelve sus etapas a su ritmo.' : '⏱️ ' + est.tiempoTurnoSeg + ' segundos. El reloj empieza cuando el capitán pulse Empezar.' }}</div>
        <div *ngIf="puedeEmpezar()" class="text-center">
          <button (click)="empezarTurno()"
                  class="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black px-6 py-3 rounded-xl uppercase text-sm tracking-wide">
            ▶ Empezar turno
          </button>
        </div>
        <div *ngIf="!puedeEmpezar() && enEquipoActivo" class="text-center text-sm text-amber-300 animate-pulse">
          ⏳ Esperad a que el capitán dé la salida cuando estéis listos.
        </div>
        <div *ngIf="!enEquipoActivo && miEquipoId" class="text-center text-sm text-slate-400">
          👀 Observas el turno del otro equipo. Empezará cuando su capitán lo indique.
        </div>
        <div *ngIf="error" class="p-2 bg-rose-900/30 border border-rose-600 rounded-lg text-rose-300 text-xs text-center">⚠️ {{ error }}</div>
      </div>

      <ng-container *ngIf="est && est.fase === 'jugando' && est.turno?.iniciado && est.turno as t">
        <div class="bg-slate-900 p-3 rounded-2xl border border-slate-700 flex flex-wrap justify-between gap-2 text-xs">
          <span class="font-bold text-cyan-300">Ronda {{ est.ronda }} de {{ est.totalRondas }}</span>
          <span class="text-slate-300">{{ nombreMinijuego[t.tipo] }} · nivel {{ t.nivel }}</span>
          <span class="font-mono" [class.text-rose-400]="t.tipo === 'palabras' ? palabrasSegundos <= 10 : (t.tipo === 'subasta' ? subastaSegundos <= 10 : (t.tipo === 'precio' ? precioSegundos <= 10 : segundosRestantes <= 10))">⏱️ {{ formatear(t.tipo === 'palabras' ? palabrasSegundos : (t.tipo === 'subasta' ? subastaSegundos : (t.tipo === 'precio' ? precioSegundos : segundosRestantes))) }}</span>
        </div>

        <div class="bg-slate-900 p-4 rounded-2xl border-2 text-center space-y-1"
             [class.border-sky-500]="esEquipoUno(t.equipoId)" [class.border-rose-500]="!esEquipoUno(t.equipoId)">
          <div class="text-xs uppercase text-slate-400 tracking-wider">Turno de</div>
          <div class="text-xl font-black text-white">🛡️ {{ nombreEquipo(t.equipoId) }}</div>
          <div class="text-xs text-slate-400">
            Capitán: {{ est.capitanes[t.equipoId] }} · Aciertos: <span class="text-emerald-300 font-bold">{{ t.aciertos }}</span> · Errores: {{ t.errores }}
          </div>
        </div>

        <!-- Panel: lo ve el capitán activo y el equipo que observa -->
        <div *ngIf="(puedeVerPanel() || t.tipo === 'palabra' || t.tipo === 'linea' || t.tipo === 'ranking' || t.tipo === 'dibujo' || t.tipo === 'mimica' || t.tipo === 'vof' || t.tipo === 'ubicaciones') && !(esCapitan && t.tipo === 'palabra')" class="bg-slate-900 p-4 rounded-2xl border border-slate-700 space-y-3">
          <div class="text-xs uppercase text-slate-400 tracking-wider">Panel</div>
          <ng-container [ngSwitch]="t.tipo">
            <div *ngSwitchCase="'dibujo'" class="space-y-3">
              <div *ngIf="!dibValidando" class="text-center text-base font-black text-amber-300">Categoría: {{ dibPanel?.categoria }}</div>
              <div *ngIf="esCapitan && !dibValidando" class="text-center bg-amber-400 text-slate-950 font-black text-2xl rounded-xl py-3 px-2 shadow-lg">{{ dibPanel?.texto }}</div>
              <svg *ngIf="!dibValidando" viewBox="0 0 400 500" class="w-full h-auto bg-white rounded-xl touch-none" [class.cursor-crosshair]="esCapitan && !dibValidando" (pointerdown)="dibInicio($event)" (pointermove)="dibMover($event)" (pointerup)="dibFin()" (pointercancel)="dibFin()">
                <polyline *ngFor="let tr of dibTrazos" [attr.points]="tr.p" [attr.stroke]="tr.c" [attr.stroke-width]="tr.g" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
                <polyline *ngIf="dibActual.length > 1" [attr.points]="dibActualStr" [attr.stroke]="dibColor" [attr.stroke-width]="dibGrosor" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
              <button *ngIf="esCapitan && !dibValidando" (click)="dibAbrirAmpliado()" class="w-full bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black py-2.5 rounded-lg text-sm flex items-center justify-center gap-2">🖌️ Dibujar en pantalla completa</button>
              <ng-container *ngIf="comprobarAperturaDibujo()"></ng-container>
              <div *ngIf="dibAmpliado && esCapitan && !dibValidando" class="fixed inset-0 z-[70] bg-slate-900 flex flex-col p-3 gap-3 overflow-auto">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-3"><span class="text-sm font-black text-amber-300">Categoría: {{ dibPanel?.categoria }}</span><span class="font-mono text-sm font-black" [class.text-cyan-300]="segundosRestantes > 10" [class.text-rose-400]="segundosRestantes <= 10">⏱️ {{ formatear(segundosRestantes) }}</span></div>
                  <button (click)="dibCerrarAmpliado()" class="bg-slate-800 border border-slate-500 text-slate-200 font-bold px-3 py-2 rounded-lg text-xs">✕ Cerrar</button>
                </div>
                <div class="text-center bg-amber-400 text-slate-950 font-black text-lg rounded-xl py-2 px-2 shadow-lg">{{ dibPanel?.texto }}</div>
                <div class="space-y-2">
                  <div class="flex items-center gap-2">
                    <span class="text-xs text-slate-400 w-14">Color</span>
                    <button *ngFor="let c of dibPaleta" (click)="dibElegirColor(c)" [style.background]="c" [class.ring-4]="dibColor === c" class="w-8 h-8 rounded-full border-2 border-white ring-cyan-400"></button>
                    <button type="button" (click)="dibActivarBucket()" [class.ring-4]="dibModoBucket" class="px-2 py-1 rounded-lg bg-slate-700 border border-slate-500 text-white text-xs font-bold ring-cyan-400" title="Bote de pintura (bucket fill)">🪣</button>
                    <button type="button" (click)="dibGrosorAbierto = !dibGrosorAbierto" class="ml-auto flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-700 border border-slate-500 text-white text-xs" title="Cambiar grosor del pincel">
                      <span class="rounded-full bg-white inline-block" [style.width.px]="dibGrosor" [style.height.px]="dibGrosor"></span>
                      {{ dibGrosorAbierto ? '▲' : '▼' }}
                    </button>
                  </div>
                  <div *ngIf="dibGrosorAbierto" class="flex items-center gap-2 flex-wrap justify-end">
                    <button *ngFor="let g of dibGrosores" (click)="dibElegirGrosor(g); dibGrosorAbierto = false" [class.ring-4]="dibGrosor === g" class="w-9 h-9 rounded-full bg-slate-700 border-2 border-white ring-cyan-400 flex items-center justify-center">
                      <span class="rounded-full bg-white" [style.width.px]="g" [style.height.px]="g"></span>
                    </button>
                  </div>
                </div>
                <div class="grid grid-cols-3 gap-2">
                  <button (click)="dibLimpiar()" class="bg-slate-700 text-white font-black py-2 rounded-lg text-xs">🧹 Borrar</button>
                  <button (click)="dibDeshacer()" class="bg-slate-700 text-white font-black py-2 rounded-lg text-xs">↶ Deshacer</button>
                  <button *ngIf="!dibValidando" (click)="dibAcierto()" class="bg-emerald-500 text-slate-950 font-black py-2 rounded-lg text-xs">Siguiente →</button>
                </div>
                <svg viewBox="0 0 400 500" class="w-full h-auto bg-white rounded-xl touch-none" [class.cursor-crosshair]="esCapitan" (pointerdown)="dibInicio($event)" (pointermove)="dibMover($event)" (pointerup)="dibFin()" (pointercancel)="dibFin()">
                  <polyline *ngFor="let tr of dibTrazos" [attr.points]="tr.p" [attr.stroke]="tr.c" [attr.stroke-width]="tr.g" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
                  <polyline *ngIf="dibActual.length > 1" [attr.points]="dibActualStr" [attr.stroke]="dibColor" [attr.stroke-width]="dibGrosor" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
              </div>
              <div *ngIf="esCapitan && !dibValidando" class="grid grid-cols-2 gap-2">
                <button (click)="dibLimpiar()" class="bg-slate-700 text-white font-black py-2 rounded-lg text-xs">🧹 Borrar dibujo</button>
                <button (click)="dibAcierto()" class="bg-emerald-500 text-slate-950 font-black py-2 rounded-lg text-xs">Siguiente →</button>
              </div>
              <div *ngIf="isAdmin && !dibValidando" class="flex gap-2">
                <button (click)="dibTerminarTiempoAdmin()" class="flex-1 bg-rose-600 text-white font-black py-2 rounded-lg text-xs">⏹ Terminar turno (admin)</button>
              </div>
              <div *ngIf="dibValidando" class="bg-slate-950 border border-slate-700 rounded-xl p-3 space-y-2">
                <div class="text-xs text-slate-300 text-center">{{ dibPuedeValidar ? 'Valida: marca solo los aciertos que el equipo hizo de verdad.' : 'El capitán del otro equipo está validando los aciertos.' }}</div>
                <div class="text-xs text-center font-black text-emerald-300">Se sumarán {{ dibPuntosAValidar }} acierto(s) = {{ dibPuntosAValidar }} punto(s)</div>
                <label *ngFor="let r of dibReclamadas; let i = index" class="flex items-center gap-2 text-sm text-white">
                  <input type="checkbox" [disabled]="!dibPuedeValidar" [checked]="r.valida ?? r.acertada" (change)="dibMarcar(i, $any($event.target).checked)" />
                  {{ r.texto }} <span class="text-xs text-amber-300">({{ r.categoria }})</span> <span class="text-xs" [class.text-emerald-400]="r.acertada" [class.text-slate-500]="!r.acertada">{{ r.acertada ? 'adivinada' : 'no adivinada' }}</span>
                </label>
                <button *ngIf="dibPuedeValidar" [disabled]="!dibConfirmarListo" (click)="dibConfirmarValidacion()" class="w-full bg-emerald-500 disabled:bg-slate-700 disabled:text-slate-400 text-slate-950 font-black py-2 rounded-lg text-xs">{{ dibConfirmarListo ? 'Confirmar validación' : 'Espera un momento para validar…' }}</button>
              </div>
              <div class="text-xs text-slate-300 text-center">Cada Siguiente cuenta como acierto. El rival desmarca los que no sean válidos. Cada válido suma 1 punto.</div>
            </div>

            <div *ngSwitchCase="'mimica'" class="space-y-3">
              <div *ngIf="!dibValidando" class="text-center text-base font-black text-amber-300">Categoría: {{ dibPanel?.categoria }}</div>
              <div *ngIf="esCapitan && !dibValidando" class="text-center bg-amber-400 text-slate-950 font-black text-4xl sm:text-5xl rounded-2xl py-6 px-3 shadow-2xl ring-4 ring-amber-300">{{ dibPanel?.texto }}</div>
              <div *ngIf="esCapitan && !dibValidando" class="text-center text-xs text-slate-300">Haz mímica: nada de hablar ni de señalar objetos.</div>
              <div *ngIf="!esCapitan && !dibValidando" class="text-center text-sm text-slate-300">Observa al capitán y adivina la frase.</div>
              <div *ngIf="esCapitan && !dibValidando" class="grid grid-cols-1 gap-2">
                <button (click)="dibAcierto()" class="bg-emerald-500 text-slate-950 font-black py-2 rounded-lg text-xs">Siguiente →</button>
              </div>
              <div *ngIf="isAdmin && !dibValidando" class="flex gap-2">
                <button (click)="dibTerminarTiempoAdmin()" class="flex-1 bg-rose-600 text-white font-black py-2 rounded-lg text-xs">⏹ Terminar turno (admin)</button>
              </div>
              <div *ngIf="dibValidando" class="bg-slate-950 border border-slate-700 rounded-xl p-3 space-y-2">
                <div class="text-xs text-slate-300 text-center">{{ dibPuedeValidar ? 'Valida: marca solo los aciertos que el equipo hizo de verdad.' : 'El capitán del otro equipo está validando los aciertos.' }}</div>
                <div class="text-xs text-center font-black text-emerald-300">Se sumarán {{ dibPuntosAValidar }} acierto(s) = {{ dibPuntosAValidar }} punto(s)</div>
                <label *ngFor="let r of dibReclamadas; let i = index" class="flex items-center gap-2 text-sm text-white">
                  <input type="checkbox" [disabled]="!dibPuedeValidar" [checked]="r.valida ?? r.acertada" (change)="dibMarcar(i, $any($event.target).checked)" />
                  {{ r.texto }} <span class="text-xs text-amber-300">({{ r.categoria }})</span> <span class="text-xs" [class.text-emerald-400]="r.acertada" [class.text-slate-500]="!r.acertada">{{ r.acertada ? 'adivinada' : 'no adivinada' }}</span>
                </label>
                <button *ngIf="dibPuedeValidar" [disabled]="!dibConfirmarListo" (click)="dibConfirmarValidacion()" class="w-full bg-emerald-500 disabled:bg-slate-700 disabled:text-slate-400 text-slate-950 font-black py-2 rounded-lg text-xs">{{ dibConfirmarListo ? 'Confirmar validación' : 'Espera un momento para validar…' }}</button>
              </div>
              <div class="text-xs text-slate-300 text-center">Cada Siguiente cuenta como acierto. El rival desmarca los que no sean válidos. Cada válido suma 1 punto.</div>
            </div>

            <div *ngSwitchCase="'vof'" class="space-y-3">
              <div class="text-center text-base font-black text-amber-300">Categoría: {{ vofPanel?.categoria }}</div>
              <div class="text-center text-xs text-slate-300">Minironda {{ est?.turno?.interna }} de {{ est?.turno?.internas }}</div>
              <div class="text-center bg-slate-950 border-2 border-cyan-400 text-white font-black text-lg sm:text-xl rounded-2xl py-5 px-3">{{ vofPanel?.afirmacion }}</div>
              <div *ngIf="!vofResuelto" class="text-center text-xs text-slate-300">{{ esCapitan ? 'Tu equipo debate. Tú decides: ¿verdadero o falso?' : 'Debatid en voz alta. El capitán decide.' }}</div>
              <div *ngIf="esCapitan && !vofResuelto && est?.turno?.iniciado" class="grid grid-cols-2 gap-2">
                <button (click)="responderVof(true)" class="bg-emerald-500 text-slate-950 font-black py-3 rounded-xl">✅ Verdadero</button>
                <button (click)="responderVof(false)" class="bg-rose-500 text-slate-950 font-black py-3 rounded-xl">❌ Falso</button>
              </div>
              <div *ngIf="vofResuelto" class="text-center space-y-2 bg-slate-950 border border-slate-700 rounded-xl p-3">
                <div class="text-lg font-black" [class.text-emerald-300]="vofAcerto" [class.text-rose-400]="!vofAcerto">{{ vofAcerto ? '✅ Acierto: +1 punto' : '❌ Fallo' }}</div>
                <div class="text-sm text-white">La respuesta es: <strong>{{ vofPanel?.respuesta ? 'Verdadero' : 'Falso' }}</strong></div>
                <div class="text-xs text-slate-300">{{ vofPanel?.explicacion }}</div>
              </div>
              <button *ngIf="vofResuelto && esCapitan" (click)="siguienteVof()" class="w-full bg-amber-500 hover:bg-amber-400 text-slate-950 font-black py-2 rounded-lg text-xs">Siguiente →</button>
              <button *ngIf="isAdmin" (click)="siguienteVof()" class="w-full bg-rose-600 text-white font-black py-2 rounded-lg text-xs">{{ vofResuelto ? 'Pasar (admin)' : 'Saltar sin puntuar (admin)' }}</button>
              <div class="text-xs text-slate-300 text-center">Cada equipo responde una afirmación por minironda. Cada acierto suma 1 punto.</div>
            </div>

            <div *ngSwitchCase="'linea'" class="space-y-3">
              <div class="text-xs text-slate-400 text-center">{{ esCapitan ? 'Eres el capitán: ordena los eventos de más antiguo (arriba) a más reciente (abajo).' : 'Todos veis los eventos. El capitán los ordena: podéis dar pistas.' }}</div>
              <div *ngFor="let it of lineaItems; let i = index; trackBy: trackLinea" [attr.data-idx]="i" class="flex items-center gap-2 bg-slate-950 border-2 rounded-xl p-2 relative" [ngClass]="lineaClase(i)" [style.transform]="rowTransform(i)" [style.transition]="transicionFila(i)" [class.shadow-2xl]="esArrastrado(i)" [class.ring-2]="esArrastrado(i)" [class.ring-cyan-400]="esArrastrado(i)" [style.z-index]="esArrastrado(i) ? 20 : null">
                <span class="w-7 text-center font-black text-slate-400">{{ i + 1 }}</span>
                <div class="flex-1 min-w-0">
                  <div class="text-sm font-bold text-white">{{ it.evento }}</div>
                  <div class="text-[11px] text-amber-300/80">💡 {{ it.pista }}</div>
                </div>
                <div *ngIf="esCapitan && !lineaResuelto" (pointerdown)="iniciarArrastre($event, i)" (pointermove)="moverArrastre($event)" (pointerup)="soltarArrastre()" (pointercancel)="soltarArrastre()" class="touch-none select-none cursor-grab active:cursor-grabbing text-slate-400 text-xl px-3 py-2">⋮⋮</div>
              </div>
              <div *ngIf="esCapitan && !lineaResuelto" class="flex gap-2">
                <button (click)="resolverLinea()" class="flex-1 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black py-2 rounded-lg text-xs">✔ Resolver etapa</button>
              </div>
              <div *ngIf="lineaResuelto" class="text-center text-sm font-black text-emerald-300">+{{ lineaAciertosEtapa }} puntos en esta etapa ({{ lineaAciertosEtapa }} de {{ lineaItems.length }} bien colocados)</div>
              <div *ngIf="esCapitan && lineaResuelto" class="flex gap-2">
                <button (click)="avanzarLinea()" class="flex-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black py-2 rounded-lg text-xs">{{ lineaNivel >= 3 ? 'Terminar turno' : 'Siguiente etapa' }}</button>
              </div>
              <div *ngIf="isAdmin" class="flex gap-2 pt-1 border-t border-slate-700">
                <button (click)="terminarTurnoLinea()" class="flex-1 bg-rose-600 hover:bg-rose-500 text-white font-black py-2 rounded-lg text-xs">⏹ Terminar turno (admin)</button>
              </div>
              <div class="text-xs text-slate-300 text-center">Etapa {{ lineaNivel }} de 3 · {{ lineaItems.length }} eventos</div>
            </div>

            <div *ngSwitchCase="'ranking'" class="space-y-3">
              <div class="text-xs text-slate-400 text-center">{{ esCapitan ? 'Eres el capitán: coloca los elementos según lo que debata tu equipo en voz alta.' : 'Todos veis los elementos. Debatid en voz alta: el capitán los coloca y resuelve la etapa.' }}</div>
              <div class="text-xs text-cyan-300 text-center font-bold">{{ rankingTema }}</div>
              <div *ngFor="let it of rankingItems; let i = index; trackBy: trackLinea" [attr.data-idx]="i" class="flex items-center gap-2 bg-slate-950 border-2 rounded-xl p-2 relative" [ngClass]="rankingClase(i)" [style.transform]="rowTransform(i)" [style.transition]="transicionFila(i)" [class.shadow-2xl]="esArrastrado(i)" [class.ring-2]="esArrastrado(i)" [class.ring-cyan-400]="esArrastrado(i)" [style.z-index]="esArrastrado(i) ? 20 : null">
                <span class="w-7 text-center font-black text-slate-400">{{ i + 1 }}</span>
                <div class="flex-1 min-w-0">
                  <div class="text-sm font-bold text-white">{{ it.nombre }}</div>
                  <div *ngIf="!rankingResuelto" class="text-[11px] text-amber-300/80">💡 {{ it.pista }}</div>
                  <div *ngIf="rankingResuelto" class="text-[11px] font-bold text-cyan-300">Puesto correcto: {{ rankingPuestoReal(it) }}º</div>
                </div>
                <div *ngIf="puedeOrdenarRanking && !rankingResuelto" (pointerdown)="iniciarArrastre($event, i)" (pointermove)="moverArrastre($event)" (pointerup)="soltarArrastre()" (pointercancel)="soltarArrastre()" class="touch-none select-none cursor-grab active:cursor-grabbing text-slate-400 text-xl px-3 py-2">⋮⋮</div>
              </div>
              <div *ngIf="puedeOrdenarRanking && !rankingResuelto" class="flex gap-2">
                <button (click)="resolverRanking()" class="flex-1 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black py-2 rounded-lg text-xs">✔ Resolver etapa</button>
              </div>
              <div *ngIf="rankingResuelto" class="text-center text-sm font-black text-emerald-300">+{{ rankingAciertosEtapa }} puntos en esta etapa ({{ rankingAciertosEtapa }} de {{ rankingItems.length }} bien colocados)</div>
              <div *ngIf="rankingResuelto && puedeOrdenarRanking" class="flex gap-2">
                <button (click)="avanzarRanking()" class="flex-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black py-2 rounded-lg text-xs">{{ rankingNivel >= 3 ? 'Terminar turno' : 'Siguiente etapa' }}</button>
              </div>
              <div *ngIf="isAdmin" class="flex gap-2 pt-1 border-t border-slate-700">
                <button (click)="terminarTurnoRanking()" class="flex-1 bg-rose-600 hover:bg-rose-500 text-white font-black py-2 rounded-lg text-xs">⏹ Terminar turno (admin)</button>
              </div>
              <div class="text-xs text-slate-300 text-center">Etapa {{ rankingNivel }} de 3 · {{ rankingItems.length }} elementos</div>
            </div>

            <div *ngSwitchCase="'secuencia'" class="space-y-3">
              <div class="text-xs text-slate-400 text-center">Memoriza el orden y pide a tu equipo el valor de cada símbolo.</div>
              <div class="flex flex-wrap justify-center gap-2">
                <div *ngFor="let s of t.panel.secuencia; let i = index" class="flex flex-col items-center gap-1">
                  <div class="w-14 h-14 rounded-2xl bg-gradient-to-br from-slate-700 to-slate-900 border border-cyan-500/40 shadow-[0_0_14px_rgba(34,211,238,0.2)] flex items-center justify-center text-2xl text-white" style="font-variant-emoji: text">{{ s }}</div>
                  <span class="text-[10px] text-slate-500">{{ i + 1 }}</span>
                </div>
              </div>
            </div>
            <div *ngSwitchCase="'cableado'" class="space-y-3">
              <div class="rounded-2xl border border-rose-500/40 bg-rose-950/20 px-4 py-3 text-center"><div class="text-[10px] uppercase tracking-[0.3em] text-rose-300/80">Regla</div><div class="text-base font-black text-white mt-1">{{ t.panel.regla }}</div></div>
              <div class="text-xs text-slate-400 text-center">Pregunta a tu equipo qué cable cumple la regla. Toca el que te digan.</div>
              <div class="flex items-end justify-center gap-2 sm:gap-3 py-2 flex-wrap">
                <button *ngFor="let c of t.panel.cables" (click)="cortar(c.n)" [disabled]="!esCapitan"
                        class="flex flex-col items-center gap-2 group disabled:cursor-default">
                  <span class="w-4 sm:w-5 h-40 sm:h-48 rounded-full shadow-lg transition group-enabled:group-hover:scale-y-105 group-enabled:group-hover:brightness-125" [ngClass]="colorCable(c.color)"></span>
                  <span class="w-8 h-8 rounded-full bg-slate-900 border-2 border-slate-500 flex items-center justify-center text-sm font-black text-white">{{ c.n }}</span>
                </button>
              </div>
            </div>
            <div *ngSwitchCase="'mapa'" class="space-y-3 flex flex-col items-center">
              <div class="text-xs text-slate-400">
                Llega desde <b>S</b> hasta <b>G</b>. Usa las flechas para marcar el camino. Tu equipo te dirá dónde hay muros.
              </div>
              <div class="grid gap-1.5 mx-auto w-full max-w-xs p-3 rounded-2xl bg-slate-950/80 border border-slate-700 shadow-[inset_0_0_20px_rgba(0,0,0,0.6)]" [style.grid-template-columns]="'repeat(' + t.panel.tamano + ', minmax(0, 1fr))'">
                <div *ngFor="let c of celdasMapa" class="aspect-square w-full rounded-xl border flex items-center justify-center text-base font-black transition-all duration-200" [ngClass]="c.clase">
                  {{ c.texto }}
                </div>
              </div>
              <div *ngIf="esCapitan" class="flex flex-col items-center gap-1">
                <button (click)="mover('U')" class="group w-14 h-12 rounded-2xl bg-gradient-to-b from-slate-700 to-slate-800 border border-slate-500 shadow-lg text-cyan-300 text-xl font-black hover:brightness-125 active:scale-95 transition">↑</button>
                <div class="flex gap-1">
                  <button (click)="mover('L')" class="w-14 h-12 rounded-2xl bg-gradient-to-b from-slate-700 to-slate-800 border border-slate-500 shadow-lg text-cyan-300 text-xl font-black hover:brightness-125 active:scale-95 transition">←</button>
                  <button (click)="mover('D')" class="w-14 h-12 rounded-2xl bg-gradient-to-b from-slate-700 to-slate-800 border border-slate-500 shadow-lg text-cyan-300 text-xl font-black hover:brightness-125 active:scale-95 transition">↓</button>
                  <button (click)="mover('R')" class="w-14 h-12 rounded-2xl bg-gradient-to-b from-slate-700 to-slate-800 border border-slate-500 shadow-lg text-cyan-300 text-xl font-black hover:brightness-125 active:scale-95 transition">→</button>
                </div>
                <button (click)="deshacer()" class="text-xs text-slate-400 hover:text-slate-200 mt-1">↩️ Deshacer último paso</button>
              </div>
            </div>
            <div *ngSwitchCase="'codigo'" class="text-sm text-slate-200">Introduce el código de {{ t.panel.longitud }} dígitos.</div>
            <div *ngSwitchCase="'ecuacion'" class="flex items-center justify-center gap-3 text-3xl font-black">
              <span class="px-4 py-2 rounded-xl bg-slate-800 border-2 border-slate-600">{{ t.panel.ecuacion[0] }}</span>
              <span class="px-4 py-2 rounded-xl bg-cyan-700 border-2 border-cyan-400">{{ t.panel.ecuacion[1] }}</span>
              <span class="px-4 py-2 rounded-xl bg-slate-800 border-2 border-slate-600">{{ t.panel.ecuacion[2] }}</span>
              <span class="text-slate-400">= ?</span>
            </div>
            <div *ngSwitchCase="'palabra'" class="space-y-2">
              <div class="text-xs text-slate-400">Ordena estas letras para formar una palabra:</div>
              <div class="flex justify-center gap-1 flex-wrap"><span *ngFor="let s of slotsVista" class="w-8 h-9 rounded-lg border-2 flex items-center justify-center font-black" [ngClass]="s.ok ? 'border-emerald-400 bg-emerald-600 text-white animate-bounce' : (palabraFalloActivo ? 'border-rose-500 bg-rose-950/60 text-rose-300 animate-pulse' : (s.fijada ? 'border-amber-400 bg-amber-900/40 text-amber-200' : 'border-slate-600 text-slate-500'))">{{ s.letra || '_' }}</span></div>
              <div class="flex flex-wrap justify-center gap-2">
                <span *ngFor="let l of t.panel.letras; let i = index" class="w-10 h-10 rounded-lg bg-slate-800 border-2 border-cyan-500 flex items-center justify-center font-black text-lg" [class.opacity-30]="escrituraPal.includes(i) || reservadasPal.has(i)">{{ l }}</span>
              </div>
            </div>
            <div *ngSwitchCase="'carrera'" class="space-y-2">
              <div class="text-xs text-slate-400">Corredores. ¿En qué posición llegó <b>{{ t.panel.objetivo }}</b>?</div>
              <div class="flex flex-wrap justify-center gap-2">
                <span *ngFor="let c of t.panel.corredores" class="px-3 py-2 rounded-xl bg-slate-800 border-2 font-bold"
                      [class.border-yellow-400]="c === t.panel.objetivo" [class.border-slate-600]="c !== t.panel.objetivo">{{ c }}</span>
              </div>
            </div>
            <div *ngSwitchCase="'torres'" class="space-y-3">
              <div class="text-xs text-slate-400">{{ esCapitan ? 'Toca una torre para coger su disco y otra para dejarlo. Un disco grande no puede ir sobre uno pequeño.' : 'El capitán mueve los discos.' }}</div>
              <div class="flex items-end justify-center gap-4 py-2">
                <button *ngFor="let torre of estadoJuego; let i = index" (click)="tocarTorre(i)" [disabled]="!esCapitan"
                        class="flex flex-col-reverse items-center gap-1 w-28 min-h-[12rem] px-2 py-2 rounded-xl border-2"
                        [ngClass]="torreSeleccionada === i ? 'border-yellow-400 bg-slate-800' : 'border-slate-700 bg-slate-900'">
                  <div *ngFor="let d of torre" class="h-4 rounded-full bg-cyan-500" [style.width.%]="35 + d * 65 / t.panel.discos"></div>
                  <span class="text-xs text-slate-400 mb-1">Torre {{ i + 1 }}</span>
                </button>
              </div>
            </div>
            <div *ngSwitchCase="'pinta'" class="space-y-3">
              <div class="text-xs text-slate-400">{{ esCapitan ? 'Toca una casilla para cambiar su color.' : 'El capitán pinta la cuadrícula.' }}</div>
              <div class="grid gap-1 mx-auto" [style.grid-template-columns]="'repeat(' + t.panel.tamano + ', 2.75rem)'">
                <ng-container *ngFor="let fila of estadoJuego; let r = index">
                  <button *ngFor="let celda of fila; let c = index" (click)="pintar(r, c)" [disabled]="!esCapitan"
                          class="w-11 h-11 rounded-lg border-2 border-slate-700" [ngClass]="colorPintura(celda)"></button>
                </ng-container>
              </div>
            </div>
            <div *ngSwitchCase="'mezcla'" class="space-y-3">
              <div class="flex items-center justify-center gap-6">
                <div class="text-center">
                  <div class="w-20 h-20 rounded-2xl border-2 border-slate-600 mx-auto" [style.background]="t.panel.colorObjetivo"></div>
                  <div class="text-xs text-slate-400 mt-1">Objetivo</div>
                </div>
                <div class="text-center">
                  <div class="w-20 h-20 rounded-2xl border-2 border-slate-600 mx-auto" [style.background]="colorMezcla()"></div>
                  <div class="text-xs text-slate-400 mt-1">Tu mezcla</div>
                </div>
              </div>
              <div class="grid grid-cols-3 gap-2 text-center">
                <div *ngFor="let c of ['rojo', 'azul', 'amarillo']" class="space-y-1">
                  <div class="text-xs text-slate-300 capitalize">{{ c }}: {{ estadoJuego[c] }}</div>
                  <div *ngIf="esCapitan" class="flex justify-center gap-1">
                    <button (click)="cambiarMezcla(c, -1)" class="w-8 h-8 rounded bg-slate-800 border border-slate-600">−</button>
                    <button (click)="cambiarMezcla(c, 1)" class="w-8 h-8 rounded bg-slate-800 border border-slate-600">+</button>
                  </div>
                </div>
              </div>
            </div>
            <div *ngSwitchCase="'deslizante'" class="space-y-3">
              <div class="text-xs text-slate-400">{{ esCapitan ? 'Toca una ficha que esté junto al hueco para deslizarla.' : 'El capitán desliza las fichas.' }}</div>
              <div class="grid gap-1 mx-auto" [style.grid-template-columns]="'repeat(' + t.panel.tamano + ', 3rem)'">
                <button *ngFor="let v of estadoJuego; let i = index" (click)="deslizar(i)" [disabled]="!esCapitan || v === 0"
                        class="w-12 h-12 rounded-lg font-black text-lg" [ngClass]="v === 0 ? 'bg-slate-950' : 'bg-cyan-600 text-white'">{{ v === 0 ? '' : v }}</button>
              </div>
            </div>
            <div *ngSwitchCase="'balanza'" class="space-y-3">
              <div class="text-xs text-slate-400">{{ esCapitan ? 'Toca un objeto para cambiarlo de sitio: mesa → izquierda → derecha → mesa. Las dos bandejas tienen que pesar lo mismo y no puede quedar nada en la mesa.' : 'El capitán reparte los objetos en la balanza.' }}</div>
              <div class="flex flex-wrap justify-center gap-2 min-h-[3rem]">
                <button *ngFor="let it of itemsMesa" (click)="cambiarLado(it.id)" [disabled]="!esCapitan"
                        class="px-3 py-2 rounded-xl bg-slate-800 border-2 border-slate-600 text-xl">{{ it.icono }}</button>
              </div>
              <div class="grid grid-cols-2 gap-3">
                <div class="rounded-xl border-2 border-sky-500 p-2 min-h-[4rem]">
                  <div class="text-xs text-sky-300 mb-1">Izquierda</div>
                  <button *ngFor="let it of itemsIzq" (click)="cambiarLado(it.id)" [disabled]="!esCapitan" class="text-xl mr-1">{{ it.icono }}</button>
                </div>
                <div class="rounded-xl border-2 border-rose-500 p-2 min-h-[4rem]">
                  <div class="text-xs text-rose-300 mb-1">Derecha</div>
                  <button *ngFor="let it of itemsDer" (click)="cambiarLado(it.id)" [disabled]="!esCapitan" class="text-xl mr-1">{{ it.icono }}</button>
                </div>
              </div>
            </div>
            <div *ngSwitchCase="'fraude'" class="space-y-4">
              <div class="text-xs text-slate-400 text-center">{{ esCapitan ? 'Decide sin mirar las especificaciones: acepta o rechaza cada pieza según lo que os dicten vuestras normas.' : 'El capitán decide cada pieza. Vosotros tenéis las normas: dictadlas.' }}</div>
              <div *ngIf="cambioNormaActivo" class="text-center text-xs font-black text-amber-300 bg-amber-950/50 border border-amber-600/40 rounded-lg py-1">🔔 Cambio de normativa: ahora aplican las normas nuevas</div>

              <!-- Cinta transportadora -->
              <div class="overflow-x-auto rounded-xl bg-slate-950 border-y-4 border-slate-700 py-4 px-3">
                <div class="flex items-end gap-3 min-w-max">
                  <ng-container *ngFor="let p of piezasFraude; let i = index">
                    <div *ngIf="i === cambioFraude" class="flex flex-col items-center gap-1 px-1">
                      <div class="h-20 border-l-2 border-dashed border-amber-400"></div>
                      <div class="text-[10px] font-black text-amber-300 whitespace-nowrap">⚠ NORMA B</div>
                    </div>
                    <div class="flex flex-col items-center gap-1 transition-all"
                         [ngClass]="i === idxFraude ? 'opacity-100 scale-110' : (i < idxFraude ? 'opacity-40' : 'opacity-75')">
                      <div class="text-yellow-300 text-lg leading-none h-5" *ngIf="i === idxFraude">▼</div>
                      <div class="h-5" *ngIf="i !== idxFraude"></div>
                      <div class="relative w-16 h-16 flex items-center justify-center">
                        <div class="w-14 h-14 shadow-lg"
                             [ngClass]="formaClase(p) + ' ' + colorClase(p)"
                             [style.clip-path]="p.forma === 'triangular' ? 'polygon(50% 0, 100% 100%, 0 100%)' : null"></div>
                        <div *ngIf="p.arandela" class="absolute w-6 h-6 rounded-full border-4 border-white/90"></div>
                        <div *ngIf="i < idxFraude" class="absolute -top-1 -right-1 bg-emerald-500 text-slate-950 text-[10px] font-black rounded-full w-5 h-5 flex items-center justify-center">✓</div>
                      </div>
                      <div class="text-[10px] text-slate-400 font-bold">{{ i + 1 }}</div>
                    </div>
                  </ng-container>
                </div>
              </div>

              <!-- Leyenda -->
              <div class="flex flex-wrap justify-center items-center gap-3 text-[11px] text-slate-400">
                <span class="flex items-center gap-1"><span class="w-3 h-3 rounded-sm bg-slate-400 inline-block"></span> cuadrada</span>
                <span class="flex items-center gap-1"><span class="w-3 h-3 rounded-full bg-slate-400 inline-block"></span> redonda</span>
                <span class="flex items-center gap-1"><span class="w-0 h-0 border-l-[6px] border-r-[6px] border-b-[10px] border-l-transparent border-r-transparent border-b-slate-400 inline-block"></span> triangular</span>
                <span class="flex items-center gap-1"><span class="w-3 h-3 rounded-full border-2 border-slate-300 inline-block"></span> con arandela</span>
              </div>

              <div *ngIf="esCapitan" class="flex justify-center gap-3">
                <button (click)="decidir('aceptar')" class="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black px-6 py-3 rounded-xl uppercase text-sm tracking-wide">✅ Aceptar</button>
                <button (click)="decidir('rechazar')" class="bg-rose-500 hover:bg-rose-400 text-white font-black px-6 py-3 rounded-xl uppercase text-sm tracking-wide">❌ Rechazar</button>
              </div>
            </div>
            <div *ngSwitchCase="'reactor'" class="space-y-4">
              <div class="text-xs text-slate-400 text-center">{{ esCapitan ? 'Ves las alertas, no los controles. Dicta a tu equipo qué mover y quién.' : 'El capitán ve las alertas. Vosotros tenéis los controles.' }}</div>
              <div class="space-y-1">
                <div class="flex justify-between text-xs font-black"><span>PRESIÓN</span><span>{{ presionPct | number:'1.0-0' }}%</span></div>
                <div class="h-3 w-full bg-slate-800 rounded-full overflow-hidden">
                  <div class="h-full transition-all" [ngClass]="presionPct < 25 ? 'bg-rose-500' : 'bg-cyan-400'" [style.width.%]="presionPct"></div>
                </div>
              </div>
              <div class="grid gap-2">
                <ng-container *ngFor="let a of alertasReactor">
                  <div *ngIf="a.activa" class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border-2 transition"
                       [ngClass]="a.resuelta ? 'border-emerald-500 bg-emerald-950/40' : 'border-rose-500 bg-rose-950/40 animate-pulse'">
                    <div>
                      <div class="text-sm font-bold text-white">{{ a.resuelta ? '✅' : '🚨' }} {{ a.texto }}</div>
                      <div class="text-[11px] text-slate-300 space-y-0.5">
                        <div *ngFor="let r of a.chuleta" class="inline-flex items-center gap-2 px-2 py-1 rounded-lg border mr-1 mb-1" [ngClass]="r.ok ? 'border-emerald-500 bg-emerald-900/40 text-emerald-200' : 'border-slate-600 bg-slate-900 text-slate-300'"><span class="w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-black" [ngClass]="r.ok ? 'bg-emerald-500 text-slate-950' : 'bg-slate-700 text-slate-300'">{{ r.pos }}</span>{{ r.tipo }}</div>
                        <div class="space-y-1"><div class="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden"><div class="h-full bg-gradient-to-r from-emerald-400 to-emerald-300 transition-all duration-300" [style.width.%]="a.total ? (a.listos / a.total) * 100 : 0"></div></div><div class="text-[10px] text-slate-400">{{ a.listos }}/{{ a.total }} bien · activa hace {{ a.hace }} s</div></div>
                      </div>
                    </div>
                    <span class="text-xs font-black" [ngClass]="a.resuelta ? 'text-emerald-300' : 'text-rose-300'">{{ a.resuelta ? 'RESUELTA' : 'ACTIVA' }}</span>
                  </div>
                  <div *ngIf="!a.activa" class="flex items-center justify-between px-3 py-2 rounded-xl border border-slate-700 bg-slate-900 opacity-60">
                    <span class="text-sm text-slate-400">⏳ Próxima alerta</span>
                    <span class="text-xs text-slate-500">en {{ a.faltan }} s</span>
                  </div>
                </ng-container>
              </div>
            </div>
            <div *ngSwitchCase="'puntero'" class="space-y-3">
              <div class="text-xs text-slate-400 text-center">{{ esCapitan ? 'Ves el mapa, no tienes mandos. Dirige a tu equipo: quién mueve qué.' : 'El capitán ve el mapa y os dirige.' }}</div>
              <div class="flex flex-col items-center gap-2">
                <div class="grid gap-1" [style.grid-template-columns]="'repeat(' + punteroN + ', 2.5rem)'">
                  <div *ngFor="let c of punteroCeldas" class="w-10 h-10 rounded-md flex items-center justify-center text-lg border transition-colors" [ngClass]="c.clase">{{ c.icono }}</div>
                </div>
                <div class="text-xs text-slate-300">{{ punteroDentro ? '¡Encima de la diana!' : 'Aún no' }}</div>
                <div *ngIf="punteroAviso" class="text-xs font-black text-rose-300">{{ punteroAviso }}</div>
                <div class="text-[11px] text-slate-400">🏁 salida · 🎯 diana · 💣 mina (vuelve a la salida) · casilla oscura = muro</div>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <div *ngFor="let h of punteroTitulares" class="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-slate-200">{{ h.rol }}: <b class="text-white">{{ h.nombre }}</b></div>
              </div>
            </div>
            <div *ngSwitchCase="'semaforo'" class="space-y-3">
              <div class="text-xs text-slate-400 text-center">{{ esCapitan ? 'Ves el cruce. Dile a cada persona qué luz cambiar y cuándo.' : 'El capitán ve el cruce y os dirige.' }}</div>
              <div class="grid grid-cols-3 gap-2 w-64 mx-auto text-center text-xs">
                <div></div>
                <div class="bg-slate-950 rounded-xl p-2 border border-slate-700">
                  <div class="font-black text-white">Norte</div>
                  <span class="inline-block w-5 h-5 rounded-full my-1" [ngClass]="colorLuz(semaforoLuces[0])"></span>
                  <div class="text-slate-300">🚗 {{ semaforoColas[0] }}</div>
                </div>
                <div></div>
                <div class="bg-slate-950 rounded-xl p-2 border border-slate-700">
                  <div class="font-black text-white">Oeste</div>
                  <span class="inline-block w-5 h-5 rounded-full my-1" [ngClass]="colorLuz(semaforoLuces[3])"></span>
                  <div class="text-slate-300">🚗 {{ semaforoColas[3] }}</div>
                </div>
                <div class="bg-slate-800 rounded-xl border-2 border-dashed border-slate-600 flex items-center justify-center text-slate-500 min-h-[5rem]">cruce</div>
                <div class="bg-slate-950 rounded-xl p-2 border border-slate-700">
                  <div class="font-black text-white">Este</div>
                  <span class="inline-block w-5 h-5 rounded-full my-1" [ngClass]="colorLuz(semaforoLuces[2])"></span>
                  <div class="text-slate-300">🚗 {{ semaforoColas[2] }}</div>
                </div>
                <div></div>
                <div class="bg-slate-950 rounded-xl p-2 border border-slate-700">
                  <div class="font-black text-white">Sur</div>
                  <span class="inline-block w-5 h-5 rounded-full my-1" [ngClass]="colorLuz(semaforoLuces[1])"></span>
                  <div class="text-slate-300">🚗 {{ semaforoColas[1] }}</div>
                </div>
                <div></div>
              </div>
              <div class="text-xs text-slate-300 text-center">Pasados: <b>{{ semaforoPasados }}</b>/{{ semaforoTotal }} · Choques: <b>{{ semaforoChoques }}</b></div>
              <div class="grid grid-cols-2 gap-2 text-xs">
                <div *ngFor="let h of semaforoTitulares" class="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-slate-200">{{ h.aprox }}: <b class="text-white">{{ h.nombre }}</b></div>
              </div>
            </div>
            <div *ngSwitchCase="'barco'" class="space-y-3 flex flex-col items-center">
              <div class="text-xs text-slate-400 text-center">{{ esCapitan ? 'Ves el canal. Dile a cada persona cuándo remar a babor o a estribor.' : 'El capitán ve el canal y os dirige.' }}</div>
              <div class="grid gap-1.5 w-full max-w-xs p-3 rounded-2xl bg-slate-950/80 border border-slate-700 shadow-[inset_0_0_20px_rgba(0,0,0,0.6)]" [style.grid-template-columns]="'repeat(' + barcoW + ', minmax(0, 1fr))'">
                <div *ngFor="let c of barcoCeldas" class="aspect-square w-full border flex items-center justify-center text-lg transition-all duration-200" [ngClass]="c.clase">{{ c.icono }}</div>
              </div>
              <div class="text-xs text-slate-300 text-center">Avance: <b>{{ barcoProgreso }}%</b> · Bloqueos: <b>{{ barcoBloqueos }}</b></div>
              <div *ngIf="barcoAviso" class="text-xs font-black text-rose-300 text-center">{{ barcoAviso }}</div>
              <div class="grid grid-cols-2 gap-2 text-xs">
                <div *ngFor="let h of barcoTitulares" class="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-slate-200">{{ h.remo }}: <b class="text-white">{{ h.nombre }}</b></div>
              </div>
            </div>
            <div *ngSwitchCase="'cocina'" class="space-y-3">
              <div class="text-xs text-slate-400 text-center">{{ esCapitan ? 'Dile a cada persona qué ingrediente echar y en qué sartén. El plato sale solo cuando está listo.' : 'El capitán os dirige.' }}</div>

              <div class="grid grid-cols-2 gap-3">
                <div *ngFor="let p of cocinaSartenesVista; trackBy: trackPan" class="rounded-2xl border-2 p-3 space-y-2 bg-slate-900" [ngClass]="cocinaFalloS === p.idx ? 'border-rose-500 animate-pulse' : (p.nivel === p.objetivo ? 'border-emerald-500' : 'border-slate-600')">
                  <div class="flex items-center justify-between text-xs">
                    <span class="font-black text-white">🍳 Fuego {{ p.idx + 1 }}</span>
                    <span [ngClass]="p.nivel === p.objetivo ? 'text-emerald-300' : 'text-amber-200'">{{ p.nivel === p.objetivo ? '✓ en su punto' : 'ajustar' }}</span>
                  </div>
                  <div class="flex gap-0.5 w-full px-1">
                    <span *ngFor="let k of llamaSlots" class="flex-1 h-3 rounded-sm border transition-all duration-300" [ngClass]="k === p.objetivo - 1 ? 'border-yellow-300 ring-2 ring-yellow-300/50 ' + (k < p.nivel ? 'bg-orange-500' : 'bg-slate-950') : (k < p.nivel ? 'bg-orange-500 border-orange-300' : 'bg-slate-950 border-slate-700')"></span>
                  </div>
                  <div class="text-center text-[11px] text-slate-300">nivel {{ p.nivel }} · objetivo <b class="text-white">{{ p.objetivo }}</b></div>
                  <div class="flex flex-wrap justify-center gap-1 min-h-[2.5rem]">
                    <div *ngFor="let ing of p.ingredientes" class="relative flex flex-col items-center justify-center w-14 py-1.5 rounded-xl border-2 transition-all duration-300" [ngClass]="cocinaFalloI === ing.i ? 'bg-rose-900/70 border-rose-500 animate-pulse' : (ing.anadido ? 'border-emerald-500 bg-emerald-900/30' : 'border-slate-700 bg-slate-950/60')"><span class="text-2xl leading-none">{{ ing.icono }}</span><span class="text-[10px] text-slate-300 mt-1">{{ ing.nombre }}</span><span *ngIf="ing.anadido" class="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-emerald-500 text-slate-950 text-[11px] font-black flex items-center justify-center">✓</span></div>
                  </div>
                </div>
              </div>

              <div class="flex flex-wrap items-stretch justify-center gap-2 pt-2">
                <ng-container *ngFor="let o of cocinaOrdenVista; let last = last; trackBy: trackOrden">
                  <div class="flex items-center gap-2">
                    <div class="relative flex flex-col items-center justify-center w-16 py-2 rounded-xl border-2 transition-all duration-300"
                         [ngClass]="o.anadido ? 'border-emerald-500 bg-emerald-900/30' : (o.orden === cocinaAnadidos + 1 ? 'border-cyan-300 bg-slate-950 shadow-[0_0_14px_rgba(34,211,238,0.45)] animate-pulse' : 'border-slate-700 bg-slate-950/60 opacity-70')">
                      <span class="text-2xl leading-none">{{ o.icono }}</span>
                      <span class="text-[10px] text-slate-300 mt-1">{{ o.nombre }}</span>
                      <span class="absolute -top-2 -left-2 w-5 h-5 rounded-full bg-slate-800 border border-slate-500 text-[10px] font-black flex items-center justify-center text-white">{{ o.orden }}</span>
                      <span class="absolute -bottom-2 px-1.5 rounded-full text-[10px] font-black" [ngClass]="o.sarten === 0 ? 'bg-amber-500 text-slate-950' : 'bg-sky-500 text-slate-950'">F{{ o.sarten + 1 }}</span>
                      <span *ngIf="o.anadido" class="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-emerald-500 text-slate-950 text-[11px] font-black flex items-center justify-center">✓</span>
                    </div>
                    <span *ngIf="!last" class="text-slate-500 text-lg">›</span>
                  </div>
                </ng-container>
              </div>

              <div class="grid grid-cols-2 gap-2 text-xs">
                <div *ngFor="let h of cocinaTitulares" class="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-slate-200">{{ h.nombre }}: <b class="text-white">{{ h.persona }}</b></div>
              </div>
            </div>
            <div *ngSwitchCase="'grua'" class="space-y-3">
              <div class="text-xs text-slate-400 text-center">{{ esCapitan ? 'Ves la obra. Dile a cada persona qué mover y cuándo.' : 'El capitán ve la obra y os dirige.' }}</div>
              <div class="grid gap-1 mx-auto" [style.grid-template-columns]="'repeat(' + gruaW + ', 2.5rem)'">
                <div *ngFor="let c of gruaCeldas" class="w-10 h-10 rounded-md flex items-center justify-center text-lg border" [ngClass]="c.clase">{{ c.icono }}</div>
              </div>
              <div class="flex items-center gap-3 bg-slate-950 rounded-xl p-3 border border-slate-700">
                <div class="flex flex-col gap-1">
                  <div *ngFor="let nivel of gruaNiveles" class="w-16 h-5 rounded text-[10px] flex items-center justify-center" [ngClass]="gruaAltura === nivel ? 'bg-cyan-400 text-slate-950 font-black' : 'bg-slate-800 text-slate-500'">{{ nivel === 2 ? 'Alto' : nivel === 1 ? 'Medio' : 'Suelo' }}</div>
                </div>
                <div class="text-xs text-slate-200 space-y-1">
                  <div>🏗️ Cable: <b>{{ gruaTextoAltura }}</b></div>
                  <div>📦 Caja: <b>{{ gruaCaja }}</b></div>
                  <div class="text-cyan-200">💡 {{ gruaPista }}</div>
                </div>
              </div>
              <div class="text-[11px] text-slate-400 text-center">🏗️ gancho · 📦 caja · 🎯 entrega · 🏢 edificio (solo se cruza con el cable arriba)</div>
              <div class="grid grid-cols-2 gap-2 text-xs">
                <div *ngFor="let h of gruaTitulares" class="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-slate-200">{{ h.nombre }}: <b class="text-white">{{ h.persona }}</b></div>
              </div>
            </div>
            <div *ngSwitchCase="'quien'" class="space-y-3">
              <div class="text-xs text-slate-400 text-center">{{ esCapitan ? 'Ves la pantalla y los botones. Pregunta a tu equipo y pulsa.' : 'El capitán ve el módulo y os dirige.' }}</div>
              <div class="flex items-center justify-center gap-2 text-xs"><span class="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]"></span><span class="text-slate-300">Aciertos <b class="text-white">{{ t.aciertos }}</b> · sigue hasta que se acabe el tiempo</span></div>
              <div *ngIf="qvpEtapa as et" class="space-y-3">
                <div class="relative rounded-2xl border-4 bg-gradient-to-b from-slate-950 to-slate-900 p-5 text-center transition-all duration-300" [ngClass]="qvpExitoActivo ? 'border-emerald-400 shadow-[0_0_40px_rgba(52,211,153,0.6)]' : 'border-slate-700 shadow-[0_0_30px_rgba(34,211,238,0.25)]'"><div class="text-[10px] uppercase tracking-[0.3em] mb-1" [ngClass]="qvpExitoActivo ? 'text-emerald-300 font-black' : 'text-cyan-500/70'">{{ qvpExitoActivo ? '✓ ¡acierto!' : 'pantalla' }}</div><div class="font-mono text-3xl font-black text-cyan-300 drop-shadow-[0_0_8px_rgba(34,211,238,0.9)] tracking-widest">{{ et.pantalla }}</div></div>
                <div class="grid grid-cols-3 gap-2 max-w-sm mx-auto">
                  <button *ngFor="let b of et.botones; let i = index" (click)="pulsarQVP(i)" [disabled]="!esCapitan" class="relative rounded-2xl border-2 py-3 sm:py-4 px-1 text-sm sm:text-base font-black text-white shadow-lg hover:brightness-125 active:scale-95 transition disabled:opacity-60 disabled:active:scale-100" [ngClass]="qvpBotonFallo === i ? 'bg-rose-700 border-rose-400 animate-pulse' : 'bg-slate-800 border-slate-500'"><span class="absolute top-1 left-2 text-[10px] text-slate-400">{{ i + 1 }}</span>{{ b }}</button>
                </div>
              </div>
            </div>
            <div *ngSwitchCase="'simon'" class="space-y-3">
              <div class="text-xs text-slate-400 text-center">{{ esCapitan ? 'Ves el código y los destellos. Pregunta a tu equipo y pulsa.' : 'El capitán ve el módulo y os dirige.' }}</div>
              <div class="flex items-center justify-center gap-3 text-xs"><span class="px-3 py-1 rounded-full bg-slate-800 border border-slate-600 text-slate-200">{{ simonResueltos > 0 ? 'Repite todo desde el principio' : 'Pulsa el primer destello' }}</span><span class="px-3 py-1 rounded-full bg-cyan-500/20 border border-cyan-400 text-cyan-200 font-black">Aciertos {{ t.aciertos }}</span></div>
              <div class="flex justify-center gap-2">
                <div *ngFor="let c of simonSecuencia; let i = index" class="flex flex-col items-center gap-1">
                  <span class="relative w-14 h-14 rounded-full border-4 flex items-center justify-center transition-all duration-300" [ngClass]="[simonFondoColor(c.color), simonFalloActivo ? 'border-rose-500 animate-pulse' : (i === simonPulsadas ? 'border-white ring-4 ring-white/40 animate-pulse scale-110' : (i < simonResueltos ? 'border-emerald-400' : (i === simonResueltos ? 'border-slate-300' : 'border-slate-700 opacity-50')))]"></span>
                  <span class="text-xs font-black text-white">{{ c.codigo }}</span>
                  <span class="w-8 h-1 rounded-full" [ngClass]="i < simonResueltos ? 'bg-emerald-400' : 'bg-transparent'"></span>
                </div>
              </div>
              <div class="text-center text-xs text-slate-300">{{ simonPasoTexto }}</div>
              <div class="grid grid-cols-2 gap-2 max-w-xs mx-auto">
                <svg viewBox="0 0 200 200" class="col-span-2 justify-self-center w-64 h-64 drop-shadow-2xl" [class.ring-4]="simonFalloActivo" [class.ring-rose-500]="simonFalloActivo" [class.rounded-full]="simonFalloActivo" [style.pointer-events]="esCapitan ? 'auto' : 'none'">
                  <defs>
                    <radialGradient id="simonBisel" cx="50%" cy="40%" r="60%">
                      <stop offset="0%" stop-color="#64748b"/>
                      <stop offset="60%" stop-color="#1e293b"/>
                      <stop offset="100%" stop-color="#020617"/>
                    </radialGradient>
                    <radialGradient id="simonCentro" cx="40%" cy="35%" r="70%">
                      <stop offset="0%" stop-color="#475569"/>
                      <stop offset="100%" stop-color="#0f172a"/>
                    </radialGradient>
                    <linearGradient id="simonReflejo" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.45"/>
                      <stop offset="55%" stop-color="#ffffff" stop-opacity="0"/>
                    </linearGradient>
                    <filter id="simonResplandor" x="-30%" y="-30%" width="160%" height="160%">
                      <feGaussianBlur stdDeviation="4" result="halo"/>
                      <feMerge><feMergeNode in="halo"/><feMergeNode in="SourceGraphic"/></feMerge>
                    </filter>
                  </defs>
                  <circle cx="100" cy="100" r="99" fill="url(#simonBisel)"/>
                  <circle cx="100" cy="100" r="94" fill="#020617"/>
                  <g *ngFor="let c of simonCunas">
                    <path [attr.d]="c.d" [attr.fill]="simonRelleno(c.color)" [attr.filter]="simonIluminado === c.color ? 'url(#simonResplandor)' : null" stroke="#020617" stroke-width="2.5" class="cursor-pointer transition-colors duration-150" (click)="pulsarSimon(c.color)"/>
                    <path [attr.d]="c.d" fill="url(#simonReflejo)" class="pointer-events-none"/>
                  </g>
                  <circle cx="100" cy="100" r="22" fill="url(#simonCentro)" stroke="#475569" stroke-width="2"/>
                  <circle cx="100" cy="100" r="8" [attr.fill]="simonIluminado ? '#f8fafc' : '#334155'" [attr.filter]="simonIluminado ? 'url(#simonResplandor)' : null"/>
                </svg>
              </div>
            </div>
              <app-ubicaciones *ngSwitchCase="'ubicaciones'" modo="minijuego" [sala]="sala" [turno]="t" [currentName]="currentName" [isAdmin]="isAdmin"></app-ubicaciones>
              <div *ngSwitchCase="'palabras'" class="space-y-3">
              <div class="text-xs text-slate-400 text-center">Todos los equipos juegan a la vez. Ronda interna {{ palabrasP?.ronda }} de {{ palabrasP?.total }}.</div>
              <div class="flex justify-center gap-2 flex-wrap text-xs">
                <span *ngFor="let eq of palabrasEquipos" class="px-3 py-1 rounded-full bg-slate-800 border border-slate-600 text-slate-200">{{ eq.nombre }} · ganadas <b class="text-white">{{ eq.ganadas }}</b><ng-container *ngIf="palabrasP?.fase === 'seleccion'"> · <b [ngClass]="eq.sel ? 'text-emerald-300' : 'text-amber-300'">{{ eq.sel ? '✓ ha elegido' : 'eligiendo…' }}</b></ng-container></span>
              </div>
              <ng-container *ngIf="palabrasP?.fase === 'jugando'">
                <div class="text-center text-3xl font-black text-yellow-400">{{ palabrasSegundos }}s</div>
                <div class="flex flex-wrap justify-center gap-2">
                  <div *ngFor="let l of palabrasP.letras; let i = index" (click)="tocarLetraPal(i)" class="w-11 h-12 bg-gradient-to-b from-amber-200 to-amber-400 text-slate-950 font-black text-2xl rounded-xl flex items-center justify-center shadow cursor-pointer select-none active:scale-95 transition" [class.opacity-30]="palabraLetrasUsadas.has(i)" [class.pointer-events-none]="palabraLetrasUsadas.has(i)">{{ l }}</div>
                </div>
                <div *ngIf="palabrasMiEquipo" class="flex flex-col sm:flex-row gap-2 w-full max-w-md mx-auto">
                  <input [(ngModel)]="palabraPal" (keyup.enter)="enviarPalabraPal()" autocomplete="off" placeholder="Escribe una palabra" class="w-full sm:flex-1 bg-slate-900 border-2 border-slate-600 rounded-xl px-3 py-2 text-white font-bold uppercase focus:outline-none focus:border-cyan-400" />
                  <button (click)="borrarLetraPal()" [disabled]="!palabraPal" class="w-full sm:w-auto bg-slate-800 border border-slate-600 text-slate-200 font-bold py-2 sm:py-0 px-4 rounded-xl disabled:opacity-40">⌫ Borrar</button>
                  <button (click)="enviarPalabraPal()" class="w-full sm:w-auto bg-cyan-400 hover:bg-cyan-300 text-slate-900 font-black py-2 sm:py-0 px-4 rounded-xl">Añadir</button>
                </div>
                <div *ngIf="palabraErrPal" class="text-rose-300 text-xs text-center">{{ palabraErrPal }}</div>
                <div *ngIf="isAdmin" class="text-center">
                  <button (click)="terminarTiempoPal()" class="text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 px-3 py-1 rounded-lg">⏭ Terminar tiempo ya</button>
                </div>
                <div *ngIf="!palabrasMiEquipo" class="text-center text-xs text-slate-400">Solo los jugadores de un equipo pueden aportar palabras.</div>
                <div class="flex flex-wrap justify-center gap-2">
                  <span *ngFor="let a of palabrasMisAportes" class="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-emerald-300 font-bold">{{ a.palabra }}</span>
                </div>
              </ng-container>
              <ng-container *ngIf="palabrasP?.fase === 'seleccion'">
                <div class="text-center text-sm text-slate-300">Elige la palabra que presenta tu equipo.</div>
                <div *ngIf="palabrasMiEquipo" class="flex flex-col gap-2 max-w-md mx-auto">
                  <button *ngFor="let a of palabrasMisAportesEquipo" (click)="elegirPalabraPal(a.palabra)" class="flex justify-between items-center px-3 py-2 rounded-xl border-2 transition" [ngClass]="palabrasSeleccionEquipo?.palabra === a.palabra ? 'bg-emerald-900/50 border-emerald-400 shadow-[0_0_14px_rgba(52,211,153,0.35)]' : 'bg-slate-900 border-slate-700 hover:border-cyan-400'">
                    <span class="font-mono font-bold text-cyan-300">{{ a.palabra }}</span>
                    <span class="text-xs text-slate-400">{{ a.longitud }} letras</span>
                  </button>
                </div>
                <div *ngIf="palabrasSeleccionEquipo" class="text-center text-sm text-emerald-300 font-bold">✓ Vuestro equipo presenta <span class="font-mono text-white">{{ palabrasSeleccionEquipo.palabra }}</span> (elegida por {{ palabrasSeleccionEquipo.seleccionadaPor }})
                </div>
                <div *ngIf="!palabrasMiEquipo" class="text-center text-xs text-slate-400">Los equipos están eligiendo…</div>
                <div *ngIf="isAdmin" class="text-center">
                  <button (click)="pasarRevelacionPal()" class="text-xs bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-black px-4 py-2 rounded-lg">Revelar</button>
                </div>
              </ng-container>
              <ng-container *ngIf="palabrasP?.fase === 'revelacion'">
                <div *ngFor="let eq of palabrasEquipos" class="flex justify-between items-center gap-2 px-4 py-3 rounded-xl bg-slate-900 border-2" [ngClass]="eq.sel?.descartada ? 'border-rose-600 opacity-60' : (eq.gana ? 'border-yellow-400' : 'border-slate-700')">
                  <div>
                    <div class="font-bold text-white">{{ eq.nombre }}</div>
                    <div *ngIf="eq.sel" class="text-xs text-slate-400">por {{ eq.sel.seleccionadaPor }}</div>
                  </div>
                  <div class="flex items-center gap-2">
                    <span class="font-mono font-black text-lg text-cyan-300" [class.line-through]="eq.sel?.descartada">{{ eq.sel?.palabra || '— sin palabra —' }}</span>
                    <button *ngIf="isAdmin && eq.sel" (click)="toggleDescartePal(eq.id)" class="text-xs px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold">{{ eq.sel.descartada ? 'Recuperar' : 'Invalidar' }}</button>
                  </div>
                </div>
                <div *ngIf="isAdmin" class="text-center">
                  <button (click)="avanzarRondaPal()" class="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black px-4 py-2 rounded-xl uppercase text-xs">Siguiente ronda interna</button>
                </div>
              </ng-container>
            </div>
              <div *ngSwitchCase="'subasta'" class="space-y-3">
              <div class="text-xs text-slate-400 text-center">Todos los equipos juegan a la vez. Ronda interna {{ subastaS?.ronda }} de {{ subastaS?.total }}.</div>
              <div class="flex justify-center gap-2 flex-wrap text-xs">
                <span *ngFor="let eq of subastaEquipos" class="px-3 py-1 rounded-full bg-slate-800 border border-slate-600 text-slate-200">{{ eq.nombre }} · ganadas <b class="text-white">{{ eq.ganadas }}</b><ng-container *ngIf="subastaS?.fase === 'seleccion'"> · <b [ngClass]="eq.confirmada ? 'text-emerald-300' : 'text-amber-300'">{{ eq.confirmada ? '✓ confirmado' : 'seleccionando…' }}</b></ng-container></span>
              </div>
              <ng-container *ngIf="subastaS?.fase === 'respondiendo'">
                <div class="text-center">
                  <div class="text-[10px] uppercase tracking-widest text-slate-400">Categoría</div>
                  <div class="text-xl font-black text-yellow-300">{{ subastaS.categoria?.categoria }}</div>
                  <div *ngIf="subastaS.categoria?.descripcion" class="text-xs text-slate-300 mt-1">{{ subastaS.categoria.descripcion }}</div>
                </div>
                <div class="text-center text-3xl font-black text-yellow-400">{{ subastaSegundos }}s</div>
                <div *ngIf="palabrasMiEquipo" class="flex flex-col sm:flex-row gap-2 w-full max-w-md mx-auto">
                  <input [(ngModel)]="respuestaSub" (keyup.enter)="enviarRespuestaSub()" autocomplete="off" placeholder="Escribe una respuesta" class="w-full sm:flex-1 bg-slate-900 border-2 border-slate-600 rounded-xl px-3 py-2 text-white font-bold focus:outline-none focus:border-cyan-400" />
                  <button (click)="enviarRespuestaSub()" class="w-full sm:w-auto bg-cyan-400 hover:bg-cyan-300 text-slate-900 font-black py-2 sm:py-0 px-4 rounded-xl">Añadir</button>
                </div>
                <div *ngIf="errorRespSub" class="text-rose-300 text-xs text-center">{{ errorRespSub }}</div>
                <div *ngIf="isAdmin" class="text-center">
                  <button (click)="terminarTiempoSub()" class="text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 px-3 py-1 rounded-lg">⏭ Terminar tiempo ya</button>
                </div>
                <div *ngIf="!palabrasMiEquipo" class="text-center text-xs text-slate-400">Solo los jugadores de un equipo pueden aportar respuestas.</div>
                <div class="flex flex-wrap justify-center gap-2">
                  <span *ngFor="let r of subastaMisPropias; trackBy: trackClaveSub" class="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-emerald-300 font-bold">{{ r.respuesta }}</span>
                </div>
                <div *ngIf="isAdmin && subastaSinRespuestas" class="text-center">
                  <button (click)="descartarCategoriaSubastaMin()" class="text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 px-3 py-1 rounded-lg">Cambiar categoría</button>
                </div>
              </ng-container>
              <ng-container *ngIf="subastaS?.fase === 'seleccion'">
                <div class="text-center text-sm text-slate-300">Elige las respuestas que presenta tu equipo y confirma.</div>
                <div *ngIf="palabrasMiEquipo" class="flex flex-col gap-2 max-w-md mx-auto">
                  <button *ngFor="let r of subastaMisRespuestas; trackBy: trackClaveSub" (click)="toggleRespuestaSub(r.clave)" [disabled]="subastaMiConfirmado" class="flex justify-between items-center px-3 py-2 rounded-xl border-2 transition disabled:opacity-70" [ngClass]="subastaElegida(r.clave) ? 'bg-emerald-900/50 border-emerald-400' : 'bg-slate-900 border-slate-700 hover:border-cyan-400'">
                    <span class="font-bold text-cyan-300">{{ r.respuesta }}</span>
                    <span class="text-emerald-300 font-black">{{ subastaElegida(r.clave) ? '✓' : '' }}</span>
                  </button>
                  <button *ngIf="!subastaMiConfirmado" (click)="confirmarSubastaMin()" class="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black py-2 rounded-xl uppercase text-xs">Confirmar selección</button>
                  <div *ngIf="subastaMiConfirmado" class="text-center text-emerald-300 text-sm font-bold">✓ Selección confirmada</div>
                </div>
                <div *ngIf="!palabrasMiEquipo" class="text-center text-xs text-slate-400">Los equipos están eligiendo…</div>
                <div *ngIf="isAdmin" class="text-center">
                  <button (click)="pasarRevelacionSubastaMin()" class="text-xs bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-black px-4 py-2 rounded-lg">Revelar</button>
                </div>
              </ng-container>
              <ng-container *ngIf="subastaS?.fase === 'revelacion'">
                <div *ngFor="let eq of subastaEquipos; trackBy: trackEquipoSub" class="p-4 rounded-2xl bg-gradient-to-b from-slate-800 to-slate-900 border border-slate-700 shadow-lg">
                  <div class="flex justify-between items-center">
                    <div class="font-bold text-white">{{ eq.nombre }}</div>
                    <div class="px-3 py-1 rounded-full bg-yellow-400 text-slate-950 text-sm font-black shadow">{{ eq.puntos }} pts</div>
                  </div>
                  <div class="flex flex-wrap gap-2 mt-2">
                    <span *ngFor="let e of eq.elegidas; trackBy: trackClaveSub" (click)="isAdmin && invalidarSubastaMin(eq.id, e.clave)" [class.cursor-pointer]="isAdmin" class="flex items-center gap-2 px-2 py-1 rounded-xl border-2 text-sm font-bold transition select-none" [ngClass]="eq.invalidas.includes(e.clave) ? 'border-rose-600 bg-rose-950/40 text-rose-300' : 'border-emerald-500 bg-emerald-950/30 text-emerald-100'" [title]="isAdmin ? (eq.invalidas.includes(e.clave) ? 'Toca para recuperar' : 'Toca para invalidar') : ''">
                      <span class="w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-black" [ngClass]="eq.invalidas.includes(e.clave) ? 'bg-rose-600 text-white' : 'bg-emerald-500 text-slate-950'">{{ eq.invalidas.includes(e.clave) ? '✕' : '✓' }}</span>
                      <span [class.line-through]="eq.invalidas.includes(e.clave)">{{ e.texto }}</span>
                    </span>
                  </div>
                </div>
                <div *ngIf="isAdmin" class="text-center">
                  <button (click)="siguienteRondaSubastaMin()" class="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black px-4 py-2 rounded-xl uppercase text-xs">Siguiente ronda interna</button>
                </div>
              </ng-container>
            </div>
            <div *ngSwitchCase="'precio'" class="space-y-3">
              <div class="text-xs text-slate-400 text-center">Individual: todos adivináis a la vez. Ronda {{ precioP?.ronda }} de {{ precioP?.total }}.</div>
              <div class="flex justify-center gap-2 flex-wrap text-xs">
                <button (click)="precioClasifAbierta = !precioClasifAbierta" class="w-full flex items-center justify-between gap-2 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-xl px-4 py-2 text-sm"><span class="font-bold text-white">🏆 Clasificación</span><span class="text-xs text-slate-300">{{ precioApostados }}/{{ precioJugadores.length }} han apostado · {{ precioClasifAbierta ? '▲' : '▼' }}</span></button>
                <div *ngIf="precioClasifAbierta" class="fixed inset-0 z-50 flex items-center justify-center p-4"><div class="absolute inset-0 bg-black/60" (click)="precioClasifAbierta = false"></div><div class="relative w-full max-w-md bg-slate-900 border border-slate-600 rounded-2xl p-4 shadow-2xl"><div class="flex items-center justify-between mb-3"><span class="font-black text-white">🏆 Clasificación</span><button (click)="precioClasifAbierta = false" class="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-white">✕</button></div><div class="max-h-[60vh] overflow-y-auto space-y-1 pr-1">
                  <div *ngFor="let j of precioRanking; let i = index; trackBy: trackNombre" class="flex items-center gap-3 px-3 py-2 rounded-xl bg-slate-900 border border-slate-800">
                    <span class="w-7 text-center font-black text-slate-300">{{ i < 3 ? ['🥇', '🥈', '🥉'][i] : (i + 1) }}</span>
                    <span class="flex-1 font-bold text-white truncate">{{ j.nombre }}</span>
                    <span class="text-xs" [ngClass]="j.apostado ? 'text-emerald-300' : 'text-amber-300'">{{ j.apostado ? '✓' : '…' }}</span>
                    <span class="font-black text-yellow-300 w-12 text-right">{{ j.puntos }}</span>
                  </div>
                </div></div></div>
              </div>
              <ng-container *ngIf="precioP?.fase === 'apostando'">
                <div class="text-center text-3xl font-black text-yellow-400">{{ precioSegundos }}s</div>
                <div *ngIf="precioP.producto" class="bg-slate-950 rounded-2xl border border-slate-700 p-4 text-center space-y-2">
                  <img *ngIf="precioP.producto.imagen" [src]="precioP.producto.imagen" class="w-40 h-40 object-contain mx-auto" />
                  <div class="font-black text-white">{{ precioP.producto.nombre }}</div>
                </div>
                <div *ngIf="precioMiApuesta === undefined" class="flex flex-col sm:flex-row gap-2 w-full max-w-xs mx-auto">
                  <input type="number" step="0.01" min="0" [(ngModel)]="apuestaPre" placeholder="€" class="w-full sm:flex-1 bg-slate-900 border-2 border-slate-600 rounded-xl px-3 py-2 text-white text-center font-bold focus:outline-none focus:border-cyan-400" />
                  <button (click)="enviarApuestaPre()" class="w-full sm:w-auto bg-cyan-400 hover:bg-cyan-300 text-slate-900 font-black py-2 sm:py-0 px-4 rounded-xl">Enviar</button>
                </div>
                <div *ngIf="apuestaErrPre" class="text-rose-300 text-xs text-center">{{ apuestaErrPre }}</div>
                <div *ngIf="isAdmin" class="text-center">
                  <button (click)="terminarTiempoPre()" class="text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 px-3 py-1 rounded-lg">⏭ Terminar tiempo ya</button>
                  <button (click)="cambiarProductoPre()" class="text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 px-3 py-1 rounded-lg ml-2">🔄 Cambiar producto</button>
                </div>
                <div *ngIf="precioMiApuesta !== undefined" class="text-center text-sm text-emerald-300 font-bold">✓ Apuesta enviada: {{ precioMiApuesta | number:'1.2-2' }} €</div>
              </ng-container>
              <ng-container *ngIf="precioP?.fase === 'revelacion'">
                <div class="text-center">
                  <div class="text-[10px] uppercase tracking-widest text-slate-400">Precio real</div>
                  <div class="text-3xl font-black text-yellow-300">{{ precioP.ultimo?.precioReal | number:'1.2-2' }} €</div>
                </div>
                <div *ngFor="let r of precioP.ultimo?.resultados; let i = index; trackBy: trackNombreRes" class="flex justify-between items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 border-2" [ngClass]="i === 0 ? 'border-yellow-400' : 'border-slate-700'">
                  <span class="font-bold text-white">{{ r.nombre }}</span>
                  <span class="text-xs text-slate-400">{{ r.apuesta | number:'1.2-2' }} € · desviación {{ r.delta | number:'1.2-2' }} €</span>
                  <span class="font-black text-yellow-300">+{{ r.puntos }}</span>
                </div>
                <div *ngIf="isAdmin" class="text-center">
                  <button (click)="siguienteRondaPre()" class="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black px-4 py-2 rounded-xl uppercase text-xs">Siguiente ronda interna</button>
                </div>
              </ng-container>
            </div>
            <div *ngSwitchCase="'metro'" class="space-y-3">
              <div class="text-xs text-slate-400">¿Cuántos transbordos mínimos hacen falta para ir del origen al destino?</div>
              <div class="flex items-center justify-center gap-3">
                <span class="px-3 py-2 rounded-xl bg-slate-800 border-2 border-emerald-500 font-black text-white">🟢 {{ t.panel.origen }}</span>
                <span class="text-slate-400">→</span>
                <span class="px-3 py-2 rounded-xl bg-slate-800 border-2 border-rose-500 font-black text-white">🔴 {{ t.panel.destino }}</span>
              </div>
            </div>
          </ng-container>
        </div>

        <div *ngIf="esCapitan && esInteractivo(t.tipo)" class="bg-slate-900 p-4 rounded-2xl border border-slate-700">
          <button (click)="comprobar()"
                  class="w-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black py-2 rounded-lg uppercase text-xs tracking-wide">
            ✅ Comprobar
          </button>
        </div>

        <!-- Respuesta de Símbolos en secuencia: flechas y teclado, con el error dentro del propio panel -->
        <div *ngIf="esCapitan && t.tipo === 'secuencia'" class="bg-slate-900 p-4 rounded-2xl border border-slate-700 space-y-3">
          <div class="text-xs text-emerald-300 font-bold text-center">Escribe el valor de cada símbolo, en orden:</div>
          <div class="flex justify-center gap-2 flex-wrap">
            <div *ngFor="let d of digitosSecuencia; let i = index" class="flex flex-col items-center gap-1">
              <button (click)="ajustarDigito(i, 1)" class="w-10 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-cyan-300 font-black">▲</button>
              <div (click)="tocarDigito(i)" class="w-12 h-14 rounded-2xl border-2 flex items-center justify-center text-2xl font-black cursor-pointer transition-all duration-200"
                   [ngClass]="falloSecuencia ? 'border-rose-500 bg-rose-950/50 text-rose-300 animate-pulse' : (digitoActivo === i ? 'border-cyan-300 bg-slate-950 text-white shadow-[0_0_14px_rgba(34,211,238,0.5)]' : 'border-cyan-500/50 bg-slate-950 text-white')">{{ d }}</div>
              <button (click)="ajustarDigito(i, -1)" class="w-10 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-cyan-300 font-black">▼</button>
            </div>
          </div>
          <div class="grid grid-cols-5 gap-2 max-w-xs mx-auto" *ngIf="mostrarTecladoSecuencia">
            <button *ngFor="let n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 0]" (click)="pulsarDigito(n)" class="h-10 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white font-black active:scale-95 transition">{{ n }}</button>
          </div>
          <button (click)="enviarSecuencia()" class="w-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black py-2 rounded-lg uppercase text-xs tracking-wide">Enviar</button>
        </div>

        <!-- Palabra desordenada: el capitán pulsa las fichas; las letras fijadas por pista ya aparecen -->
        <div *ngIf="esCapitan && t.tipo === 'palabra'" class="bg-slate-900 p-4 rounded-2xl border border-slate-700 space-y-3">
          <div class="text-xs text-emerald-300 font-bold text-center">Pulsa las letras en orden. Las que ya están fijadas no hace falta pulsarlas.</div>
          <div class="flex justify-center gap-1 flex-wrap">
            <span *ngFor="let s of slotsVista" class="w-9 h-10 rounded-lg border-2 flex items-center justify-center font-black text-lg" [ngClass]="s.ok ? 'border-emerald-400 bg-emerald-600 text-white animate-bounce' : (palabraFalloActivo ? 'border-rose-500 bg-rose-950/60 text-rose-300 animate-pulse' : (s.fijada ? 'border-amber-400 bg-amber-900/40 text-amber-200' : (s.letra ? 'border-cyan-400 bg-slate-950 text-white' : 'border-slate-600 text-slate-600')))">{{ s.letra || '_' }}</span>
          </div>
          <div class="flex flex-wrap justify-center gap-2">
            <button *ngFor="let l of t.panel.letras; let i = index" (click)="pulsarFichaCap(i)" [disabled]="fichaCapDeshabilitada(i)" class="w-10 h-11 rounded-lg font-black text-lg bg-gradient-to-b from-amber-200 to-amber-400 text-slate-950 disabled:opacity-30 active:scale-95 transition">{{ l }}</button>
          </div>
          <div class="flex gap-2">
            <button (click)="borrarFichaCap()" [disabled]="palabraCapPulsadas.length === 0" class="flex-1 bg-slate-800 border border-slate-600 text-slate-200 font-bold py-2 rounded-lg text-xs disabled:opacity-40">⌫ Borrar</button>
          </div>
          <div class="flex gap-2">
            <button (click)="pedirPistaPal()" class="flex-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black py-2 rounded-lg text-xs">💡 Pista (−1)</button>
            <button (click)="cambiarPalabraCap()" class="flex-1 bg-rose-500 hover:bg-rose-400 text-white font-black py-2 rounded-lg text-xs">🔄 Cambiar palabra (−2)</button>
          </div>
        </div>

        <!-- Equipo activo: el capitán responde, los ayudantes ven su pista -->
        <ng-container *ngIf="enEquipoActivo">
          <div *ngIf="esCapitan && t.tipo !== 'mapa' && t.tipo !== 'cableado' && t.tipo !== 'fraude' && t.tipo !== 'reactor' && t.tipo !== 'puntero' && t.tipo !== 'semaforo' && t.tipo !== 'barco' && t.tipo !== 'cocina' && t.tipo !== 'grua' && t.tipo !== 'quien' && t.tipo !== 'simon' && t.tipo !== 'secuencia' && t.tipo !== 'palabra' && t.tipo !== 'dibujo' && t.tipo !== 'mimica' && t.tipo !== 'vof' && t.tipo !== 'linea' && t.tipo !== 'ranking' && !esInteractivo(t.tipo)" class="bg-slate-900 p-4 rounded-2xl border border-slate-700 space-y-3">
            <div class="text-xs text-emerald-300 font-bold">Eres el capitán: escribe la respuesta cuando tu equipo te la dé.</div>
            <input [(ngModel)]="respuesta" (keyup.enter)="enviar()" [placeholder]="placeholderRespuesta(t.tipo)"
                   class="w-full bg-slate-800 border-2 border-slate-600 rounded-xl px-4 py-2.5 text-white focus:outline-none focus:border-cyan-400" />
            <button (click)="enviar()" [disabled]="!respuesta.trim()"
                    class="w-full bg-emerald-500 hover:bg-emerald-400 disabled:bg-slate-600 text-slate-950 font-black py-2 rounded-lg uppercase text-xs tracking-wide">
              Enviar respuesta
            </button>
          </div>

          <div *ngIf="(!esCapitan || soloCapitan) && t.tipo !== 'palabra'" class="bg-slate-900 p-4 rounded-2xl border border-cyan-700 space-y-2">
            <div class="text-xs uppercase text-cyan-300 font-bold">Tu pista (solo para ti)</div>
            <div *ngIf="t.tipo === 'fraude'" class="inline-block text-xs font-bold px-2 py-1 rounded-lg bg-slate-800 border border-slate-600">{{ etiquetaNorma }}</div>

            <!-- Pista visual del metro: líneas dibujadas -->
            <div *ngIf="t.tipo === 'metro'" class="space-y-3">
              <ng-container *ngFor="let p of lineasMetro">
                <div *ngIf="p.tipo === 'linea'" class="space-y-1" [class.opacity-40]="p.cerrada">
                  <div class="text-xs text-slate-300">Línea {{ p.color }} <span *ngIf="p.cerrada" class="text-rose-400 font-bold">· CERRADA por obras: no se puede usar</span></div>
                  <div class="flex flex-wrap items-center gap-1">
                    <ng-container *ngFor="let e of p.estaciones; let last = last">
                      <span class="px-2 py-1 rounded-full text-xs font-bold text-white" [ngClass]="colorLinea(p.color)">{{ e }}</span>
                      <span *ngIf="!last" class="h-1 w-3 rounded" [ngClass]="colorLinea(p.color)"></span>
                    </ng-container>
                  </div>
                </div>
                <div *ngIf="p.tipo === 'hecho'" class="text-sm text-slate-200">• {{ p.texto }}</div>
              </ng-container>
            </div>

            <!-- Pista visual del mapa -->
            <div *ngIf="t.tipo === 'mapa'" class="space-y-2 flex flex-col items-center">
              <div class="grid gap-[3px] w-full max-w-xs" [style.grid-template-columns]="'repeat(' + tableroMapaN + ', minmax(0, 1fr))'">
                <div *ngFor="let c of tableroAyudante" class="aspect-square w-full rounded flex items-center justify-center text-[11px] font-black" [ngClass]="c.clase">{{ c.texto }}</div>
              </div>
              <div class="text-[11px] text-slate-500">Solo ves tu parte: el resto está tapado. Oscuro = muro · Claro = paso libre</div>
            </div>

            <!-- Pista visual de pinta y deslizante: filas dibujadas -->
            <div *ngIf="t.tipo === 'pinta' || t.tipo === 'deslizante'" class="space-y-2">
              <div *ngFor="let f of filasPista" class="flex items-center gap-2">
                <span class="text-xs text-slate-400 w-14">Fila {{ f.indice }}</span>
                <div class="flex gap-1">
                  <div *ngFor="let c of f.celdas" class="w-8 h-8 rounded flex items-center justify-center text-xs font-black"
                       [ngClass]="t.tipo === 'pinta' ? colorPintura(c) : (c === 0 ? 'bg-slate-950' : 'bg-cyan-600 text-white')">{{ t.tipo === 'deslizante' && c !== 0 ? c : '' }}</div>
                </div>
              </div>
            </div>

            <div *ngIf="t.tipo === 'fraude'" class="space-y-2">
              <div *ngFor="let r of reglasFraude" class="flex flex-wrap items-center gap-3 bg-slate-950 rounded-xl px-3 py-2 border border-slate-700">
                <span class="text-xs font-black uppercase" [ngClass]="r.v === 'A' ? 'text-emerald-300' : 'text-rose-300'">{{ r.v === 'A' ? 'Aceptar si' : 'Rechazar si' }}</span>
                <span *ngIf="r.forma" class="flex items-center gap-1 text-xs font-bold text-white">
                  <span class="w-5 h-5 bg-slate-300 inline-block" [ngClass]="formaClase(r)" [style.clip-path]="r.forma === 'triangular' ? 'polygon(50% 0, 100% 100%, 0 100%)' : null"></span>
                  {{ r.forma }}
                </span>
                <span *ngIf="r.color" class="flex items-center gap-1 text-xs font-bold text-white">
                  <span class="w-5 h-5 rounded-full inline-block" [ngClass]="colorClase(r)"></span>
                  {{ r.color }}
                </span>
                <span *ngIf="r.arandela !== undefined" class="flex items-center gap-1 text-xs font-bold text-white">
                  <span class="w-5 h-5 rounded-full border-4 inline-block" [ngClass]="r.arandela ? 'border-white' : 'border-slate-500 border-dashed'"></span>
                  {{ r.arandela ? 'con arandela' : 'sin arandela' }}
                </span>
              </div>
            </div>

            <div *ngIf="t.tipo === 'reactor' && miOwner >= 0" class="space-y-3">
              <div class="text-xs text-slate-400">Tus controles. Tu capitán te dirá a qué posición ponerlo. Gira hasta esa posición.</div>
              <div *ngFor="let c of controlesMios" class="flex flex-wrap items-center gap-3 bg-slate-950 rounded-xl px-3 py-2 border border-slate-700">
                <div>
                  <div class="text-sm font-black text-white">{{ c.icono }} {{ c.nombre }}</div>
                  <div *ngIf="c.alerta" class="text-[11px] text-cyan-200">Pertenece a: <b>{{ c.alerta }}</b></div>
                  
                  
                </div>
                <div class="flex gap-1">
                  <span *ngFor="let k of posiciones" class="w-6 h-6 rounded-full text-xs font-black flex items-center justify-center border-2"
                        [ngClass]="k === c.pos ? 'bg-gradient-to-br from-cyan-300 to-cyan-500 text-slate-950 border-cyan-200 shadow-[0_0_12px_rgba(34,211,238,0.6)] scale-110' : 'border-slate-600 text-slate-400 bg-slate-900'">{{ k + 1 }}</span>
                </div>
                <button (click)="tocarControl(c.id)" class="ml-auto bg-gradient-to-br from-cyan-400 to-cyan-600 hover:brightness-110 text-slate-950 font-black px-4 py-2 rounded-xl text-xs uppercase shadow-[0_0_14px_rgba(34,211,238,0.4)] active:scale-95 transition">↻ Girar</button>
              </div>
            </div>

            <div *ngIf="t.tipo === 'simon' && misFilasSimon.length" class="space-y-3">
              <div class="text-xs text-slate-400">Tu parte. Cuando el capitán diga un código y un color, busca ese código y mira el color que le toca.</div>
              <div *ngFor="let g of simonGruposAyudante; trackBy: trackSimonGrupo" class="bg-slate-950 rounded-2xl border-2 border-slate-700 p-3 space-y-2">
                <div class="text-center text-2xl font-black text-cyan-300 tracking-widest">{{ g.codigo }}</div>
                <div class="grid grid-cols-2 gap-2">
                  <div *ngFor="let f of g.filas" class="flex items-center justify-center gap-2 bg-slate-900 rounded-xl py-2">
                    <div class="flex flex-col items-center"><span class="text-2xl">{{ simonEmoji(f.entrada) }}</span><span class="text-[10px] text-slate-400">{{ f.entrada }}</span></div>
                    <span class="text-slate-400 font-black">→</span>
                    <div class="flex flex-col items-center"><span class="text-2xl">{{ simonEmoji(f.salida) }}</span><span class="text-[10px] font-bold text-white">{{ f.salida }}</span></div>
                  </div>
                </div>
              </div>
            </div>

            <div *ngIf="t.tipo === 'simon' && !misFilasSimon.length" class="text-sm text-slate-300">Ahora mismo no tienes filas en la tabla. Espera a que el capitán pida un código.</div>

            <div *ngIf="t.tipo === 'quien' && (misEntradasQVP.pantalla.length || misEntradasQVP.botones.length)" class="space-y-3">
              <div class="text-xs text-slate-400">Tu parte del manual. Cuando el capitán diga una palabra o una etiqueta, respóndele con lo que tengas.</div>
              <div class="bg-slate-950 rounded-xl p-2 border border-slate-700 grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-xs">
                <div class="font-black text-slate-300 uppercase col-span-full">Pantalla → botón a leer</div>
                <div *ngFor="let e of misEntradasQVP.pantalla" class="bg-slate-900 rounded-lg px-2 py-1.5 flex items-center justify-between gap-2"><span class="font-black text-white text-sm truncate">{{ e.palabra }}</span><div class="grid grid-cols-3 gap-[2px] shrink-0"><span *ngFor="let k of [1, 2, 3, 4, 5, 6, 7, 8, 9]" class="w-2.5 h-2.5 rounded-[2px] border" [ngClass]="k === e.pos ? 'bg-cyan-400 border-cyan-200' : 'border-slate-600'"></span></div></div>
              </div>
              <div class="bg-slate-950 rounded-xl p-3 border border-slate-700 space-y-2 text-xs">
                <div class="font-black text-slate-300 uppercase">Etiqueta → orden de pulsado</div>
                <details *ngFor="let e of misEntradasQVP.botones" class="bg-slate-900 rounded-xl px-3 py-2 group"><summary class="flex items-center justify-between cursor-pointer list-none"><span class="font-black text-white">{{ e.etiqueta }}</span><span class="text-[11px] text-slate-400 group-open:hidden">ver orden ▾</span></summary><div class="flex flex-wrap gap-1 mt-2"><span *ngFor="let w of e.lista; let k = index" class="px-2 py-0.5 rounded-md text-[11px]" [ngClass]="k === 0 ? 'bg-cyan-500 text-slate-950 font-black' : 'bg-slate-800 text-slate-300'"><span class="text-[9px] text-slate-500 mr-1">{{ k + 1 }}</span>{{ w }}</span></div></details>
              </div>
            </div>

            <div *ngIf="t.tipo === 'grua' && misControlesGrua.length" class="space-y-3">
              <div class="flex items-center gap-3 bg-slate-950 rounded-xl p-3 border border-slate-700">
                <div class="flex flex-col gap-1">
                  <div *ngFor="let nivel of gruaNiveles" class="w-16 h-5 rounded text-[10px] flex items-center justify-center" [ngClass]="gruaAltura === nivel ? 'bg-cyan-400 text-slate-950 font-black' : 'bg-slate-800 text-slate-500'">{{ nivel === 2 ? 'Alto' : nivel === 1 ? 'Medio' : 'Suelo' }}</div>
                </div>
                <div class="text-xs text-slate-200 space-y-1">
                  <div>🏗️ Cable: <b>{{ gruaTextoAltura }}</b></div>
                  <div>📦 Caja: <b>{{ gruaCaja }}</b></div>
                  <div class="text-cyan-200">💡 {{ gruaPista }}</div>
                </div>
              </div>

              <div class="text-xs text-slate-400">Tus controles. Muévelos cuando tu capitán te lo pida.</div>
              <div *ngFor="let c of misControlesGrua; trackBy: trackGrua" class="bg-slate-950 rounded-xl p-3 border border-slate-700">
                <button (click)="accionGrua(c.accion)" class="w-full bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black px-4 py-3 rounded-lg text-sm">{{ c.nombre }}</button>
              </div>
            </div>

            <div *ngIf="t.tipo === 'cocina' && misControlesCocina.length" class="space-y-3">
              <div class="text-xs text-slate-400">Tus controles. Cuando tu capitán te lo pida, echa o ajusta.</div>
              <div *ngFor="let c of misControlesCocina; trackBy: trackCocina" class="bg-slate-900 rounded-2xl p-4 border-2 border-slate-700 flex items-center gap-3 flex-wrap">
                <ng-container *ngIf="esIngrediente(c.id); else fuego">
                  <div class="w-full flex items-center gap-3">
                    <div class="text-4xl">{{ iconoIngrediente(c.nombre) }}</div>
                    <div class="text-base font-black text-white">{{ c.nombre }}</div>
                  </div>
                  <div class="flex gap-2 w-full">
                    <button (click)="accionCocina({ tipo: 'ingrediente', i: c.id, sarten: 0 })" class="flex-1 bg-orange-500 hover:bg-orange-400 text-slate-950 font-black px-3 py-3 rounded-xl text-sm">🍳 Fuego 1</button>
                    <button (click)="accionCocina({ tipo: 'ingrediente', i: c.id, sarten: 1 })" class="flex-1 bg-orange-500 hover:bg-orange-400 text-slate-950 font-black px-3 py-3 rounded-xl text-sm">🍳 Fuego 2</button>
                  </div>
                </ng-container>
                <ng-template #fuego>
                  <div class="flex-1">
                    <div class="text-base font-black text-white">🍳 {{ c.nombre }}</div>
                    <div class="flex flex-wrap gap-1 mt-2">
                      <span *ngFor="let k of llamaSlots" class="w-5 h-5 rounded-full border-2" [ngClass]="k < nivelDe(c.id) ? 'bg-orange-500 border-orange-300' : 'bg-slate-950 border-slate-700'"></span>
                    </div>
                  </div>
                  <div class="flex gap-2">
                    <button (click)="accionCocina({ tipo: 'fuego', f: indiceFuego(c.id), delta: -1 })" class="w-12 h-12 rounded-full bg-slate-700 hover:bg-slate-600 text-white font-black text-xl">−</button>
                    <button (click)="accionCocina({ tipo: 'fuego', f: indiceFuego(c.id), delta: 1 })" class="w-12 h-12 rounded-full bg-orange-500 hover:bg-orange-400 text-slate-950 font-black text-xl">+</button>
                  </div>
                </ng-template>
              </div>
            </div>

            <div *ngIf="t.tipo === 'barco' && misRemos.length" class="space-y-3">
              <div class="text-xs text-slate-400">Tu remo. Rema cuando tu capitán te lo pida.</div>
              <div *ngFor="let r of misRemos; trackBy: trackRemo" class="w-full max-w-sm mx-auto">
                <button (click)="remar(r.lado)" class="group w-full flex items-center justify-center gap-4 py-4 rounded-2xl bg-gradient-to-br from-cyan-400 to-cyan-600 text-slate-950 shadow-[0_0_20px_rgba(34,211,238,0.35)] active:scale-95 transition hover:brightness-110"><span class="flex items-center justify-center w-12 h-12 rounded-full bg-slate-950/25 text-3xl font-black">{{ flechaRemo(r.lado) }}</span><span class="text-base font-black">{{ r.texto }}</span></button>
              </div>
            </div>

            <div *ngIf="t.tipo === 'semaforo' && misAproximaciones.length" class="space-y-3">
              <div class="text-xs text-slate-400">Tu semáforo. Cámbialo cuando tu capitán te lo pida.</div>
              <div *ngFor="let a of misAproximaciones; trackBy: trackIdx" class="bg-slate-950 rounded-xl p-3 border border-slate-700 flex items-center gap-3">
                <span class="w-6 h-6 rounded-full" [ngClass]="colorLuz(semaforoLuces[a])"></span>
                <button (click)="cambiarSemaforo(a)" class="ml-auto bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black px-3 py-2 rounded-lg text-sm">Cambiar luz</button>
              </div>
            </div>

            <div *ngIf="t.tipo === 'puntero' && misRolesPuntero.length" class="space-y-3">
              <div class="text-xs text-slate-400">Tu control. Mueve solo cuando tu capitán te lo pida.</div>
              <div *ngFor="let r of misRolesPuntero; trackBy: trackRolId" class="bg-slate-950 rounded-xl p-3 border border-slate-700 space-y-2">
                
                
                <div class="flex flex-wrap gap-2">
                  <button *ngFor="let b of r.botones" (click)="pulsarPuntero(b.mov)" class="bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black px-3 py-2 rounded-lg text-sm">{{ b.texto }}</button>
                </div>
              </div>
            </div>

            <div *ngIf="t.tipo === 'fraude' && !reglasFraude.length" class="text-sm text-white whitespace-pre-line">{{ miPista || 'No tienes normas en este tramo.' }}</div>

            <!-- Símbolos de la secuencia: tarjetas con su valor -->
            <div *ngIf="t.tipo === 'secuencia'" class="space-y-3">
              <div class="text-xs text-slate-400">Cuando el capitán pida un símbolo, dile su valor.</div>
              <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <div *ngFor="let s of simbolosMios" class="flex items-center gap-3 bg-slate-950 rounded-xl p-2 border border-slate-700">
                  <div class="w-11 h-11 rounded-xl bg-gradient-to-br from-slate-700 to-slate-900 border border-slate-600 flex items-center justify-center text-xl text-white" style="font-variant-emoji: text">{{ s.g }}</div>
                  <div class="flex-1 text-right">
                    <div class="text-[10px] uppercase text-slate-500">vale</div>
                    <div class="text-xl font-black text-cyan-300">{{ s.valor }}</div>
                  </div>
                </div>
              </div>
            </div>

            <!-- Pista de texto para el resto de minijuegos -->
            <div *ngIf="t.tipo !== 'mapa' && t.tipo !== 'metro' && t.tipo !== 'pinta' && t.tipo !== 'deslizante' && t.tipo !== 'fraude' && t.tipo !== 'reactor' && t.tipo !== 'puntero' && t.tipo !== 'semaforo' && t.tipo !== 'barco' && t.tipo !== 'cocina' && t.tipo !== 'grua' && t.tipo !== 'quien' && t.tipo !== 'simon' && t.tipo !== 'secuencia' && t.tipo !== 'palabras' && t.tipo !== 'subasta'" class="text-sm text-white whitespace-pre-line">{{ miPista }}</div>
            <div class="text-xs text-slate-500">Dásela a tu capitán. Solo él ve el panel y responde.</div>
          </div>
        </ng-container>

        <div *ngIf="!enEquipoActivo && miEquipoId && t.tipo !== 'palabras' && t.tipo !== 'subasta' && t.tipo !== 'precio'" class="text-center text-sm text-slate-400">
          👀 Observas el turno del otro equipo. Después te toca a ti, con otra versión de este minijuego.
        </div>

        <div *ngIf="error" class="p-2 bg-rose-900/30 border border-rose-600 rounded-lg text-rose-300 text-xs text-center">⚠️ {{ error }}</div>
      </ng-container>

      <!-- Marcador -->
      <div *ngIf="est && est.fase !== 'esperando'" class="bg-slate-900 p-3 rounded-2xl border border-slate-700">
        <div class="text-xs uppercase text-slate-400 tracking-wider mb-2">Marcador (rondas ganadas)</div>
        <div class="grid grid-cols-2 gap-2 text-center">
          <div *ngFor="let eq of equipos" class="bg-slate-800 rounded-lg p-2">
            <div class="text-xs text-slate-300">{{ eq.nombre }}</div>
            <div class="text-xl font-black text-yellow-300">{{ est.puntos[eq.id] || 0 }}</div>
            <div class="text-[11px] text-slate-300">Esta ronda: {{ aciertosRonda[eq.id] || 0 }}</div>
            <div class="text-[11px] text-slate-400">Aciertos totales: {{ est.aciertosTotales[eq.id] || 0 }}</div>
          </div>
        </div>
      </div>

      <!-- Final -->
      <div *ngIf="est && est.fase === 'terminado'" class="bg-slate-900 p-5 rounded-2xl border-2 border-yellow-400 text-center space-y-2">
        <div class="text-xs uppercase text-slate-400">Partida terminada</div>
        <div class="text-xl font-black text-yellow-300">
          {{ est.ganadorEquipoId ? '🏆 Gana ' + nombreEquipo(est.ganadorEquipoId) : '🤝 Empate' }}
        </div>
      </div>

      <div *ngIf="isAdmin && est && est.fase !== 'esperando'" class="text-center">
        <button (click)="reiniciar()"
                class="bg-orange-500 hover:bg-orange-400 text-slate-950 font-black px-4 py-2 rounded-xl uppercase text-xs tracking-wide">
          🔄 Reiniciar minijuegos
        </button>
      </div>
    </div>
  `
})
export class MinijuegosEquiposComponent implements OnInit, OnDestroy {
  @Input() sala: Sala | null = null;
  @Input() currentName: string | null = null;
  @Input() isAdmin = false;

  readonly nombreMinijuego = NOMBRE_MINIJUEGO;
  // Salidas del navegador durante un turno: pestaña oculta, o ventana que pierde el foco (indicativo)
  private ultimaSalida = 0;
  private salidasListener = (() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return null;
    const alOcultarPestana = () => { if (document.visibilityState === 'hidden') this.reportarSalida('pestana'); };
    const alPerderFoco = () => { if (document.visibilityState === 'visible') this.reportarSalida('ventana'); };
    document.addEventListener('visibilitychange', alOcultarPestana);
    window.addEventListener('blur', alPerderFoco);
    return true;
  })();
  respuesta = '';
  error: string | null = null;
  ahora = Date.now();
  readonly todosLosJuegos = TIPOS_MINIJUEGO;
  /** Minijuegos sin terminar: se muestran deshabilitados y al final de su sección. */
  readonly juegosEnDesarrollo: string[] = ['balanza', 'grua', 'mezcla', 'pinta', 'puntero', 'reactor'];
  /** Minijuegos marcados por defecto al crear la sala. */
  readonly juegosInicialmente: string[] = ['barco', 'secuencia', 'simon', 'ranking', 'linea', 'palabra', 'dibujo', 'precio', 'palabras'];
  /** Agrupa los minijuegos del desplegable: con capitán, debate de equipo con capitán que decide, y todo el equipo a la vez. */
  readonly gruposJuegos: { id: string; titulo: string; juegos: any[] }[] = [
    { id: 'capitan', titulo: '👑 Con capitán (el equipo le da pistas)', juegos: this.ordenarConPendientes(['secuencia', 'cableado', 'mapa', 'metro', 'pinta', 'mezcla', 'balanza', 'fraude', 'reactor', 'puntero', 'barco', 'cocina', 'grua', 'quien', 'simon']) },
    { id: 'debate', titulo: '🗣️ Todo el equipo debate, el capitán decide', juegos: this.ordenarAlfabetico(['palabra', 'linea', 'ranking', 'vof']) },
    { id: 'equipo', titulo: '👥 Todo el equipo a la vez', juegos: this.ordenarAlfabetico(['dibujo', 'mimica', 'palabras', 'subasta', 'ubicaciones', 'precio']) }
  ];
  rondasVofBorrador = 3;
  gruposAbiertos: Record<string, boolean> = { capitan: false, debate: false, equipo: false };
  readonly sinJuegos: any[] = [];
  toggleGrupo(id: string): void {
    this.gruposAbiertos[id] = !this.gruposAbiertos[id];
  }
  ordenarConPendientes(tipos: string[]): string[] {
    const listos = this.ordenarAlfabetico(tipos.filter(t => !this.juegosEnDesarrollo.includes(t)));
    const pendientes = this.ordenarAlfabetico(tipos.filter(t => this.juegosEnDesarrollo.includes(t)));
    return [...listos, ...pendientes];
  }
  ordenarAlfabetico(tipos: string[]): string[] {
    const limpio = (t: string) => (NOMBRE_MINIJUEGO as Record<string, string>)[t].replace(/^[^\p{L}\p{N}]+/u, '');
    return [...tipos].sort((a, b) => limpio(a).localeCompare(limpio(b), 'es'));
  }
  contarMarcadosGrupo(grupo: { juegos: any[] }): number {
    return grupo.juegos.filter(j => !!this.juegosMarcados[j]).length;
  }
  juegosVisibles(grupo: { id: string; juegos: any[] }): any[] {
    return this.gruposAbiertos[grupo.id] ? grupo.juegos : this.sinJuegos;
  }
  juegosAbiertos = false;
  juegosMarcados: Record<string, boolean> = Object.fromEntries(TIPOS_MINIJUEGO.map(t => [t, this.juegosInicialmente.includes(t)]));

/** Marca todos los juegos, o los desmarca si ya estaban todos marcados. */
  toggleTodosJuegos(): void {
    const todosMarcados = this.todosHabilitadosMarcados;
    for (const j of this.juegosHabilitados) this.juegosMarcados[j] = !todosMarcados;
  }

  /** Minijuegos que se pueden elegir (los que no están en desarrollo). */
  get juegosHabilitados(): string[] {
    return TIPOS_MINIJUEGO.filter(t => !this.juegosEnDesarrollo.includes(t));
  }

  get todosHabilitadosMarcados(): boolean {
    return this.juegosHabilitados.every(t => !!this.juegosMarcados[t]);
  }

  get juegosMarcadosCount(): number {
    return TIPOS_MINIJUEGO.filter(t => this.juegosMarcados[t]).length;
  }
  capitanBorrador: Record<string, string> = {};
  segundosBorrador = SEG_TURNO_DEFAULT;
  /** Si los ayudantes del mapa ven la S y la G (lo decide el admin al empezar). */
  mostrarMetaBorrador = true;
  /** Si Simón dice resta 5 segundos por error (por defecto no). Lo configura el admin. */
  penalizacionSimonBorrador = false;
  /** Configuración de La Palabra Más Larga dentro de los minijuegos (la elige el admin). */
  rondasPalabrasBorrador = 3;
  numLetrasPalabrasBorrador = 10;
  tiempoPalabrasBorrador = 45;
  dificultadPalabrasBorrador: 'facil' | 'media' | 'dificil' = 'facil';
  palabraPal = '';
  palabraErrPal: string | null = null;
  private palabrasSeleccionPedida = false;
  // La Subasta de Respuestas dentro del minijuego
  private http = inject(HttpClient);
  rondasSubastaBorrador = 3;
  tiempoSubastaBorrador = 45;
  dificultadSubastaBorrador: 'facil' | 'media' | 'dificil' = 'facil';
  respuestaSub = '';
  errorRespSub: string | null = null;
  private subastaSeleccionPedida = false;
  // Línea de tiempo: rango de años de los eventos (por defecto, de 1990 al año actual)
  anioActualLinea = new Date().getFullYear();
  anioDesdeLineaBorrador = 1990;
  anioHastaLineaBorrador = new Date().getFullYear();
  // El Precio Justo dentro del minijuego
  rondasPrecioBorrador = 3;
  tiempoPrecioBorrador = 45;
  apuestaPre: number | null = null;
  apuestaErrPre: string | null = null;
  private precioCalculoPedido = false;
  precioClasifAbierta = false;
  precioRondaVista = 0;
  palabrasRondaVista = '';
  subastaRondaVista = '';
  turnoRespuestaVista = '';
  juegosCargados = false;

  /** Camino que va marcando el capitán con las flechas (solo mapa). */
  recorrido: string[] = [];
  private claveTurno = '';
  private timer: any = null;

  constructor(private salaService: SalaService) {}

  ngOnInit(): void {
    this.timer = setInterval(() => {
      this.ahora = Date.now();
      this.controlarTurno();
    }, 1000);
  }

  ngOnDestroy(): void {
    clearInterval(this.timer);
  }

  get est(): EstadoMinijuegos | null {
    return this.sala?.estadoMinijuegos ?? null;
  }

  /** Aciertos de cada equipo en la ronda global en curso (solo para el marcador). */
  get aciertosRonda(): Record<string, number> {
    return this.est ? this.salaService.aciertosRondaMinijuegos(this.est) : {};
  }

  get equipos() {
    return (this.sala?.equipos || []).filter(eq => this.miembros(eq.id).length > 0);
  }

  get miEquipoId(): string | null {
    return (this.sala?.jugadores || []).find(j => j.nombre === this.currentName)?.equipoId ?? null;
  }

  get esCapitan(): boolean {
    const t = this.est?.turno;
    return !!t && this.est!.capitanes[t.equipoId] === this.currentName;
  }

  get enEquipoActivo(): boolean {
    const t = this.est?.turno;
    return !!t && this.miEquipoId === t.equipoId;
  }

  get segundosRestantes(): number {
    const t = this.est?.turno;
    if (!t) return 0;
    return Math.max(0, Math.ceil((t.finMs - this.ahora) / 1000));
  }

  get soloCapitan(): boolean {
    const t = this.est?.turno;
    return !!t && this.esCapitan && this.ayudantes(t.equipoId).length === 0;
  }

  /** Pista que ve este jugador. En el fraude, solo las normas vigentes en cada momento. */
  get miPista(): string {
    const base = this.miPistaBase;
    if (this.est?.turno?.tipo !== 'fraude') return base;
    const norma = this.cambioNormaActivo ? 'B' : 'A';
    return base.split('\n').filter(l => { try { return JSON.parse(l).n === norma; } catch { return true; } }).join('\n');
  }

  /** Normas del fraude que ve este ayudante, ya parseadas (solo las vigentes). */
  get reglasFraude(): any[] {
    return this.miPista.split('\n').map(l => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(r => !!r);
  }

  /** Posiciones posibles de un control del reactor. */
  readonly posiciones = [0, 1, 2];

  /** Dueño del reactor (ayudante) de este jugador: su posición entre los ayudantes, o -1. */
  get miOwner(): number {
    const t = this.est?.turno;
    if (!t) return -1;
    const ayudantes = this.ayudantes(t.equipoId);
    const i = ayudantes.indexOf(this.currentName || '');
    if (i >= 0) return i;
    return this.esCapitan && ayudantes.length === 0 ? 0 : -1;
  }

  get controlesMios(): any[] {
    const owner = this.miOwner;
    return (this.estadoJuego?.controles || []).filter((c: any) => c.owner === owner);
  }

  get pistasReactorMias(): any[] {
    return this.miPistaBase.split('\n').map(l => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(p => !!p);
  }

  /** Presión del turno: tiempo que queda sobre el total. */
  get presionPct(): number {
    const t = this.est?.turno;
    if (!t || !t.inicioMs || !t.finMs) return 100;
    const total = t.finMs - t.inicioMs;
    if (total <= 0) return 100;
    return Math.max(0, Math.min(100, ((t.finMs - this.ahora) / total) * 100));
  }

  /** Alertas del reactor con su estado en este momento. */
  get alertasReactor(): any[] {
    if (this.est?.turno?.tipo !== 'reactor') return [];
    const st = this.estadoJuego;
    const t0 = typeof st?.t0 === 'number' ? st.t0 : null;
    const transcurrido = t0 === null ? 0 : (this.ahora - t0) / 1000;
    return (st?.alertas || []).map((a: any) => ({
      texto: a.texto,
      resuelta: a.resuelta,
      activa: transcurrido >= a.aparecerEn,
      faltan: Math.max(0, Math.ceil(a.aparecerEn - transcurrido)),
      hace: Math.max(0, Math.floor(transcurrido - a.aparecerEn)),
      chuleta: (a.reqs || []).map((r: any) => { const c = (st?.controles || []).find((x: any) => x.id === r.control); return { tipo: c?.tipo, pos: r.pos + 1, ok: c?.pos === r.pos }; }),
      requisito: (() => { const p = PROTOCOLO_REACTOR.find(x => x.tipo === a.tipo); return p ? `${p.icono} ${(a.reqs || []).length} ${p.control}${(a.reqs || []).length > 1 ? 's' : ''} en la posición ${p.pos}` : ''; })(),
      tipo: a.tipo,
      total: (a.reqs || []).length,
      listos: (a.reqs || []).filter((r: any) => (st?.controles || []).find((c: any) => c.id === r.control)?.pos === r.pos).length
    }));
  }

/** Pista que corresponde a un control concreto de este ayudante (qué alerta sirve y en qué posición). */
  pistaDe(c: any): any {
    return this.pistasReactorMias.find(p => p.control === c.id) || null;
  }

/** Todas las pistas que hablan de un control concreto de este ayudante. */
  pistasDe(c: any): any[] {
    return this.pistasReactorMias.filter(p => p.control === c.id);
  }

  /** Una posición está descartada si alguna pista de ese control dice que NO está ahí. */
  excluidaDe(c: any, k: number): boolean {
    return this.pistasDe(c).some(p => p.excluye === k + 1);
  }

/** Protocolo de seguridad (visible para todos). */
  get protocolo(): any[] {
    return PROTOCOLO_REACTOR;
  }

  async tocarControl(id: string): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.error = null;
    const ok = await this.salaService.accionControlMinijuego(this.sala.codigo, this.currentName, id);
    if (!ok) this.error = 'No se pudo girar el control.';
  }

  /** Diana del puntero láser: tablero, cursor y potencia. */
  readonly punteroRoles = [
    { id: 0, nombre: '◀ Izquierda', botones: [{ mov: 'izq', texto: '◀ Izquierda' }] },
    { id: 1, nombre: 'Derecha ▶', botones: [{ mov: 'der', texto: 'Derecha ▶' }] },
    { id: 2, nombre: '▲ Arriba', botones: [{ mov: 'arriba', texto: '▲ Arriba' }] },
    { id: 3, nombre: '▼ Abajo', botones: [{ mov: 'abajo', texto: '▼ Abajo' }] }
  ];

  get punteroN(): number {
    return this.estadoJuego?.n ?? 5;
  }

  get punteroDentro(): boolean {
    const s = this.estadoJuego;
    return !!s && s.cursor?.x === s.target?.x && s.cursor?.y === s.target?.y;
  }

/** Casillas del tablero: muros, minas, salida, diana y cursor. */
  get punteroCeldas(): { icono: string; clase: string }[] {
    const s = this.estadoJuego;
    const N = this.punteroN;
    const celdas: { icono: string; clase: string }[] = [];
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const muro = !!s?.muros?.[y]?.[x];
        const mina = (s?.minas || []).some((m: any) => m.x === x && m.y === y);
        const diana = s?.target?.x === x && s?.target?.y === y;
        const cursor = s?.cursor?.x === x && s?.cursor?.y === y;
        const salida = s?.inicio?.x === x && s?.inicio?.y === y;
        let icono = '';
        if (cursor) icono = '🔴';
        else if (diana) icono = '🎯';
        else if (mina) icono = '💣';
        else if (salida) icono = '🏁';
        const clase = muro ? 'bg-slate-950 border-slate-800' : (diana ? 'bg-emerald-900/60 border-emerald-500' : 'bg-slate-800 border-slate-700');
        celdas.push({ icono, clase });
      }
    }
    return celdas;
  }

  get punteroAviso(): string {
    const a = this.estadoJuego?.aviso;
    return a === 'mina' ? '💥 ¡Mina! Vuelta a la salida' : a === 'muro' ? '🧱 Muro: el cursor se para' : '';
  }

  get punteroCeldasAntiguo(): { icono: string; clase: string }[] {
    const s = this.estadoJuego;
    const N = this.punteroN;
    const celdas: { icono: string; clase: string }[] = [];
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const esDiana = s?.target?.x === x && s?.target?.y === y;
        const esCursor = s?.cursor?.x === x && s?.cursor?.y === y;
        celdas.push({
          icono: esCursor ? '🔴' : (esDiana ? '🎯' : ''),
          clase: esDiana ? 'bg-emerald-900/60 border-emerald-500' : 'bg-slate-800 border-slate-700'
        });
      }
    }
    return celdas;
  }

  /** Lista de quién tiene cada control ahora mismo (lo ve todo el equipo). */
  get punteroTitulares(): { rol: string; nombre: string }[] {
    const t = this.est?.turno;
    const s = this.estadoJuego;
    if (!t || !s) return [];
    const duenos = this.duenosPuntero(t.equipoId);
    return this.punteroRoles.map(r => ({ rol: r.nombre, nombre: duenos[((s.rot || 0) + r.id) % duenos.length] || '—' }));
  }

  /** Controles que tiene este jugador ahora mismo. */
  get misRolesPuntero(): any[] {
    const t = this.est?.turno;
    const s = this.estadoJuego;
    if (!t || !s || t.tipo !== 'puntero') return [];
    const duenos = this.duenosPuntero(t.equipoId);
    const yo = duenos.indexOf(this.currentName || '');
    if (yo < 0) return [];
    return this.punteroRoles
      .filter(r => ((s.rot || 0) + r.id) % duenos.length === yo);
  }

  private duenosPuntero(equipoId: string): string[] {
    const ayudantes = this.ayudantes(equipoId);
    return ayudantes.length ? ayudantes : [this.est?.capitanes?.[equipoId] || ''];
  }

  trackRolId(_: number, r: any): number {
    return r.id;
  }

  /** Línea de tiempo: estado de la línea actual (null si el turno no es de este juego). */
  get lineaEstado(): any {
    const t: any = this.est?.turno;
    return t && t.tipo === 'linea' && t.estadoJ ? JSON.parse(t.estadoJ) : null;
  }

  get lineaItems(): any[] {
    return this.lineaEstado?.items || [];
  }

  get lineaResuelto(): boolean {
    return !!this.lineaEstado?.resuelto;
  }

  get lineaNivel(): number {
    const t: any = this.est?.turno;
    return t?.nivel || 1;
  }

  get lineaAciertosEtapa(): number {
    return this.lineaEstado?.aciertosEtapa || 0;
  }

  lineaClase(i: number): string {
    const e = this.lineaEstado;
    if (!e || !e.estado) return 'border-slate-700';
    return e.estado[i] ? 'border-emerald-500' : 'border-rose-500';
  }

  /** Carga el banco de eventos de la línea de tiempo. */
  async cargarEventosLinea(): Promise<any[]> {
    try {
      return await firstValueFrom(this.http.get<any[]>('assets/linea-tiempo/eventos.json'));
    } catch {
      return [];
    }
  }

  async moverLinea(i: number, dir: number): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.error = null;
    const ok = await this.salaService.moverLineaMinijuego(this.sala.codigo, this.currentName, i, dir);
    if (!ok) this.error = 'No se ha podido mover ese evento.';
  }

  /** Arrastre de un evento: el evento sigue al dedo o al ratón y los demás se apartan para hacer sitio. */
  arrastre: { desde: number; destino: number; dy: number; startY: number; rowH: number } | null = null;

  trackLinea(_: number, it: any): string {
    return it.id;
  }

  iniciarArrastre(ev: PointerEvent, i: number): void {
    if (!this.puedeOrdenarActual || this.ordenResuelto) return;
    const handle = ev.currentTarget as HTMLElement;
    handle.setPointerCapture(ev.pointerId);
    const fila = handle.closest('[data-idx]') as HTMLElement | null;
    const rowH = (fila?.offsetHeight || 56) + 8;
    this.arrastre = { desde: i, destino: i, dy: 0, startY: ev.clientY, rowH };
    ev.preventDefault();
  }

  moverArrastre(ev: PointerEvent): void {
    const a = this.arrastre;
    if (!a) return;
    const n = this.itemsOrdenables.length;
    const dy = ev.clientY - a.startY;
    const destino = Math.min(n - 1, Math.max(0, a.desde + Math.round(dy / a.rowH)));
    this.arrastre = { ...a, dy, destino };
  }

  soltarArrastre(): void {
    const a = this.arrastre;
    this.arrastre = null;
    if (a && a.destino !== a.desde && this.sala && this.currentName) {
      if (this.est?.turno?.tipo === 'ranking') {
        this.salaService.reordenarRankingMinijuego(this.sala.codigo, this.currentName, a.desde, a.destino);
      } else {
        this.salaService.reordenarLineaMinijuego(this.sala.codigo, this.currentName, a.desde, a.destino);
      }
    }
  }

  esArrastrado(i: number): boolean {
    return !!this.arrastre && this.arrastre.desde === i;
  }

  /** Transformación de cada fila: la arrastrada sigue al puntero; las que están en medio se apartan. */
  rowTransform(i: number): string | null {
    const a = this.arrastre;
    if (!a) return null;
    if (i === a.desde) return `translateY(${a.dy}px) scale(1.03)`;
    if (a.destino > a.desde && i > a.desde && i <= a.destino) return `translateY(${-a.rowH}px)`;
    if (a.destino < a.desde && i >= a.destino && i < a.desde) return `translateY(${a.rowH}px)`;
    return null;
  }

  transicionFila(i: number): string {
    return this.esArrastrado(i) ? 'none' : 'transform 150ms ease';
  }

  // Dibújalo: estado del dibujo y de la validación
  dibActual: number[][] = [];
  dibDibujando = false;
  dibDecisiones: boolean[] = [];

  get dibPanel(): any {
    const t: any = this.est?.turno;
    return t && (t.tipo === 'dibujo' || t.tipo === 'mimica') ? t.panel : null;
  }

  get dibValidando(): boolean {
    const t: any = this.est?.turno;
    if (!t || (t.tipo !== 'dibujo' && t.tipo !== 'mimica')) return false;
    return !!t.validando || ((t.reclamadas || []).length > 0 && this.ahora >= t.finMs);
  }

  get dibValidado(): boolean {
    const t: any = this.est?.turno;
    return !!(t && t.validado);
  }

  /** Evita confirmar la validación justo al aparecer (un toque al soltar podría caer sobre el botón). */
  get dibConfirmarListo(): boolean {
    const t: any = this.est?.turno;
    return !!t && this.ahora >= t.finMs + 1500;
  }

  get dibReclamadas(): any[] {
    const t: any = this.est?.turno;
    return t && (t.tipo === 'dibujo' || t.tipo === 'mimica') ? (t.reclamadas || []) : [];
  }

  get dibPuedeValidar(): boolean {
    const t: any = this.est?.turno;
    if (!t) return false;
    const caps: Record<string, string> = this.est?.capitanes || {};
    const rival = Object.keys(caps).find(e => e !== t.equipoId);
    return (!!rival && caps[rival] === this.currentName) || !!this.isAdmin;
  }

  get dibTrazos(): { p: string; c: string; g: number }[] {
    return ((this.dibPanel?.trazos || []) as { c: string; g?: number; p: number[][] }[]).map(tr => ({ p: tr.p.map(q => q.join(',')).join(' '), c: tr.c, g: tr.g || 4 }));
  }

  get dibActualStr(): string {
    return this.dibActual.map(p => p.join(',')).join(' ');
  }

  private dibXY(ev: PointerEvent): number[] {
    const svg = ev.currentTarget as unknown as SVGSVGElement;
    const r = svg.getBoundingClientRect();
    return [Math.round((ev.clientX - r.left) / r.width * 400), Math.round((ev.clientY - r.top) / r.height * 500)];
  }

  dibInicio(ev: PointerEvent): void {
    if (!this.esCapitan || this.dibValidando) return;
    (ev.currentTarget as Element).setPointerCapture(ev.pointerId);
    this.dibActual = [this.dibXY(ev)];
    if (!this.dibModoBucket) this.dibDibujando = true;
  }

  dibMover(ev: PointerEvent): void {
    if (!this.dibDibujando || this.dibModoBucket) return;
    this.dibActual = [...this.dibActual, this.dibXY(ev)];
  }

  async dibFin(): Promise<void> {
    if (this.dibModoBucket && this.dibActual.length === 1) {
      // Bucket fill: circulo relleno
      const centro = this.dibActual[0];
      const radio = this.dibGrosor * 3;
      const puntos: number[][] = [];
      const numPuntos = 24;
      for (let i = 0; i < numPuntos; i++) {
        const ang = (i / numPuntos) * Math.PI * 2;
        puntos.push([centro[0] + Math.cos(ang) * radio, centro[1] + Math.sin(ang) * radio]);
      }
      puntos.push(puntos[0]);
      this.dibActual = [];
      if (this.sala && this.currentName) {
        await this.salaService.anadirTrazoDibujo(this.sala.codigo, this.currentName, { c: this.dibColor, g: 1, p: puntos });
      }
    } else if (this.dibDibujando) {
      this.dibDibujando = false;
      const trazo = this.dibActual;
      this.dibActual = [];
      if (trazo.length >= 2 && this.sala && this.currentName) {
        await this.salaService.anadirTrazoDibujo(this.sala.codigo, this.currentName, { c: this.dibColor, g: this.dibGrosor, p: trazo });
      }
    }
  }

  // Color activo y vista ampliada del lienzo
  dibPaleta = ['#111827', '#dc2626', '#2563eb', '#16a34a', '#eab308', '#ffffff'];
  dibGrosores = [2, 4, 8, 14];
  dibGrosor = 4;
  dibColor = '#111827';
  dibAmpliado = false;
  dibModoBucket = false;

  dibElegirGrosor(g: number): void {
    this.dibGrosor = g;
  }

  dibElegirColor(c: string): void {
    this.dibColor = c;
  }

  dibActivarBucket(): void {
    this.dibModoBucket = !this.dibModoBucket;
  }

  dibAbrirAmpliado(): void {
    this.dibAmpliado = true;
  }

  dibCerrarAmpliado(): void {
    this.dibAmpliado = false;
  }

  async dibDeshacer(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.deshacerTrazoDibujo(this.sala.codigo, this.currentName);
  }

  async dibTerminarTiempoAdmin(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.error = null;
    const ok = await this.salaService.terminarTiempoDibujoAdmin(this.sala.codigo, this.currentName);
    if (!ok) this.error = 'No se ha podido terminar el turno.';
  }

  async dibLimpiar(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.limpiarDibujo(this.sala.codigo, this.currentName);
  }

  async dibAcierto(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.dibDecisiones = [];
    await this.salaService.marcarAciertoDibujo(this.sala.codigo, this.currentName);
  }

  async dibPasar(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.pasarDibujo(this.sala.codigo, this.currentName);
  }

  async dibTerminar(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.dibDecisiones = [];
    await this.salaService.terminarDibujo(this.sala.codigo, this.currentName);
  }

  get dibPuntosAValidar(): number {
    return this.dibReclamadas.filter((r: any) => (r.valida ?? r.acertada)).length;
  }

  async dibMarcar(idx: number, valor: boolean): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.marcarValidacionDibujo(this.sala.codigo, this.currentName, idx, valor);
  }

  async dibConfirmarValidacion(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.dibDecisiones = [];
    await this.salaService.validarDibujo(this.sala.codigo, this.currentName);
  }

  get vofPanel(): any {
    const t: any = this.est?.turno;
    return t && t.tipo === 'vof' ? t.panel : null;
  }

  get vofEstado(): any {
    const t: any = this.est?.turno;
    return t && t.tipo === 'vof' && t.estadoJ ? JSON.parse(t.estadoJ) : null;
  }

  get vofResuelto(): boolean {
    return !!this.vofEstado?.resuelto;
  }

  get vofAcerto(): boolean {
    return !!this.vofEstado?.acierto;
  }

  responderVof(verdadero: boolean): void {
    if (!this.sala) return;
    this.salaService.responderVofMinijuego(this.sala.codigo, this.currentName || '', verdadero);
  }

  siguienteVof(): void {
    if (!this.sala) return;
    this.salaService.avanzarVofMinijuego(this.sala.codigo, this.currentName || '');
  }

  async cargarBancoVof(): Promise<any[]> {
    try {
      return await firstValueFrom(this.http.get<any[]>('assets/vof/banco.json'));
    } catch {
      return [];
    }
  }

  async cargarBancoMimica(): Promise<any[]> {
    try {
      return await firstValueFrom(this.http.get<any[]>('assets/mimica/banco.json'));
    } catch {
      return [];
    }
  }

  async cargarBancoDibujo(): Promise<any[]> {
    try {
      return await firstValueFrom(this.http.get<any[]>('assets/dibujo/banco.json'));
    } catch {
      return [];
    }
  }

  /** El admin cierra el turno de la línea de tiempo (si el capitán no puede seguir). La etapa en curso no suma puntos. */
  async terminarTurnoLinea(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    if (!window.confirm('¿Terminar el turno de este equipo? La etapa en curso no sumará puntos.')) return;
    this.error = null;
    const ok = await this.salaService.terminarTurnoLineaAdmin(this.sala.codigo, this.currentName);
    if (!ok) this.error = 'No se ha podido terminar el turno.';
  }

  async resolverLinea(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.error = null;
    await this.salaService.resolverLineaMinijuego(this.sala.codigo, this.currentName);
  }

  async avanzarLinea(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.error = null;
    await this.salaService.avanzarLineaMinijuego(this.sala.codigo, this.currentName);
  }

  /** Ranking consensuado: estado del turno (null si no es de este juego). */
  get rankingEstado(): any {
    const t: any = this.est?.turno;
    return t && t.tipo === 'ranking' && t.estadoJ ? JSON.parse(t.estadoJ) : null;
  }

  get rankingTema(): string {
    return this.rankingEstado?.tema || '';
  }

  get rankingItems(): any[] {
    return this.rankingEstado?.items || [];
  }

  get rankingResuelto(): boolean {
    return !!this.rankingEstado?.resuelto;
  }

  get rankingAciertosEtapa(): number {
    return this.rankingEstado?.aciertosEtapa || 0;
  }

  get rankingNivel(): number {
    return this.est?.turno?.nivel || 1;
  }

  /** Solo el capitán del equipo mueve y resuelve; los demás ven y debaten en voz alta. */
  get puedeOrdenarRanking(): boolean {
    return this.esCapitan;
  }

  /** Puesto correcto del elemento (1 = primero). Se muestra al resolver, sin revelar el valor. */
  rankingPuestoReal(it: any): number {
    const correctos: string[] = this.rankingEstado?.correctos || [];
    return correctos.indexOf(it.id) + 1;
  }

  rankingClase(i: number): string {
    const e = this.rankingEstado;
    if (!e || !e.estado) return 'border-slate-700';
    return e.estado[i] ? 'border-emerald-500' : 'border-rose-500';
  }

  /** Quién puede arrastrar elementos: en ranking todo el equipo; en línea de tiempo, el capitán. */
  get puedeOrdenarActual(): boolean {
    return this.est?.turno?.tipo === 'ranking' ? this.puedeOrdenarRanking : this.esCapitan;
  }

  get ordenResuelto(): boolean {
    return this.est?.turno?.tipo === 'ranking' ? this.rankingResuelto : this.lineaResuelto;
  }

  get itemsOrdenables(): any[] {
    return this.est?.turno?.tipo === 'ranking' ? this.rankingItems : this.lineaItems;
  }

  /** Carga el banco del ranking consensuado. */
  async cargarBancoRanking(): Promise<any[]> {
    try {
      return await firstValueFrom(this.http.get<any[]>('assets/ranking/banco.json'));
    } catch {
      return [];
    }
  }

  async resolverRanking(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.error = null;
    const ok = await this.salaService.resolverRankingMinijuego(this.sala.codigo, this.currentName);
    if (!ok) this.error = 'No se ha podido resolver la etapa.';
  }

  async avanzarRanking(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.error = null;
    await this.salaService.avanzarRankingMinijuego(this.sala.codigo, this.currentName);
  }

  /** El admin cierra el turno del ranking (si el equipo no puede seguir). */
  async terminarTurnoRanking(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    if (!window.confirm('¿Terminar el turno de este equipo? La etapa en curso no sumará puntos.')) return;
    this.error = null;
    const ok = await this.salaService.terminarTurnoRankingAdmin(this.sala.codigo, this.currentName);
    if (!ok) this.error = 'No se ha podido terminar el turno.';
  }

  async pulsarPuntero(mov: string): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.error = null;
    const ok = await this.salaService.accionPunteroMinijuego(this.sala.codigo, this.currentName, mov);
    if (!ok) this.error = 'Ese control no es tuyo ahora.';
  }

/** Simón dice: código, destellos y tabla propia de cada persona. */
  readonly simonColores = ['Rojo', 'Azul', 'Verde', 'Amarillo'];

  get simonCodigo(): string {
    return this.estadoJuego?.codigo ?? '';
  }

  get simonSecuencia(): any[] {
    const s = this.estadoJuego;
    // Compatibilidad: partidas en curso con destellos antiguos (solo color)
    return (s?.secuencia ?? []).map((x: any) => (typeof x === 'string' ? { color: x, codigo: s?.codigo ?? '' } : x));
  }

  get simonResueltos(): number {
    return this.estadoJuego?.resueltos ?? 0;
  }

  /** Texto del paso actual de la cadena para el capitán. */
  get simonPasoTexto(): string {
    const r = this.simonResueltos;
    const p = this.simonPulsadas;
    if (r === 0) return 'Responde el destello 1';
    return `Paso ${p + 1} de ${r + 1}: responde el destello ${p + 1}${p === r ? ' (nuevo)' : ''}`;
  }

  get simonPulsadas(): number {
    return this.estadoJuego?.pulsadas ?? 0;
  }

  simonEmoji(c: string): string {
    const mapa: Record<string, string> = { Rojo: '🔴', Azul: '🔵', Verde: '🟢', Amarillo: '🟡' };
    return mapa[c] ?? '⚪';
  }

  simonClaseBoton(c: string): string {
    return c === 'Rojo' ? 'bg-rose-400 border-rose-300' : c === 'Azul' ? 'bg-sky-400 border-sky-300' : c === 'Verde' ? 'bg-emerald-400 border-emerald-300' : 'bg-amber-300 border-amber-200';
  }

  /** Filas de la tabla que tiene este jugador (cada fila pertenece a una sola persona). */
  get misFilasSimon(): any[] {
    const t = this.est?.turno;
    const s = this.estadoJuego;
    if (!t || !s || t.tipo !== 'simon') return [];
    const duenos = this.duenosPuntero(t.equipoId);
    const yo = duenos.indexOf(this.currentName || '');
    if (yo < 0) return [];
    const n = duenos.length;
    return (s.filas || []).filter((_: any, k: number) => ((s.rot || 0) + k) % n === yo);
  }

  /** Filas del jugador agrupadas por código (en orden) y ordenadas por color dentro de cada grupo. */
  get simonGruposAyudante(): { codigo: string; filas: any[] }[] {
    const orden = this.simonColores;
    const grupos = new Map<string, any[]>();
    for (const f of this.misFilasSimon) {
      if (!grupos.has(f.codigo)) grupos.set(f.codigo, []);
      grupos.get(f.codigo)!.push(f);
    }
    return [...grupos.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([codigo, filas]) => ({ codigo, filas: [...filas].sort((x, y) => orden.indexOf(x.entrada) - orden.indexOf(y.entrada)) }));
  }

  trackSimonGrupo(_: number, g: any): string {
    return g.codigo;
  }

  /** Cuñas del aparato de Simón (cuatro cuartos del círculo). */
  readonly simonCunas = [
    { color: 'Rojo', d: 'M100,100 L100,5 A95,95 0 0 0 5,100 Z', lx: 52, ly: 52 },
    { color: 'Azul', d: 'M100,100 L195,100 A95,95 0 0 0 100,5 Z', lx: 148, ly: 52 },
    { color: 'Verde', d: 'M100,100 L5,100 A95,95 0 0 0 100,195 Z', lx: 52, ly: 148 },
    { color: 'Amarillo', d: 'M100,100 L100,195 A95,95 0 0 0 195,100 Z', lx: 148, ly: 148 }
  ];

  /** Color que se está iluminando ahora mismo (tras pulsar). */
  simonIluminado: string | null = null;

  /** Fallo reciente de Simón: se muestra un momento para que todos lo vean. */
  private simonFalloVisto = 0;
  simonFalloActivo = false;
  simonColorFallo: string | null = null;
  qvpBotonFallo: number | null = null;
  qvpExitoActivo = false;
  cocinaFalloI: number | null = null;
  cocinaFalloS: number | null = null;
  private qvpExitoVisto = 0;

  /** Detecta un fallo nuevo del módulo Simón (de los últimos 2 segundos) y lo muestra 1,5 s. */
  ngDoCheck(): void {
    // Configuración conservada tras reiniciar o terminar: se recupera la selección de juegos y los ajustes
    const E: any = this.est;
    if (!this.juegosCargados && E?.juegosElegidos) {
      this.juegosCargados = true;
      const elegidos: string[] = E.juegosElegidos;
      this.juegosMarcados = Object.fromEntries(TIPOS_MINIJUEGO.map(t => [t, elegidos.includes(t)]));
      if (E.tiempoTurnoSeg) this.segundosBorrador = E.tiempoTurnoSeg;
      this.mostrarMetaBorrador = !!E.mostrarMetaAyudantes;
      if (E.penalizacionSimonMs != null) this.penalizacionSimonBorrador = E.penalizacionSimonMs > 0;
      if (E.palabrasCfg) {
        this.rondasPalabrasBorrador = E.palabrasCfg.rondas;
        this.tiempoPalabrasBorrador = E.palabrasCfg.tiempoSeg;
        this.numLetrasPalabrasBorrador = E.palabrasCfg.numLetras;
        this.dificultadPalabrasBorrador = E.palabrasCfg.dificultad;
      }
      if (E.subastaCfg) {
        this.rondasSubastaBorrador = E.subastaCfg.rondas;
        this.tiempoSubastaBorrador = E.subastaCfg.tiempoSeg;
        this.dificultadSubastaBorrador = E.subastaCfg.dificultad;
      }
      if (E.precioCfg) {
        this.rondasPrecioBorrador = E.precioCfg.rondas;
        this.tiempoPrecioBorrador = E.precioCfg.tiempoSeg;
      }
    }
    // Al empezar un turno nuevo, la respuesta del capitán y los dígitos de secuencia vuelven vacíos
    const claveTurnoRsp = this.est?.turno ? `${this.est.turno.inicioMs}-${this.est.turno.ronda}` : '';
    if (claveTurnoRsp && claveTurnoRsp !== this.turnoRespuestaVista) {
      this.turnoRespuestaVista = claveTurnoRsp;
      this.respuesta = '';
      this.digitosRespuesta = [];
      this.digitoActivo = 0;
    }
    // La Palabra Más Larga y La Subasta: al empezar una ronda interna nueva, el campo vuelve vacío
    const clavePal = this.palabrasP ? `${this.est?.turno?.inicioMs}-${this.palabrasP.ronda}` : '';
    if (clavePal && clavePal !== this.palabrasRondaVista) {
      this.palabrasRondaVista = clavePal;
      this.palabraPal = '';
    }
    const claveSub = this.subastaS ? `${this.est?.turno?.inicioMs}-${this.subastaS.ronda}` : '';
    if (claveSub && claveSub !== this.subastaRondaVista) {
      this.subastaRondaVista = claveSub;
      this.respuestaSub = '';
    }
    // El Precio Justo: al empezar una ronda nueva, el campo de apuesta vuelve vacío
    if (this.precioP && this.precioP.ronda !== this.precioRondaVista) {
      this.precioRondaVista = this.precioP.ronda;
      this.apuestaPre = null;
    }
    // El Precio Justo: al acabar el tiempo de la ronda se calcula (una sola vez)
    const PR = this.precioP;
    if (PR?.fase === 'apostando' && (Date.now() >= PR.tiempoFin || this.precioTodosApostaron) && !this.precioCalculoPedido && this.sala && this.currentName) {
      this.precioCalculoPedido = true;
      setTimeout(() => this.salaService.calcularRondaPrecioMinijuego(this.sala!.codigo, this.currentName!), Math.random() * 1500);
    }
    if (PR?.fase === 'apostando' && Date.now() < PR.tiempoFin && !this.precioTodosApostaron) this.precioCalculoPedido = false;
    // La Subasta de Respuestas: al acabar el tiempo pasa a selección (una sola vez)
    const S = this.subastaS;
    if (S?.fase === 'respondiendo' && Date.now() >= S.tiempoFin && !this.subastaSeleccionPedida && this.sala && this.currentName) {
      this.subastaSeleccionPedida = true;
      this.salaService.pasarASeleccionSubastaMinijuego(this.sala.codigo, this.currentName);
    }
    if (S?.fase === 'respondiendo' && Date.now() < S.tiempoFin) this.subastaSeleccionPedida = false;
    // La Palabra Más Larga: al acabar el tiempo de la ronda interna pasa a selección (una sola vez)
    const P = this.palabrasP;
    if (P?.fase === 'jugando' && Date.now() >= P.tiempoFin && !this.palabrasSeleccionPedida && this.sala && this.currentName) {
      this.palabrasSeleccionPedida = true;
      this.salaService.pasarASeleccionPalabrasMinijuego(this.sala.codigo, this.currentName);
    }
    if (P?.fase === 'jugando' && Date.now() < P.tiempoFin) this.palabrasSeleccionPedida = false;
    // Acierto nuevo de Quién va primero: pantalla en verde un segundo
    const ex = this.estadoJuego?.exito;
    if (ex?.t && ex.t !== this.qvpExitoVisto && Date.now() - ex.t < 2000) {
      this.qvpExitoVisto = ex.t;
      this.qvpExitoActivo = true;
      setTimeout(() => (this.qvpExitoActivo = false), 1000);
    }
    const f = this.estadoJuego?.fallo;
    if (f?.t && f.t !== this.simonFalloVisto && Date.now() - f.t < 2000) {
      this.simonFalloVisto = f.t;
      this.simonFalloActivo = true;
      this.simonColorFallo = f.color ?? null;
      this.qvpBotonFallo = f.boton ?? null;
      this.cocinaFalloI = f.i ?? null;
      this.cocinaFalloS = f.sarten ?? null;
      setTimeout(() => {
        this.simonFalloActivo = false;
        this.simonColorFallo = null;
        this.qvpBotonFallo = null;
        this.cocinaFalloI = null;
        this.cocinaFalloS = null;
      }, 1500);
    }
  }

  simonRelleno(c: string): string {
    const base: Record<string, string> = { Rojo: '#e11d48', Azul: '#0284c7', Verde: '#059669', Amarillo: '#ca8a04' };
    const vivo: Record<string, string> = { Rojo: '#fda4af', Azul: '#7dd3fc', Verde: '#6ee7b7', Amarillo: '#fde047' };
    if (this.simonColorFallo === c) return '#ef4444';
    return this.simonIluminado === c ? vivo[c] : base[c];
  }

  /** Color de fondo y brillo de cada destello. */
  simonFondoColor(c: string): string {
    return c === 'Rojo' ? 'bg-rose-500 shadow-[0_0_20px_rgba(244,63,94,0.7)]'
      : c === 'Azul' ? 'bg-sky-400 shadow-[0_0_20px_rgba(56,189,248,0.7)]'
      : c === 'Verde' ? 'bg-emerald-400 shadow-[0_0_20px_rgba(52,211,153,0.7)]'
      : 'bg-amber-300 shadow-[0_0_20px_rgba(252,211,77,0.7)]';
  }

  get simonProgreso(): number {
    const total = this.simonSecuencia.length || 1;
    return Math.round((this.simonResueltos / total) * 100);
  }

  /** Datos de La Palabra Más Larga dentro del minijuego (turno simultáneo). */
  get palabrasP(): any | null {
    const t: any = this.est?.turno;
    return t && t.tipo === 'palabras' ? t.palabras : null;
  }

  get palabrasSegundos(): number {
    const P = this.palabrasP;
    if (!P) return 0;
    return Math.max(0, Math.ceil((P.tiempoFin - this.ahora) / 1000));
  }

  get palabrasMiEquipo(): string | null {
    const yo = this.sala?.jugadores.find(j => j.nombre === this.currentName);
    return yo?.equipoId ?? null;
  }

  get palabrasMisAportes(): any[] {
    const P = this.palabrasP;
    if (!P) return [];
    return Object.values(P.aportes || {}).filter((a: any) => a.jugador === this.currentName);
  }

  /** Palabras aportadas por mi equipo, sin repetir. */
  get palabrasMisAportesEquipo(): any[] {
    const P = this.palabrasP;
    const eq = this.palabrasMiEquipo;
    if (!P || !eq) return [];
    const vistas = new Set<string>();
    return Object.values(P.aportes || {}).filter((a: any) => {
      if (a.equipoId !== eq || vistas.has(a.palabra)) return false;
      vistas.add(a.palabra);
      return true;
    }).sort((x: any, y: any) => y.longitud - x.longitud);
  }

  /** Un equipo por fila, con sus rondas internas ganadas y su palabra seleccionada. */
  get palabrasEquipos(): any[] {
    const P = this.palabrasP;
    if (!P || !this.sala) return [];
    const ganadores = ganadoresRondaPalabras(P.selecciones || {});
    return (this.est?.equiposOrden || []).map((id: string) => ({
      id,
      nombre: this.sala?.equipos?.find(e => e.id === id)?.nombre ?? id,
      ganadas: (P.ganadas || {})[id] || 0,
      sel: (P.selecciones || {})[id],
      gana: ganadores.includes(id)
    }));
  }

  /** Datos de La Subasta de Respuestas dentro del minijuego. */
  /** trackBy: mantiene los mismos elementos del DOM aunque los datos se recalculen (evita parpadeos y clics perdidos). */
  trackEquipoSub(_: number, eq: any): string {
    return eq.id;
  }

  trackClaveSub(_: number, x: any): string {
    return x.clave ?? x.texto ?? '';
  }

  get subastaS(): any | null {
    const t: any = this.est?.turno;
    if (!t || t.tipo !== 'subasta' || !t.subasta) return null;
    const S = t.subasta;
    S.respuestas = S.respuestas || {};
    S.selecciones = S.selecciones || {};
    S.ganadas = S.ganadas || {};
    return S;
  }

  get subastaSegundos(): number {
    const S = this.subastaS;
    if (!S) return 0;
    return Math.max(0, Math.ceil((S.tiempoFin - this.ahora) / 1000));
  }

  /** Respuestas de mi equipo, sin repetir. */
  get subastaMisRespuestas(): any[] {
    const S = this.subastaS;
    const eq = this.palabrasMiEquipo;
    if (!S || !eq) return [];
    const vistas = new Set<string>();
    return Object.values(S.respuestas || {}).filter((r: any) => {
      if (r.equipoId !== eq || vistas.has(r.clave)) return false;
      vistas.add(r.clave);
      return true;
    }).sort((a: any, b: any) => a.respuesta.localeCompare(b.respuesta, 'es', { sensitivity: 'base' }));
  }

  /** Respuestas que he escrito yo (durante la escritura, cada uno ve solo las suyas). */
  get subastaMisPropias(): any[] {
    const S = this.subastaS;
    if (!S) return [];
    return Object.values(S.respuestas || {}).filter((r: any) => r.jugador === this.currentName);
  }

  subastaElegida(clave: string): boolean {
    const S = this.subastaS;
    const eq = this.palabrasMiEquipo;
    return !!S && !!eq && (Object.values(S.selecciones[eq]?.elegidas || {}) as any[]).some((e: any) => e.clave === clave);
  }

  get subastaMiConfirmado(): boolean {
    const S = this.subastaS;
    const eq = this.palabrasMiEquipo;
    return !!S && !!eq && !!S.selecciones[eq]?.confirmada;
  }

  /** Equipos con sus puntos y su selección (la revelación la ven todos). */
  get subastaEquipos(): any[] {
    const S = this.subastaS;
    if (!S || !this.sala) return [];
    return (this.est?.equiposOrden || []).map((id: string) => {
      const sel = S.selecciones[id] || {};
      const elegidas = Object.values(sel.elegidas || {}) as any[];
      const invalidas: string[] = Object.values(sel.invalidas || {}) as string[];
      const validas = elegidas.filter((e: any) => !invalidas.includes(e.clave)).length;
      return {
        id,
        nombre: this.sala?.equipos?.find(e => e.id === id)?.nombre ?? id,
        ganadas: (S.ganadas || {})[id] || 0,
        confirmada: !!sel.confirmada,
        elegidas,
        invalidas,
        puntos: validas * S.puntosPorRespuesta
      };
    });
  }

  async enviarRespuestaSub(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    const texto = (this.respuestaSub || '').trim();
    if (texto.length < 2) { this.errorRespSub = 'La respuesta debe tener al menos 2 letras.'; return; }
    this.errorRespSub = null;
    const ok = await this.salaService.aportarRespuestaSubastaMinijuego(this.sala.codigo, this.currentName, texto);
    if (ok) this.respuestaSub = '';
    else this.errorRespSub = 'Esa respuesta ya la has añadido.';
  }

  async toggleRespuestaSub(clave: string): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.toggleEleccionSubastaMinijuego(this.sala.codigo, this.currentName, clave);
  }

  async confirmarSubastaMin(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.confirmarSeleccionSubastaMinijuego(this.sala.codigo, this.currentName);
  }

  async pasarRevelacionSubastaMin(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.pasarARevelacionSubastaMinijuego(this.sala.codigo, this.currentName);
  }

  async invalidarSubastaMin(equipoId: string, clave: string): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.toggleInvalidaSubastaMinijuego(this.sala.codigo, this.currentName, equipoId, clave);
  }

  async siguienteRondaSubastaMin(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.avanzarRondaSubastaMinijuego(this.sala.codigo, this.currentName);
  }

  async descartarCategoriaSubastaMin(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.descartarCategoriaSubastaMinijuego(this.sala.codigo, this.currentName);
  }

  /** Datos de El Precio Justo dentro del minijuego (individual, todos a la vez). */
  get precioP(): any | null {
    const t: any = this.est?.turno;
    if (!t || t.tipo !== 'precio' || !t.precio) return null;
    return t.precio;
  }

  get precioSegundos(): number {
    const P = this.precioP;
    if (!P) return 0;
    return Math.max(0, Math.ceil((P.tiempoFin - this.ahora) / 1000));
  }

  /** Mi apuesta de esta ronda (undefined si aún no he apostado). */
  get precioMiApuesta(): number | undefined {
    return this.precioP?.apuestas?.[this.salaService.claveJugador(this.currentName ?? '')];
  }

  /** Jugadores con sus puntos acumulados y si ya han apostado (sin ver las apuestas). */
  get precioJugadores(): any[] {
    const P = this.precioP;
    if (!P || !this.sala) return [];
    return this.sala.jugadores.map(j => ({
      nombre: j.nombre,
      puntos: (P.puntos || {})[j.nombre] || 0,
      apostado: (P.apuestas || {})[this.salaService.claveJugador(j.nombre)] !== undefined
    }));
  }

  /** True cuando todos los jugadores de la sala ya han apostado en esta ronda. */
  get precioTodosApostaron(): boolean {
    const P = this.precioP;
    if (!P || !this.sala || !this.sala.jugadores.length) return false;
    return this.sala.jugadores.every(j => (P.apuestas || {})[this.salaService.claveJugador(j.nombre)] !== undefined);
  }

  /** Jugadores ordenados por puntos (y por nombre si empatan) para la clasificación. */
  get precioRanking(): any[] {
    return [...this.precioJugadores].sort((a, b) => (b.puntos - a.puntos) || a.nombre.localeCompare(b.nombre, 'es'));
  }

  get precioApostados(): number {
    return this.precioJugadores.filter(j => j.apostado).length;
  }

  /** True si nadie ha escrito respuestas todavía en la ronda (permite cambiar la categoría). */
  get subastaSinRespuestas(): boolean {
    return Object.keys(this.subastaS?.respuestas || {}).length === 0;
  }

  /** Fichas que el capitán ha pulsado (en orden), por índice de ficha. */
  palabraCapPulsadas: number[] = [];

  /** Fichas que se muestran: las del capitán (en local, al instante) o las que comparte el servidor para los demás. */
  get escrituraPal(): number[] {
    const t: any = this.est?.turno;
    return this.esCapitan ? this.palabraCapPulsadas : (t?.escritura || []);
  }

  /** Comparte con el resto de la sala las fichas que el capitán lleva pulsadas. */
  private emitirEscrituraPal(): void {
    if (!this.sala || !this.currentName) return;
    this.salaService.escribirPalabraMinijuego(this.sala.codigo, this.currentName, this.palabraCapPulsadas);
  }

  /** Fichas reservadas para las letras ya fijadas por una pista (no se pueden pulsar). */
  get reservadasPal(): Set<number> {
    const t: any = this.est?.turno;
    const letras: string[] = t?.panel?.letras || [];
    const res = new Set<number>();
    for (const r of (t?.revelado || [])) {
      const i = letras.findIndex((l, k) => l === r.letra && !res.has(k));
      if (i >= 0) res.add(i);
    }
    return res;
  }

  fichaCapDeshabilitada(i: number): boolean {
    return this.reservadasPal.has(i) || this.escrituraPal.includes(i);
  }

  /** Huecos de la palabra: las letras fijadas ya aparecen y las demás se llenan con las fichas pulsadas. */
  get slotsPalabra(): { letra: string | null; fijada: boolean }[] {
    const t: any = this.est?.turno;
    const letras: string[] = t?.panel?.letras || [];
    const fijadas = new Map<number, string>((t?.revelado || []).map((r: any) => [r.pos, r.letra]));
    const pulsadas = this.escrituraPal.map(i => letras[i]);
    const slots: { letra: string | null; fijada: boolean }[] = [];
    let k = 0;
    for (let p = 0; p < letras.length; p++) {
      if (fijadas.has(p)) {
        slots.push({ letra: fijadas.get(p) || null, fijada: true });
      } else {
        slots.push({ letra: k < pulsadas.length ? pulsadas[k] : null, fijada: false });
        k++;
      }
    }
    return slots;
  }

  get palabraCapCompleta(): boolean {
    return this.slotsPalabra.length > 0 && this.slotsPalabra.every(s => !!s.letra);
  }

  pulsarFichaCap(i: number): void {
    if (this.fichaCapDeshabilitada(i)) return;
    this.palabraCapPulsadas = [...this.palabraCapPulsadas, i];
    this.emitirEscrituraPal();
    // Palabra completa: se envía sola
    if (this.palabraCapCompleta) this.enviarPalabraCap();
  }

  borrarFichaCap(): void {
    this.palabraCapPulsadas = this.palabraCapPulsadas.slice(0, -1);
    this.emitirEscrituraPal();
  }

  async enviarPalabraCap(): Promise<void> {
    if (!this.sala || !this.currentName || !this.palabraCapCompleta) return;
    const palabra = this.slotsPalabra.map(s => s.letra).join('').toLowerCase();
    // Se limpian ya, antes de esperar al servidor: si no, al cambiar el puzle quedan posiciones antiguas
    this.palabraCapPulsadas = [];
    this.emitirEscrituraPal();
    await this.salaService.resolverMinijuego(this.sala.codigo, this.currentName, palabra);
  }

  /** Aviso visual de palabra no válida durante 1,5 s (no resta nada). */
  get palabraFalloActivo(): boolean {
    const f = (this.est?.turno as any)?.falloPal;
    return !!f && this.ahora - f < 1500;
  }

  /** Casillas a mostrar: durante unos segundos tras acertar, la palabra acertada en verde; si no, las casillas normales. */
  get slotsVista(): any[] {
    const a = this.palabraAcierto;
    if (a) return [...a.palabra.toUpperCase()].map(l => ({ letra: l, fijada: false, ok: true }));
    return (this.slotsPalabra as any[]).map(s => ({ ...s, ok: false }));
  }

  /** Aviso a todo el equipo cuando se acierta una palabra desordenada (unos segundos). */
  get palabraAcierto(): { palabra: string; puntos: number } | null {
    const a = (this.est?.turno as any)?.acierto;
    return a && this.ahora - a.t < 500 ? a : null;
  }

  async pedirPistaPal(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.pedirPistaPalabraMinijuego(this.sala.codigo, this.currentName);
  }

  async cambiarPalabraCap(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.palabraCapPulsadas = [];
    await this.salaService.cambiarPalabraMinijuego(this.sala.codigo, this.currentName);
  }

  async terminarTiempoPal(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.pasarASeleccionPalabrasMinijuego(this.sala.codigo, this.currentName);
  }

  async terminarTiempoSub(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.pasarASeleccionSubastaMinijuego(this.sala.codigo, this.currentName);
  }

  async cambiarProductoPre(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.cambiarProductoPrecioMinijuego(this.sala.codigo, this.currentName);
  }

  async terminarTiempoPre(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.calcularRondaPrecioMinijuego(this.sala.codigo, this.currentName);
  }

  async enviarApuestaPre(): Promise<void> {
    if (!this.sala || !this.currentName || this.apuestaPre === null) return;
    this.apuestaErrPre = null;
    const ok = await this.salaService.apostarPrecioMinijuego(this.sala.codigo, this.currentName, Number(this.apuestaPre));
    if (ok) this.apuestaPre = null;
    else this.apuestaErrPre = 'No se ha podido registrar la apuesta.';
  }

  async siguienteRondaPre(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.avanzarRondaPrecioMinijuego(this.sala.codigo, this.currentName);
  }

  trackNombre(_: number, j: any): string {
    return j.nombre;
  }

  trackNombreRes(_: number, r: any): string {
    return r.nombre;
  }

  /** Pool de productos sin repetir: cubre las rondas de El Precio Justo de toda la partida (rondas x rondas totales). */
  private async cargarPoolPrecio(rondas: number): Promise<any[]> {
    const n = Math.min(40, Math.max(1, rondas) * Math.max(1, Number(this.est?.totalRondas ?? 5)));
    const out: any[] = [];
    const vistos = new Set<string>();
    const cache = new Map<number, any[]>();
    try {
      const cats: any = await fetch('assets/Categoria.json').then(r => r.json());
      const subIds: number[] = [];
      (cats?.results || []).forEach((r: any) => (r.categories || []).forEach((sc: any) => { if (sc?.id) subIds.push(sc.id); }));
      let intentos = 0;
      while (out.length < n && subIds.length && intentos < n * 6) {
        intentos++;
        const sid = subIds[Math.floor(Math.random() * subIds.length)];
        if (!cache.has(sid)) {
          const sub: any = await fetch('assets/subcategorias/' + sid + '.json').then(r => r.json());
          const productos: any[] = [...(sub.products || [])];
          (sub.categories || []).forEach((b: any) => {
            productos.push(...(b.products || []));
            (b.categories || []).forEach((c2: any) => productos.push(...(c2.products || [])));
          });
          cache.set(sid, productos);
        }
        const libres = (cache.get(sid) || []).filter((p: any) => p && !vistos.has(String(p.id)));
        if (!libres.length) continue;
        const prod = libres[Math.floor(Math.random() * libres.length)];
        vistos.add(String(prod.id));
        const precio = Number(prod.price_instructions?.unit_price ?? prod.price?.unit_price ?? 0);
        out.push({
          id: String(prod.id),
          nombre: this.arreglarTexto(prod.display_name || prod.name || ''),
          precio: isNaN(precio) ? 0 : precio,
          imagen: prod.thumbnail || prod.photos?.[0]?.regular || ''
        });
      }
    } catch {
      this.error = 'No se pudieron cargar los productos del Precio Justo.';
    }
    return out;
  }

  /** Corrige el texto de Mercadona (vienen con la codificación mal interpretada, p. ej. Ã³ en vez de ó). */
  private arreglarTexto(s: any): any {
    if (typeof s !== 'string') return s;
    try { return decodeURIComponent(escape(s)); } catch { return s; }
  }

  /** Productos aleatorios del catálogo de Mercadona (mismo origen que El Precio Justo). */
  private async cargarProductosPrecio(n: number): Promise<any[]> {
    const out: any[] = [];
    try {
      const cats: any = await fetch('assets/Categoria.json').then(r => r.json());
      const subIds: number[] = [];
      (cats?.results || []).forEach((r: any) => (r.categories || []).forEach((sc: any) => { if (sc?.id) subIds.push(sc.id); }));
      for (let i = 0; i < n && subIds.length; i++) {
        const sub: any = await fetch('assets/subcategorias/' + subIds[Math.floor(Math.random() * subIds.length)] + '.json').then(r => r.json());
        const productos: any[] = [...(sub.products || [])];
        (sub.categories || []).forEach((b: any) => {
          productos.push(...(b.products || []));
          (b.categories || []).forEach((c2: any) => productos.push(...(c2.products || [])));
        });
        const prod = productos[Math.floor(Math.random() * productos.length)];
        if (!prod) continue;
        const precio = Number(prod.price_instructions?.unit_price ?? prod.price?.unit_price ?? 0);
        out.push({
          id: String(prod.id ?? ''),
          nombre: this.arreglarTexto(prod.display_name || prod.name || ''),
          precio: isNaN(precio) ? 0 : precio,
          imagen: prod.thumbnail || prod.photos?.[0]?.regular || ''
        });
      }
    } catch {
      this.error = 'No se pudieron cargar los productos del Precio Justo.';
    }
    return out;
  }

  /** Carga la lista de palabras de Palabra desordenada (assets/games/palabra-desordenada/palabras.json). */
  private async cargarPalabrasJuego(): Promise<string[]> {
    try {
      const lista = await firstValueFrom(this.http.get<string[]>('assets/games/palabra-desordenada/palabras.json'));
      return lista.map(p => String(p).trim().toLowerCase()).filter(p => p.length >= 4);
    } catch {
      this.error = 'No se pudo cargar la lista de palabras.';
      return [];
    }
  }

  /** Carga las categorías de la dificultad elegida (mismo fichero que el juego original). */
  private async cargarCatalogoSubasta(): Promise<{ id: string; categoria: string; descripcion: string }[]> {
    try {
      const lista = await firstValueFrom(this.http.get<any[]>(`assets/games/subasta-respuestas/categorias_${this.dificultadSubastaBorrador}.json`));
      return lista.map(c => ({ id: c.id, categoria: c.categoria, descripcion: c.descripcion || '' }));
    } catch {
      this.error = 'No se pudieron cargar las categorías de la subasta.';
      return [];
    }
  }

  /** Selección del equipo del jugador actual (la ven todos los miembros del equipo). */
  get palabrasSeleccionEquipo(): any | null {
    const P = this.palabrasP;
    const eq = this.palabrasMiEquipo;
    return P && eq ? ((P.selecciones || {})[eq] || null) : null;
  }

  /** Fichas de la pantalla usadas en el campo, en el orden en que se pulsaron (la fila de cada letra importa). */
  palabraIdx: number[] = [];

  /** Si el campo se ha escrito a mano, recalcula qué fichas corresponden a cada letra. */
  private sincronizarIdxPal(): void {
    const letras: string[] = this.palabrasP?.letras || [];
    const texto = (this.palabraPal || '').toUpperCase();
    if (this.palabraIdx.map(i => letras[i]).join('') === texto) return;
    const usadas: number[] = [];
    for (const ch of texto) {
      const i = letras.findIndex((l, idx) => l === ch && !usadas.includes(idx));
      if (i >= 0) usadas.push(i);
    }
    this.palabraIdx = usadas;
  }

  /** Posiciones de las fichas ya usadas (cada ficha se usa una sola vez). */
  get palabraLetrasUsadas(): Set<number> {
    this.sincronizarIdxPal();
    return new Set(this.palabraIdx);
  }

  /** Pulsar una ficha la añade al campo: se marca exactamente la que se ha pulsado. */
  tocarLetraPal(i: number): void {
    const letras: string[] = this.palabrasP?.letras || [];
    this.sincronizarIdxPal();
    if (this.palabraIdx.includes(i) || !letras[i]) return;
    this.palabraIdx = [...this.palabraIdx, i];
    this.palabraPal = (this.palabraPal || '') + letras[i];
  }

  /** Quita la última letra escrita: su ficha vuelve a estar disponible en el tablero. */
  borrarLetraPal(): void {
    this.sincronizarIdxPal();
    if (!this.palabraIdx.length) return;
    this.palabraIdx = this.palabraIdx.slice(0, -1);
    const letras: string[] = this.palabrasP?.letras || [];
    this.palabraPal = this.palabraIdx.map(i => letras[i]).join('');
    this.palabraErrPal = null;
  }

  async enviarPalabraPal(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    const p = (this.palabraPal || '').trim().toUpperCase();
    if (!p) return;
    const P = this.palabrasP;
    if (!P || !validarLetrasPalabras(p, P.letras)) {
      this.palabraErrPal = 'Usa solo las letras de la pantalla.';
      return;
    }
    this.palabraErrPal = null;
    const ok = await this.salaService.aportarPalabraMinijuego(this.sala.codigo, this.currentName, p);
    if (ok) this.palabraPal = '';
    else this.palabraErrPal = 'Esa palabra no vale o ya la has añadido.';
  }

  async elegirPalabraPal(palabra: string): Promise<void> {
    if (!this.sala || !this.currentName) return;
    // Pulsar la palabra ya elegida la quita
    if (this.palabrasSeleccionEquipo?.palabra === palabra) {
      await this.quitarSeleccionPal();
      return;
    }
    await this.salaService.seleccionarPalabraPorEquipoMinijuego(this.sala.codigo, this.currentName, palabra);
  }

  async quitarSeleccionPal(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.quitarSeleccionPalabraMinijuego(this.sala.codigo, this.currentName);
  }

  async pasarRevelacionPal(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.pasarARevelacionPalabrasMinijuego(this.sala.codigo, this.currentName);
  }

  async toggleDescartePal(equipoId: string): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.toggleDescartePalabrasMinijuego(this.sala.codigo, this.currentName, equipoId);
  }

  async avanzarRondaPal(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.avanzarRondaPalabrasMinijuego(this.sala.codigo, this.currentName);
  }

  async pulsarSimon(color: string): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.error = null;
    this.simonIluminado = color;
    setTimeout(() => (this.simonIluminado = null), 300);
    const ok = await this.salaService.accionSimonMinijuego(this.sala.codigo, this.currentName, color);
    if (!ok) this.error = 'Solo el capitán puede pulsar.';
  }

/** Quién va primero: etapa actual, pantalla y parte del manual que tiene cada persona. */
  get qvpEtapa(): any {
    const s = this.estadoJuego;
    return s?.etapa ?? null;
  }

  get qvpTotal(): number {
    return this.estadoJuego?.etapas?.length ?? 0;
  }

  get qvpActual(): number {
    return (this.estadoJuego?.etapa ?? 0) + 1;
  }

  /** Cada entrada del manual pertenece a una sola persona (sin repetir). */
  get misEntradasQVP(): { pantalla: any[]; botones: any[] } {
    const t = this.est?.turno;
    const s = this.estadoJuego;
    const vacio = { pantalla: [], botones: [] };
    if (!t || !s || t.tipo !== 'quien') return vacio;
    const duenos = this.duenosPuntero(t.equipoId);
    const yo = duenos.indexOf(this.currentName || '');
    if (yo < 0) return vacio;
    const n = duenos.length;
    return {
      pantalla: (s.manual1 || []).filter((_: any, i: number) => ((s.rot || 0) + i) % n === yo),
      botones: (s.manual2 || []).filter((_: any, i: number) => ((s.rot || 0) + i) % n === yo)
    };
  }

  async pulsarQVP(boton: number): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.error = null;
    const ok = await this.salaService.accionQuienVaPrimeroMinijuego(this.sala.codigo, this.currentName, boton);
    if (!ok) this.error = 'Solo el capitán puede pulsar.';
  }

  /** Grúa: controles, tablero y estado. */
  readonly gruaControles = [
    { accion: 'izq', nombre: '◀ Izquierda' },
    { accion: 'der', nombre: 'Derecha ▶' },
    { accion: 'adel', nombre: '▲ Adelante' },
    { accion: 'atras', nombre: '▼ Atrás' },
    { accion: 'subir', nombre: '⬆ Subir cable' },
    { accion: 'bajar', nombre: '⬇ Bajar cable' },
    { accion: 'pinza', nombre: '🤏 Agarrar / soltar' }
  ];

  get gruaW(): number {
    return this.estadoJuego?.W ?? 5;
  }

  get gruaH(): number {
    return this.estadoJuego?.H ?? 5;
  }

  get gruaAltura(): number {
    return this.estadoJuego?.z ?? 0;
  }

  /** Niveles del cable, de arriba abajo. */
  readonly gruaNiveles = [2, 1, 0];

  get gruaTextoAltura(): string {
    return this.gruaAltura === 2 ? 'Alto' : this.gruaAltura === 1 ? 'Medio' : 'Suelo';
  }

  /** Qué toca hacer ahora mismo, según el estado de la grúa. */
  get gruaPista(): string {
    const s = this.estadoJuego;
    if (!s) return '';
    if (s.pinza) {
      return s.z > 0
        ? 'Llevas la caja colgando. Baja el cable hasta el suelo para poder soltarla.'
        : 'Llevas la caja. Llévala a la zona 🎯 y suelta la pinza con el cable abajo.';
    }
    return s.z > 0
      ? 'Pinza libre y cable arriba. Para agarrar la caja: mueve el gancho encima de ella y baja el cable.'
      : 'Pinza libre y cable abajo. Mueve el gancho encima de la caja y agarra.';
  }

  get gruaCaja(): string {
    return this.estadoJuego?.pinza ? 'agarrada' : 'en el suelo';
  }

  get gruaCeldas(): { icono: string; clase: string }[] {
    const s = this.estadoJuego;
    const celdas: { icono: string; clase: string }[] = [];
    for (let y = 0; y < this.gruaH; y++) {
      for (let x = 0; x < this.gruaW; x++) {
        const gancho = s?.x === x && s?.y === y;
        const caja = s?.bx === x && s?.by === y;
        const destino = s?.tx === x && s?.ty === y;
        const edificio = (s?.edificios || []).some((b: any) => b.x === x && b.y === y);
        let icono = '';
        if (gancho) icono = s?.pinza ? '📦' : '🏗️';
        else if (caja) icono = '📦';
        else if (destino) icono = '🎯';
        else if (edificio) icono = '🏢';
        const clase = edificio ? 'bg-slate-700 border-slate-500' : (destino ? 'bg-emerald-900/60 border-emerald-500' : 'bg-slate-800 border-slate-700');
        celdas.push({ icono, clase });
      }
    }
    return celdas;
  }

  /** Quién tiene cada control ahora mismo (lo ve todo el equipo). */
  get gruaTitulares(): { nombre: string; persona: string }[] {
    const t = this.est?.turno;
    const s = this.estadoJuego;
    if (!t || !s || t.tipo !== 'grua') return [];
    const duenos = this.duenosPuntero(t.equipoId);
    return this.gruaControles.map((c, i) => ({ nombre: c.nombre, persona: duenos[((s.rot || 0) + i) % duenos.length] || '—' }));
  }

  /** Controles que tiene este jugador ahora mismo. */
  get misControlesGrua(): { accion: string; nombre: string }[] {
    const t = this.est?.turno;
    const s = this.estadoJuego;
    if (!t || !s || t.tipo !== 'grua') return [];
    const duenos = this.duenosPuntero(t.equipoId);
    const yo = duenos.indexOf(this.currentName || '');
    if (yo < 0) return [];
    return this.gruaControles.filter((c, i) => ((s.rot || 0) + i) % duenos.length === yo);
  }

  trackGrua(_: number, c: any): string {
    return c.accion;
  }

  async accionGrua(accion: string): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.error = null;
    const ok = await this.salaService.accionGruaMinijuego(this.sala.codigo, this.currentName, accion);
    if (!ok) this.error = 'Ese control no es tuyo ahora.';
  }

  /** Cocina: ingredientes y fuegos. */
  readonly cocinaFuegosIdx = [0, 1];

  get cocinaIngredientes(): string[] {
    return this.estadoJuego?.ingredientes || [];
  }

  get cocinaObjetivos(): number[] {
    return this.estadoJuego?.objetivos || [0, 0];
  }

  get cocinaFuegos(): number[] {
    return this.estadoJuego?.fuegos || [0, 0];
  }

  /** Niveles de llama de un fuego (3 posiciones). */
  readonly llamaSlots = [0, 1, 2, 3, 4, 5, 6, 7, 8];

  readonly cocinaIconos: Record<string, string> = { Tomate: '🍅', Cebolla: '🧅', Zanahoria: '🥕', Huevo: '🥚', Arroz: '🍚', Queso: '🧀' };

  iconoIngrediente(nombre: string): string {
    return this.cocinaIconos[nombre] || '🥄';
  }

  objetivoDe(id: number): number {
    return this.cocinaObjetivos[this.indiceFuego(id)] ?? 0;
  }

  /** Cada sartén con su nivel, su objetivo y los ingredientes que van dentro, en orden. */
  get cocinaSartenesVista(): any[] {
    return [0, 1].map(p => ({
      idx: p,
      nivel: this.cocinaFuegos[p] ?? 0,
      objetivo: this.cocinaObjetivos[p] ?? 0,
      ingredientes: this.cocinaIngredientes
        .map((nombre, i) => ({ nombre, icono: this.iconoIngrediente(nombre), orden: i + 1, anadido: i < this.cocinaAnadidos, i }))
        .filter(x => this.cocinaSartenes[x.i] === p)
    }));
  }

  /** Orden de la receta con la sartén de cada ingrediente. */
  get cocinaOrdenVista(): any[] {
    return this.cocinaIngredientes.map((nombre, i) => ({
      nombre,
      icono: this.iconoIngrediente(nombre),
      orden: i + 1,
      sarten: this.cocinaSartenes[i] ?? 0,
      anadido: i < this.cocinaAnadidos
    }));
  }

  trackOrden(_: number, o: any): number {
    return o.orden;
  }

  trackPan(_: number, p: any): number {
    return p.idx;
  }

  get cocinaSartenes(): number[] {
    return this.estadoJuego?.sartenes || [];
  }

  get cocinaAnadidos(): number {
    return this.estadoJuego?.anadidos ?? 0;
  }

  /** Todos los controles de la cocina: primero los ingredientes, después los fuegos. */
  get cocinaControles(): { id: number; nombre: string }[] {
    const ings = this.cocinaIngredientes.map((nombre, i) => ({ id: i, nombre }));
    const fuegos = this.cocinaFuegosIdx.map(f => ({ id: this.cocinaIngredientes.length + f, nombre: `Fuego ${f + 1}` }));
    return [...ings, ...fuegos];
  }

  /** Quién tiene cada control ahora mismo (lo ve todo el equipo). */
  get cocinaTitulares(): { nombre: string; persona: string }[] {
    const t = this.est?.turno;
    const s = this.estadoJuego;
    if (!t || !s || t.tipo !== 'cocina') return [];
    const duenos = this.duenosPuntero(t.equipoId);
    return this.cocinaControles.map(c => ({ nombre: c.nombre, persona: duenos[((s.rot || 0) + c.id) % duenos.length] || '—' }));
  }

  /** Controles que tiene este jugador ahora mismo. */
  get misControlesCocina(): { id: number; nombre: string }[] {
    const t = this.est?.turno;
    const s = this.estadoJuego;
    if (!t || !s || t.tipo !== 'cocina') return [];
    const duenos = this.duenosPuntero(t.equipoId);
    const yo = duenos.indexOf(this.currentName || '');
    if (yo < 0) return [];
    return this.cocinaControles.filter(c => ((s.rot || 0) + c.id) % duenos.length === yo);
  }

  esIngrediente(id: number): boolean {
    return id < this.cocinaIngredientes.length;
  }

  indiceFuego(id: number): number {
    return id - this.cocinaIngredientes.length;
  }

  nivelDe(id: number): number {
    return this.cocinaFuegos[this.indiceFuego(id)] ?? 0;
  }

  trackCocina(_: number, c: any): number {
    return c.id;
  }

  async accionCocina(accion: any): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.error = null;
    const ok = await this.salaService.accionCocinaMinijuego(this.sala.codigo, this.currentName, accion);
    if (!ok) this.error = 'No se pudo hacer esa acción.';
  }

  /** Canal del barco: ancho, filas y rocas. */
  get barcoW(): number {
    return this.estadoJuego?.W ?? 5;
  }

  get barcoH(): number {
    return this.estadoJuego?.H ?? 5;
  }

  get barcoBloqueos(): number {
    return this.estadoJuego?.bloqueos ?? 0;
  }

  get barcoProgreso(): number {
    const y = this.estadoJuego?.barco?.y ?? 0;
    return Math.round((y / Math.max(1, this.barcoH - 1)) * 100);
  }

  get barcoCeldas(): { icono: string; clase: string }[] {
    const s = this.estadoJuego;
    const W = this.barcoW;
    const H = this.barcoH;
    const celdas: { icono: string; clase: string }[] = [];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const barco = s?.barco?.x === x && s?.barco?.y === y;
        const roca = (s?.rocas || []).some((r: any) => r.x === x && r.y === y);
        const puerto = y === H - 1;
        let icono = '';
        if (barco) icono = '🚤';
        else if (roca) icono = '';
        else if (puerto) icono = '⚓';
        const g = s?.golpe;
        const golpeRoca = g?.tipo === 'roca' && g.x === x && g.y === y;
        const golpeOrilla = g?.tipo === 'orilla' && ((g.lado === 'izquierda' && x === 0) || (g.lado === 'derecha' && x === W - 1) || (g.lado === 'arriba' && y === 0) || (g.lado === 'abajo' && y === H - 1));
        if (golpeRoca) icono = '💥';
        let clase = roca ? 'bg-gradient-to-br from-slate-500 via-slate-600 to-slate-800 border-slate-400/50 rounded-[42%_38%_46%_40%] shadow-[inset_-4px_-6px_10px_rgba(0,0,0,0.55),inset_3px_3px_6px_rgba(255,255,255,0.14)]' : 'bg-gradient-to-br from-sky-900/80 to-slate-900 border-sky-800/70 rounded-xl';
        if (golpeRoca) clase = 'bg-rose-900/70 border-rose-500 rounded-xl animate-pulse';
        if (golpeOrilla) clase = 'bg-rose-900/50 border-rose-500 rounded-xl animate-pulse';
        celdas.push({ icono, clase });
      }
    }
    return celdas;
  }

  /** Aviso del último golpe del barco. */
  get barcoAviso(): string {
    const g = this.estadoJuego?.golpe;
    return g?.tipo === 'roca' ? '💥 ¡Roca! -5 s' : g?.tipo === 'orilla' ? '🧱 Orilla: el barco se frena' : '';
  }

  readonly barcoRemos = [
    { lado: 'derecha', nombre: 'Derecha', texto: 'Derecha' },
    { lado: 'izquierda', nombre: 'Izquierda', texto: 'Izquierda' },
    { lado: 'izquierda_atras', nombre: 'Izquierda atrás', texto: 'Izquierda atrás' },
    { lado: 'derecha_atras', nombre: 'Derecha atrás', texto: 'Derecha atrás' }
  ];

  /** Quién tiene cada remo ahora mismo (lo ve todo el equipo). */
  get barcoTitulares(): { remo: string; nombre: string }[] {
    const t = this.est?.turno;
    const s = this.estadoJuego;
    if (!t || !s || t.tipo !== 'barco') return [];
    const duenos = this.duenosPuntero(t.equipoId);
    return this.barcoRemos.map((r, i) => ({ remo: r.nombre, nombre: duenos[((s.rot || 0) + i) % duenos.length] || '—' }));
  }

  /** Remos que controla este jugador ahora mismo. */
  get misRemos(): { lado: string; texto: string }[] {
    const t = this.est?.turno;
    const s = this.estadoJuego;
    if (!t || !s || t.tipo !== 'barco') return [];
    const duenos = this.duenosPuntero(t.equipoId);
    const yo = duenos.indexOf(this.currentName || '');
    if (yo < 0) return [];
    return this.barcoRemos.filter((r, i) => ((s.rot || 0) + i) % duenos.length === yo);
  }

  trackRemo(_: number, r: any): string {
    return r.lado;
  }

  /** Flecha de la dirección en la que avanza el barco con cada remo. */
  flechaRemo(lado: string): string {
    return lado === 'derecha' ? '↘' : lado === 'izquierda' ? '↙' : lado === 'izquierda_atras' ? '↖' : '↗';
  }

  async remar(lado: string): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.error = null;
    const ok = await this.salaService.accionBarcoMinijuego(this.sala.codigo, this.currentName, lado);
    if (!ok) this.error = 'Ese remo no es tuyo ahora.';
  }

/** Aproximaciones del cruce, en el mismo orden que el estado (0 Norte, 1 Sur, 2 Este, 3 Oeste). */
  readonly semaforoAprox = ['Norte', 'Sur', 'Este', 'Oeste'];

  get semaforoLuces(): string[] {
    return this.estadoJuego?.luces || [];
  }

  get semaforoColas(): number[] {
    return this.estadoJuego?.colas || [0, 0, 0, 0];
  }

  get semaforoPasados(): number {
    return this.estadoJuego?.pasados ?? 0;
  }

  get semaforoChoques(): number {
    return this.estadoJuego?.choques ?? 0;
  }

  get semaforoTotal(): number {
    return this.est?.turno?.panel?.total ?? 0;
  }

  /** Quién tiene cada semáforo ahora mismo (lo ve todo el equipo). */
  get semaforoTitulares(): { aprox: string; nombre: string }[] {
    const t = this.est?.turno;
    const s = this.estadoJuego;
    if (!t || !s || t.tipo !== 'semaforo') return [];
    const duenos = this.duenosPuntero(t.equipoId);
    return this.semaforoAprox.map((aprox, a) => ({ aprox, nombre: duenos[((s.rot || 0) + a) % duenos.length] || '—' }));
  }

  /** Semáforos que controla este jugador ahora mismo. */
  get misAproximaciones(): number[] {
    const t = this.est?.turno;
    const s = this.estadoJuego;
    if (!t || !s || t.tipo !== 'semaforo') return [];
    const duenos = this.duenosPuntero(t.equipoId);
    const yo = duenos.indexOf(this.currentName || '');
    if (yo < 0) return [];
    return [0, 1, 2, 3].filter(a => ((s.rot || 0) + a) % duenos.length === yo);
  }

  colorLuz(l: string | undefined): string {
    return l === 'verde' ? 'bg-emerald-500' : l === 'ambar' ? 'bg-amber-400' : 'bg-rose-500';
  }

  trackIdx(_: number, a: number): number {
    return a;
  }

  async cambiarSemaforo(a: number): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.error = null;
    const ok = await this.salaService.accionSemaforoMinijuego(this.sala.codigo, this.currentName, a);
    if (!ok) this.error = 'Ese semáforo no es tuyo ahora.';
  }

  /** Posición donde empieza la normativa B en la cinta (pieza indexada desde 0). */
  get cambioFraude(): number {
    return this.estadoJuego?.cambio ?? -1;
  }

  /** Forma de la pieza como clase visual. */
  formaClase(p: any): string {
    if (p.forma === 'cuadrada') return 'rounded-md';
    if (p.forma === 'redonda') return 'rounded-full';
    return '';
  }

  /** Color de la pieza como clase visual. */
  colorClase(p: any): string {
    switch (p.color) {
      case 'azul': return 'bg-sky-500';
      case 'rojo': return 'bg-rose-500';
      case 'verde': return 'bg-emerald-500';
      default: return 'bg-slate-500';
    }
  }

  get etiquetaNorma(): string {
    const c = this.estadoJuego?.cambio ?? 0;
    return this.cambioNormaActivo ? `📘 Normativa B: piezas ${c + 1} en adelante` : `📗 Normativa A: piezas 1 a ${c}`;
  }

  get piezasFraude(): any[] {
    return this.est?.turno?.panel?.piezas || [];
  }

  get idxFraude(): number {
    return this.estadoJuego?.idx ?? 0;
  }

  get cambioNormaActivo(): boolean {
    return this.est?.turno?.tipo === 'fraude' && (this.estadoJuego?.idx ?? 0) >= (this.estadoJuego?.cambio ?? Infinity);
  }

  get miPistaBase(): string {
    const t = this.est?.turno;
    if (!t) return '';
    const ayudantes = this.ayudantes(t.equipoId);
    if (ayudantes.length === 0) return t.pistas[0] || '';
    const i = ayudantes.indexOf(this.currentName || '');
    return i >= 0 && t.pistas.length ? (t.pistas[i % t.pistas.length] || '') : '';
  }

  /** Tablero que ve el ayudante: el tamaño completo, pero solo se descubren las casillas de sus líneas. */
  get tableroAyudante(): CeldaMapa[] {
    const t = this.est?.turno;
    if (!t || t.tipo !== 'mapa') return [];
    const N: number = t.panel.tamano;
    const verMeta = !!(this.est as any)?.mostrarMetaAyudantes;
    const [ir, ic] = [t.panel.inicio[0] - 1, t.panel.inicio[1] - 1];
    const [gr, gc] = [t.panel.meta[0] - 1, t.panel.meta[1] - 1];
    const conocida = new Map<string, boolean>();
    for (const l of this.lineasMapa) {
      const k = l.indice - 1;
      l.muros.forEach((m, i) => {
        const r = l.eje === 'fila' ? k : i;
        const c = l.eje === 'fila' ? i : k;
        conocida.set(`${r},${c}`, m);
      });
    }
    const celdas: CeldaMapa[] = [];
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const visible = conocida.has(`${r},${c}`);
        let texto = '';
        let clase = 'bg-slate-900 border border-slate-800';
        if (verMeta && r === ir && c === ic) { texto = 'S'; clase = 'bg-cyan-600 text-white'; }
        else if (verMeta && r === gr && c === gc) { texto = 'G'; clase = 'bg-emerald-600 text-white'; }
        else if (visible) clase = conocida.get(`${r},${c}`) ? 'bg-slate-950 border border-slate-700' : 'bg-cyan-200/70';
        celdas.push({ texto, clase });
      }
    }
    return celdas;
  }

  get tableroMapaN(): number {
    return this.est?.turno?.panel?.tamano ?? 4;
  }

  /** Etiqueta de las líneas que le tocan a este ayudante (p. ej. "fila 3"). */
  get etiquetaLineasMapa(): string {
    return this.lineasMapa.map(l => `${l.eje === 'fila' ? 'fila' : 'columna'} ${l.indice}`).join(', ');
  }

  /** Símbolos de la secuencia que ve este ayudante, con su valor (se lee la pista "X vale N."). */
  get simbolosMios(): { g: string; valor: string }[] {
    return this.miPista.split('\n').map(l => {
      const m = /^(.+) vale (\d+)\.$/.exec(l.trim());
      return m ? { g: m[1], valor: m[2] } : null;
    }).filter((x): x is { g: string; valor: string } => !!x);
  }

  /** Líneas del mapa que le tocan a este jugador (ya parseadas). */
  get lineasMapa(): LineaMapa[] {
    return this.miPista.split('\n').map(linea => {
      try {
        return JSON.parse(linea) as LineaMapa;
      } catch {
        return null;
      }
    }).filter((l): l is LineaMapa => !!l);
  }

  /** Piezas del metro para este jugador (líneas dibujadas y hechos). */
  get lineasMetro(): LineaMetro[] {
    return this.miPista.split('\n').map(linea => {
      try {
        return JSON.parse(linea) as LineaMetro;
      } catch {
        return null;
      }
    }).filter((l): l is LineaMetro => !!l);
  }

  colorLinea(color: string | undefined): string {
    switch (color) {
      case 'azul': return 'bg-sky-600';
      case 'rojo': return 'bg-rose-600';
      case 'verde': return 'bg-emerald-600';
      case 'amarillo': return 'bg-amber-400 text-slate-900';
      case 'morado': return 'bg-violet-600';
      case 'naranja': return 'bg-orange-500';
      case 'rosa': return 'bg-pink-500';
      case 'turquesa': return 'bg-teal-500';
      case 'gris': return 'bg-zinc-500';
      default: return 'bg-slate-600';
    }
  }

  /** Corta el cable indicado: el capitán lo toca y se envía la respuesta. */
  cortar(numero: number): void {
    if (!this.esCapitan) return;
    this.respuesta = String(numero);
    this.enviar();
  }

  colorCable(color: string): string {
    switch (color) {
      case 'rojo': return 'bg-rose-500';
      case 'azul': return 'bg-sky-500';
      case 'verde': return 'bg-emerald-500';
      case 'amarillo': return 'bg-amber-300';
      case 'blanco': return 'bg-slate-100';
      case 'negro': return 'bg-slate-900 border border-slate-500';
      case 'naranja': return 'bg-orange-500';
      default: return 'bg-slate-500';
    }
  }

  // ----- Juegos interactivos: torres, pinta, mezcla, deslizante y balanza -----
  torreSeleccionada: number | null = null;
  private cacheEstadoTxt = '';
  private cacheEstado: any = null;

  esInteractivo(tipo: string): boolean {
    return ['torres', 'pinta', 'mezcla', 'deslizante', 'balanza'].includes(tipo);
  }

  /** Estado actual del juego interactivo (solo se parsea cuando cambia). */
  get estadoJuego(): any {
    const txt = this.est?.turno?.estadoJ;
    if (!txt) return null;
    if (txt !== this.cacheEstadoTxt) {
      this.cacheEstadoTxt = txt;
      this.cacheEstado = JSON.parse(txt);
    }
    return this.cacheEstado;
  }

  /** Filas de la pista visual (pinta y deslizante). */
  get filasPista(): any[] {
    return this.miPista.split('\n').map(linea => {
      try {
        return JSON.parse(linea);
      } catch {
        return null;
      }
    }).filter((f: any) => !!f && f.tipo === 'fila');
  }

  get itemsMesa(): any[] {
    return this.itemsDe('mesa');
  }

  get itemsIzq(): any[] {
    return this.itemsDe('izq');
  }

  get itemsDer(): any[] {
    return this.itemsDe('der');
  }

  private itemsDe(lado: 'mesa' | 'izq' | 'der'): any[] {
    const st = this.estadoJuego;
    const items: any[] = this.est?.turno?.panel?.items || [];
    if (!st) return [];
    return (st[lado] as number[]).map(id => items.find(x => x.id === id)).filter(x => !!x);
  }

  colorPintura(c: string): string {
    switch (c) {
      case 'azul': return 'bg-sky-600';
      case 'rojo': return 'bg-rose-600';
      case 'verde': return 'bg-emerald-600';
      case 'amarillo': return 'bg-amber-300';
      default: return 'bg-slate-800';
    }
  }

  /** Color de la mezcla actual, con la misma fórmula que el generador. */
  colorMezcla(): string {
    const st = this.estadoJuego;
    if (!st) return 'rgb(60,60,70)';
    const total = st.rojo + st.azul + st.amarillo;
    if (total === 0) return 'rgb(60,60,70)';
    const R = [220, 38, 38], A = [37, 99, 235], Y = [250, 204, 21];
    const rgb = [0, 1, 2].map(k => Math.round((st.rojo * R[k] + st.azul * A[k] + st.amarillo * Y[k]) / total));
    return `rgb(${rgb.join(',')})`;
  }

  tocarTorre(i: number): void {
    if (!this.esCapitan) return;
    const st = this.estadoJuego;
    if (!st) return;
    if (this.torreSeleccionada === null) {
      if (st[i].length) this.torreSeleccionada = i;
      return;
    }
    if (this.torreSeleccionada === i) {
      this.torreSeleccionada = null;
      return;
    }
    const de = this.torreSeleccionada;
    this.torreSeleccionada = null;
    this.accion({ de, a: i });
  }

  pintar(r: number, c: number): void {
    if (this.esCapitan) this.accion({ r, c });
  }

  cambiarMezcla(color: string, delta: number): void {
    if (this.esCapitan) this.accion({ color, delta });
  }

  deslizar(indice: number): void {
    if (this.esCapitan) this.accion({ indice });
  }

  cambiarLado(id: number): void {
    if (!this.esCapitan) return;
    const st = this.estadoJuego;
    if (!st) return;
    const lado = st.mesa.includes(id) ? 'izq' : st.izq.includes(id) ? 'der' : 'mesa';
    this.accion({ id, lado });
  }

  private async accion(a: any): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.error = null;
    const ok = await this.salaService.accionJuegoMinijuego(this.sala.codigo, this.currentName, a);
    if (!ok) this.error = 'Ese movimiento no es válido.';
  }

  async comprobar(): Promise<void> {
    if (!this.sala || !this.currentName || !this.esCapitan) return;
    this.error = null;
    const antes = this.est?.turno?.errores ?? 0;
    const ok = await this.salaService.comprobarJuegoMinijuego(this.sala.codigo, this.currentName);
    if (!ok) {
      this.error = 'No puedes comprobar ahora.';
      return;
    }
    if ((this.est?.turno?.errores ?? antes) > antes) {
      this.error = 'Todavía no es la solución: se restan 5 segundos.';
    }
  }

  /** Cuadrícula del capitán: S inicio, G meta y el robot siguiendo el camino. */
  get celdasMapa(): CeldaMapa[] {
    const t = this.est?.turno;
    if (!t || t.tipo !== 'mapa') return [];
    const N: number = t.panel.tamano;
    const [ir, ic] = [t.panel.inicio[0] - 1, t.panel.inicio[1] - 1];
    const [gr, gc] = [t.panel.meta[0] - 1, t.panel.meta[1] - 1];
    const golpe = this.mapaGolpe;
    // Casillas por las que ha pasado el robot (el camino marcado)
    const trail = new Set<string>();
    let tr = ir, tc = ic;
    for (const d of (t.recorrido || [])) {
      const [a, b] = this.delta(d);
      tr += a;
      tc += b;
      trail.add(`${tr},${tc}`);
    }
    const [rr, rc] = this.posicionRobot();
    const celdas: CeldaMapa[] = [];
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const esRobot = r === rr && c === rc;
        let texto = esRobot ? '🤖' : (r === ir && c === ic) ? 'S' : (r === gr && c === gc) ? 'G' : '';
        let clase = esRobot ? 'bg-gradient-to-br from-yellow-200 to-amber-400 text-slate-900 border-yellow-100 shadow-[0_0_18px_rgba(250,204,21,0.7)] scale-105 z-10' :
          (r === gr && c === gc) ? 'bg-gradient-to-br from-emerald-400 to-emerald-700 text-white border-emerald-300 shadow-[0_0_14px_rgba(52,211,153,0.6)]' :
          (r === ir && c === ic) ? 'bg-gradient-to-br from-cyan-400 to-cyan-700 text-white border-cyan-300 shadow-[0_0_14px_rgba(34,211,238,0.5)]' :
          trail.has(`${r},${c}`) ? 'bg-gradient-to-br from-cyan-900/70 to-slate-900 text-cyan-300 border-cyan-700/60' :
          'bg-gradient-to-br from-slate-800 to-slate-900 text-slate-500 border-slate-700/50';
        // Choque reciente: el muro se marca en rojo y el robot muestra los segundos perdidos
        if (golpe && golpe.r === r && golpe.c === c) {
          texto = '💥';
          clase = 'bg-rose-700 text-white ring-2 ring-rose-400 animate-pulse';
        }
        if (esRobot && golpe) {
          texto = '−5 s';
          clase = 'bg-rose-600 text-white text-[10px] font-black animate-pulse';
        }
        celdas.push({ texto, clase });
      }
    }
    return celdas;
  }

  /** Último choque con un muro, mientras sigue siendo reciente (1,5 s). */
  get mapaGolpe(): { r: number; c: number } | null {
    const g = (this.est?.turno as any)?.golpe;
    if (!g || this.ahora - g.t > 1500) return null;
    return { r: g.r, c: g.c };
  }

  /** Posición del robot tras aplicar el camino marcado (sin muros: el equipo vigila eso). */
  posicionRobot(): [number, number] {
    const t = this.est?.turno;
    if (!t) return [0, 0];
    let r = t.panel.inicio[0] - 1;
    let c = t.panel.inicio[1] - 1;
    const N: number = t.panel.tamano;
    for (const d of (t.recorrido || [])) {
      const [dr, dc] = this.delta(d);
      if (r + dr >= 0 && r + dr < N && c + dc >= 0 && c + dc < N) { r += dr; c += dc; }
    }
    return [r, c];
  }

  private delta(d: string): [number, number] {
    return d === 'U' ? [-1, 0] : d === 'D' ? [1, 0] : d === 'L' ? [0, -1] : [0, 1];
  }

  /** Mueve el robot una casilla: el servidor comprueba muros, meta y errores. */
  async mover(d: string): Promise<void> {
    const t = this.est?.turno;
    if (!t || t.tipo !== 'mapa' || !this.esCapitan || !this.sala || !this.currentName) return;
    const antes = t.errores;
    this.error = null;
    await this.salaService.moverMinijuego(this.sala.codigo, this.currentName, d);
  }

  async deshacer(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    await this.salaService.deshacerMinijuego(this.sala.codigo, this.currentName);
  }

  get ayudantesActuales(): string[] {
    return this.ayudantes(this.est?.turno?.equipoId || '');
  }

  /** Registra una salida del navegador solo si hay un turno en marcha; se ignoran ráfagas de menos de 1 s. */
  private reportarSalida(tipo: 'pestana' | 'ventana'): void {
    if (!this.sala || !this.currentName) return;
    const t: any = (this.est as any)?.turno;
    if (!t || !t.iniciado || this.est?.fase !== 'jugando') return;
    const ahoraMs = Date.now();
    if (ahoraMs - this.ultimaSalida < 1000) return;
    this.ultimaSalida = ahoraMs;
    this.salaService.registrarSalidaMinijuego(this.sala.codigo, this.currentName, tipo);
  }

  /** Miembros del equipo que dan pistas (todos menos el capitán). */
  ayudantes(equipoId: string): string[] {
    const capitan = this.est?.capitanes?.[equipoId];
    return this.miembros(equipoId).filter(n => n !== capitan);
  }

  miembros(equipoId: string): string[] {
    return (this.sala?.jugadores || []).filter(j => j.equipoId === equipoId).map(j => j.nombre);
  }

  nombreEquipo(id: string): string {
    return this.sala?.equipos?.find(e => e.id === id)?.nombre || id;
  }

  esEquipoUno(id: string): boolean {
    return this.est?.equiposOrden?.[0] === id;
  }

  /** Panel visible para el capitán activo y para quien observa; no para el resto del equipo activo. */
  puedeVerPanel(): boolean {
    return this.esCapitan || !this.enEquipoActivo;
  }

  placeholderRespuesta(tipo: string): string {
    switch (tipo) {
      case 'cableado': return 'Número del cable';
      case 'metro': return 'Número de transbordos';
      case 'ecuacion': return 'Resultado';
      case 'carrera': return 'Posición (número)';
      case 'palabra': return 'Escribe la palabra';
      default: return 'Respuesta';
    }
  }

  formatear(segundos: number): string {
    if (segundos > 86400) return 'sin tiempo';
    const s = Math.max(0, Math.floor(segundos));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  /** Cada vez que cambia el puzle, se borra el camino que llevaba marcado. */
  private controlarTurno(): void {
    const t = this.est?.turno;
    const clave = t ? `${t.ronda}|${t.nivel}|${t.inicioMs}` : '';
    if (clave !== this.claveTurno) {
      this.claveTurno = clave;
      this.recorrido = [];
      this.dibModoBucket = false;
    }
    // El popup de pantalla completa de Dibújalo solo puede quedar abierto mientras el capitán de este dispositivo está dibujando.
    // Si el turno cambia, termina o pasa a validación, se cierra en este dispositivo (antes quedaba abierto para el capitán anterior).
    const dibujoActivo = !!t && t.tipo === 'dibujo' && !!t.iniciado && this.esCapitan && !this.dibValidando;
    if (!dibujoActivo && this.dibAmpliado) this.dibAmpliado = false;
    if (this.sala && t && this.ahora >= t.finMs) {
      this.salaService.expirarTurnoMinijuego(this.sala.codigo);
    }
  }

  /** Resumen y ejemplo del minijuego del turno actual. */
  get instruccionActual(): { resumen: string; ejemplo: string; capitan: VFila[]; ayudante: VFila[]; unica: boolean } {
    const t = this.est?.turno?.tipo || '';
    const base = INSTRUCCIONES[t] || { resumen: '', ejemplo: '' };
    if (VISTAS_UNICAS[t]) return { ...base, unica: true, capitan: VISTAS_UNICAS[t], ayudante: [] };
    const g = VISTAS_GRAFICAS[t];
    const txt = VISTAS_TEXTO[t];
    return {
      ...base,
      unica: false,
      capitan: g?.capitan ?? (txt?.capitan ?? []).map(l => ({ txt: l })),
      ayudante: g?.ayudante ?? (txt?.ayudante ?? []).map(l => ({ txt: l }))
    };
  }

  /** Empezar lo pulsa el capitán del equipo en turno; el admin también, como respaldo. */
  puedeEmpezar(): boolean {
    const t = this.est?.turno;
    return !!t && !t.iniciado && (this.esCapitan || this.isAdmin);
  }

  /** Decisión del capitán en el fraude: aceptar o rechazar la pieza que está en la cinta. */
  async decidir(d: 'aceptar' | 'rechazar'): Promise<void> {
    if (!this.sala || !this.currentName || !this.esCapitan) return;
    this.error = null;
    const antes = this.est?.turno?.errores ?? 0;
    const ok = await this.salaService.accionJuegoMinijuego(this.sala.codigo, this.currentName, { decision: d });
    if (!ok) {
      this.error = 'No puedes decidir ahora.';
      return;
    }
    if ((this.est?.turno?.errores ?? antes) > antes) this.error = 'Decisión incorrecta: se restan 5 segundos.';
  }

  async empezarTurno(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    this.error = null;
    const ok = await this.salaService.empezarTurnoMinijuego(this.sala.codigo, this.currentName);
    if (!ok) this.error = 'No se pudo empezar el turno.';
  }

  async iniciar(): Promise<void> {
    if (!this.sala) return;
    this.error = null;
    if (!this.equipos.every(eq => !!this.capitanBorrador[eq.id])) {
      this.error = 'Elige un capitán para cada equipo.';
      return;
    }
    const elegidos = TIPOS_MINIJUEGO.filter(t => this.juegosMarcados[t]);
    if (elegidos.length === 0) {
      this.error = 'Marca al menos un juego.';
      return;
    }
    const catalogoPal = elegidos.includes('palabra') ? await this.cargarPalabrasJuego() : [];
    const catalogoSub = elegidos.includes('subasta') ? await this.cargarCatalogoSubasta() : [];
    const catalogoPrecio = elegidos.includes('precio') ? await this.cargarPoolPrecio(Number(this.rondasPrecioBorrador)) : [];
    const bancoDibujo = elegidos.includes('dibujo') ? await this.cargarBancoDibujo() : [];
    const bancoMimica = elegidos.includes('mimica') ? await this.cargarBancoMimica() : [];
    const bancoVof = elegidos.includes('vof') ? await this.cargarBancoVof() : [];
    if (elegidos.includes('vof') && bancoVof.length < 5) {
      this.error = 'El banco de Verdadero o falso tiene menos de 5 afirmaciones.';
      return;
    }
    const bancoRanking = elegidos.includes('ranking') ? await this.cargarBancoRanking() : [];
    if (elegidos.includes('ranking') && bancoRanking.length < 5) {
      this.error = 'El banco del Ranking consensuado tiene menos de 5 elementos.';
      return;
    }
    const eventosLinea = elegidos.includes('linea') ? (await this.cargarEventosLinea()).filter(e => e.anio >= Number(this.anioDesdeLineaBorrador) && e.anio <= Number(this.anioHastaLineaBorrador)) : [];
    if (elegidos.includes('linea') && eventosLinea.length < 5) {
      this.error = `Solo hay ${eventosLinea.length} eventos entre ${this.anioDesdeLineaBorrador} y ${this.anioHastaLineaBorrador}. Amplía el rango (hacen falta al menos 5).`;
      return;
    }
    const ok = await this.salaService.iniciarMinijuegos(this.sala.codigo, { ...this.capitanBorrador }, Number(this.segundosBorrador), elegidos, this.mostrarMetaBorrador, { rondas: Number(this.rondasPalabrasBorrador), tiempoSeg: Number(this.tiempoPalabrasBorrador), numLetras: Number(this.numLetrasPalabrasBorrador), dificultad: this.dificultadPalabrasBorrador, catalogo: catalogoPal }, { rondas: Number(this.rondasSubastaBorrador), tiempoSeg: Number(this.tiempoSubastaBorrador), dificultad: this.dificultadSubastaBorrador, catalogo: catalogoSub }, { rondas: Number(this.rondasPrecioBorrador), tiempoSeg: Number(this.tiempoPrecioBorrador), productos: catalogoPrecio }, this.penalizacionSimonBorrador ? 5 : 0, eventosLinea, bancoDibujo, bancoRanking, bancoMimica, bancoVof, Number(this.rondasVofBorrador));
    if (!ok) { this.error = 'No se pudo iniciar la partida. Revisa los capitanes.'; return; }
    const ajustadas = await this.salaService.ajustarRondasMinijuegos(this.sala.codigo, this.currentName || '', Number(this.rondasMinijuegos));
    if (!ajustadas) this.error = 'La partida ha empezado, pero no se pudo ajustar el número de rondas.';
    if (elegidos.includes('ubicaciones')) {
      await this.salaService.configurarUbicacionesMinijuego(this.sala.codigo, this.currentName || '', Number(this.ubicacionesRondasBorrador));
    }
  }

  /** Rondas del minijuego que escribe el admin antes de empezar (null = sin tocar). */
  rondasMinijuegosBorrador: number | null = null;
  /** Rondas internas de Ubicaciones dentro de Minijuegos. */
  ubicacionesRondasBorrador = 3;
  /** Rondas a mostrar: lo que escribió el admin o, si no ha tocado nada, las rondas guardadas en la sala. */
  get rondasMinijuegos(): number {
    return this.rondasMinijuegosBorrador ?? this.sala?.rondasTotales ?? 5;
  }
  /** Desplegable de grosores del pincel en el popup de dibujo. */
  dibGrosorAbierto = false;
  /** Turno de dibujo para el que ya se ha abierto el popup automáticamente. */
  private dibAutoTurnoId: string | null = null;

  /** Al empezar el turno de Dibújalo, el capitán recibe el popup de pantalla completa (una vez por turno). Se llama desde la plantilla; siempre devuelve false. */
  comprobarAperturaDibujo(): boolean {
    const t: any = this.est?.turno;
    if (!t || t.tipo !== 'dibujo' || !t.iniciado || !this.esCapitan) {
      this.dibAutoTurnoId = null;
      return false;
    }
    const id = `${t.ronda}|${t.inicioMs}`;
    if (id !== this.dibAutoTurnoId) {
      this.dibAutoTurnoId = id;
      this.dibAbrirAmpliado();
    }
    return false;
  }
  /** Dígitos de la respuesta de Símbolos en secuencia (uno por símbolo). */
  digitosRespuesta: number[] = [];
  digitoActivo = 0;
  falloSecuencia = false;
  /** Teclado numérico para Símbolos en secuencia. Desactivado de momento: se activa cuando haga falta. */
  mostrarTecladoSecuencia = false;

  get digitosSecuencia(): number[] {
    const n = this.est?.turno?.panel?.secuencia?.length ?? 0;
    while (this.digitosRespuesta.length < n) this.digitosRespuesta.push(0);
    if (this.digitosRespuesta.length > n) this.digitosRespuesta.length = n;
    return this.digitosRespuesta;
  }

  ajustarDigito(i: number, delta: number): void {
    const d = this.digitosSecuencia;
    d[i] = (d[i] + delta + 10) % 10;
  }

  tocarDigito(i: number): void {
    this.digitoActivo = i;
  }

  pulsarDigito(n: number): void {
    const d = this.digitosSecuencia;
    if (!d.length) return;
    d[this.digitoActivo] = n;
    this.digitoActivo = Math.min(d.length - 1, this.digitoActivo + 1);
  }

  /** Error visual dentro del panel de respuesta, durante un momento. */
  marcarFalloSecuencia(): void {
    this.falloSecuencia = true;
    setTimeout(() => (this.falloSecuencia = false), 1200);
  }

  async enviarSecuencia(): Promise<void> {
    this.respuesta = this.digitosSecuencia.join('');
    await this.enviar();
    if (!this.falloSecuencia) {
      this.digitosRespuesta = [];
      this.digitoActivo = 0;
    }
  }

  async enviar(): Promise<void> {
    if (!this.sala || !this.currentName) return;
    const t = this.est?.turno;
    const texto = t?.tipo === 'mapa' ? this.recorrido.join('') : this.respuesta;
    if (!texto.trim()) return;
    this.error = null;
    const antes = t?.errores ?? 0;
    const aciertosAntes = t?.aciertos ?? 0;
    const ok = await this.salaService.resolverMinijuego(this.sala.codigo, this.currentName, texto);
    this.respuesta = '';
    this.recorrido = [];
    if (!ok) {
      this.error = 'No puedes responder ahora.';
    } else if ((this.est?.turno?.errores ?? antes) > antes) {
      if (t?.tipo === 'secuencia') this.marcarFalloSecuencia();
      else this.error = 'Respuesta incorrecta: se restan 5 segundos.';
    } else if ((this.est?.turno?.aciertos ?? aciertosAntes) > aciertosAntes) {
      this.error = null;
    }
  }

  async reiniciar(): Promise<void> {
    if (!this.sala || !this.isAdmin) return;
    if (!window.confirm('¿Reiniciar los minijuegos? Se perderán los puntos.')) return;
    await this.salaService.reiniciarMinijuegos(this.sala.codigo);
  }
}
