import { GameDefinition } from '../core/models/game.model';

export const JUEGOS_DISPONIBLES: GameDefinition[] = [
  {
    id: 'precio-justo',
    nombre: 'El Precio Justo',
    descripcion: 'El capitán ve productos reales del catálogo de Mercadona (ejemplos: Leche Pascual, Pan Bimbo, Aceite Olive). Debe adivinar el precio exacto. Su equipo grita su estimación, pero solo cuenta la del capitán. El equipo que se acerque más al precio real gana +1 punto. EJEMPLO: Producto "Jamón Serrano 100g" → Precio real 2,50€ → El capitán dice 3€ → Falla, otro equipo gana. Juego de 5 rondas, cada equipo es capitán una vez.',
    icono: '🛒',
    modosSoportados: ['individual'],
    minJugadores: 1,
    configDefecto: {
      rondasTotales: 5
    }
  },
  {
    id: 'palabra-mas-larga',
    nombre: 'La Palabra Más Larga',
    descripcion: 'Se generan 10 letras al azar (ejemplos: A, E, I, R, S, T, N, O, L, D). TODOS tienen 45 segundos para encontrar la palabra más larga usando SOLO esas letras. EJEMPLO: Letras "AERTNOSL" → Respuesta "RATONES" (7 letras) gana sobre "TREN" (4 letras). Se escribe en la app, el sistema valida que sea palabra real y cuenta letras. Por equipos: gana quien tenga la palabra más larga. Por rondas, +1 punto al equipo ganador. 5 rondas distintas.',
    icono: '🔤',
    modosSoportados: ['equipos_multiusuario', 'individual'],
    minJugadores: 1,
    configDefecto: {
      rondasTotales: 5,
      numLetras: 10,
      tiempoSegundos: 45,
      modoPuntuacion: 'por_letras'
    }
  },
  {
    id: 'subasta-respuestas',
    nombre: 'La Subasta de Respuestas',
    descripcion: 'Aparece una categoría (ejemplo: "Países con playas famosas") y todos escriben respuestas en 45 segundos. EJEMPLO respuestas: Maldivas, Tailandia, Bora Bora, Grecia, Hawaii. Luego TODOS VOTAN cuál es la mejor respuesta. La respuesta más votada suma +1 punto. Si 2 respuestas empatan en votos, ambos equipos suman. Por equipos: si tu equipo envíó la respuesta ganadora, sumáis +1 punto. Juego colaborativo donde la CALIDAD importa más que la velocidad. 5 rondas, categorías distintas cada vez.',
    icono: '🧠',
    modosSoportados: ['equipos_multiusuario', 'individual'],
    minJugadores: 1,
    configDefecto: {
      rondasTotales: 5,
      tiempoSegundos: 45,
      dificultad: 'facil'
    }
  },
  {
    id: 'codigo-secreto',
    nombre: 'El Código Secreto',
    descripcion: 'Dos equipos. El tablero tiene 25 palabras: 9 rojo, 9 azul, 1 negra (muerte). El capitán de cada equipo (que ve los colores) da PISTAS sin decir directamente la palabra. EJEMPLO: Capitán Rojo ve PIANO, GUITARRA, FLAUTA. Dice "Instrumentos. Tres." Su equipo debe tocar exactamente 3 casillas rojas. Si toca una azul, pasa el turno. Si toca la NEGRA, pierden todo. El primer equipo en completar sus 9 palabras gana. Juego de observación y lógica: durísimo sin pistas claras. MUY adictivo, 1 ronda = 30-45 minutos.',
    icono: '🔐',
    modosSoportados: ['equipos_multiusuario'],
    minJugadores: 4,
    configDefecto: {
      rondasTotales: 1
    }
  },
  {
    id: 'preguntas-anonimas',
    nombre: 'Preguntas Anónimas',
    descripcion: 'Cada jugador escribe UNA pregunta sobre los demás (ejemplo: "¿Quién se bañaría en la fuente?", "¿Quién tiene mejor gusto musical?"). TODOS responden ANÓNIMO en 20 segundos. Las respuestas iguales se agrupan. EJEMPLO: 3 responden "Juan", 2 responden "María", 1 responde "Pedro". Se ve que Juan es el CLARO ganador en esa pregunta. El admin avanza pregunta a pregunta. No hay puntos, es solo para REÍR y DESCUBRIR cosas de tu grupo (quién es más feo según el grupo, quién sería millonario, etc.). Juego de MOFA, NO competitivo. Perfecto para rompehielos.',
    icono: '💬',
    modosSoportados: ['individual'],
    minJugadores: 2,
    configDefecto: {
      rondasTotales: 1
    }
  },
  {
    id: 'minijuegos-equipos',
    nombre: 'Minijuegos por Equipos',
    descripcion: '5 RONDAS, 5 MINIJUEGOS DISTINTOS. CADA RONDA: Equipo A elige capitán (que resuelve con la app), su equipo le ayuda sin ver la pantalla (pistas habladas). MIENTRAS Equipo B espera sentado. Luego se intercambian. MINIJUEGOS INCLUIDOS: (1) CABLEADO: Cortar el cable correcto según reglas de color/grosor/conexión; (2) TORRES HA NOÍ: Mover discos siguiendo reglas clásicas; (3) BALANZA: Repartir objetos entre dos platos hasta equilibrar; (4) GRÚA: Mover una caja del suelo a la zona de destino esquivando edificios; (5) MAPA A CIEGAS: Caminar por un laberinto siguiendo pistas del equipo. PUNTUACIÓN: Cada minijuego ganador suma +1 punto a su equipo. Si hay empate en dificultad, ambos ganan +1. RITMO: Rápido (3-5 minutos por ronda), tense (todos miran, todos gritan), muy DINÁMICO. Perfecto para grupos de 4-8 personas.',
    icono: '🧩',
    modosSoportados: ['equipos_multiusuario'],
    minJugadores: 1,
    configDefecto: {
      rondasTotales: 5
    }
  },
  {
    id: 'ubicaciones',
    nombre: 'Ubicaciones',
    descripcion: 'Cada jugador marca un punto en el mapa (o pega sus coordenadas de Google Maps) y escribe qué es. En cada ronda se cruzan dos puntos al azar y el resto estima cuántos metros hay andando entre ellos. Gana quien más se acerque; al final, el jugador con más puntos da el punto a su equipo.',
    icono: '📍',
    modosSoportados: ['equipos_multiusuario', 'individual'],
    minJugadores: 2,
    configDefecto: {
      rondasTotales: 3
    }
  },
  {
    id: 'karaoke',
    nombre: 'Karaoke',
    descripcion: 'Sala de karaoke compartida. Se proyecta en la tele o la tablet con un QR: cada persona entra desde su móvil, busca canciones en YouTube (versiones karaoke con letra), previsualiza el vídeo y las añade a la cola. Todos pueden reordenar, quitar, saltar o volver a una canción ya cantada. Sin puntuación: solo cantar.',
    icono: '🎤',
    modosSoportados: ['individual'],
    ocultarModo: true,
    minJugadores: 1,
    configDefecto: {
      rondasTotales: 1
    }
  }
];

export function getJuegoById(id: string): GameDefinition | undefined {
  return JUEGOS_DISPONIBLES.find(j => j.id === id);
}
