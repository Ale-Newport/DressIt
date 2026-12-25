/**
 * What a sensible person would choose: pairs of outfits for the same day where one is clearly the
 * better answer, written before looking at what the engine says. They are common dressing sense
 * (weather, dress code, colour and pattern mixing), not one stylist's taste; a debatable pair does not
 * belong here.
 *
 * A garment is written "subcategory colour [pattern] [material] [fit]", e.g. "camisa blanco rayas lino".
 */
import { COLOR_FAMILIES, FITS, MATERIALS, PATTERNS, getSubcategory, type StyleId } from '@dressit/shared';
import { toEngineGarment, type RawGarment } from '../src/normalize.ts';
import type { DayConditions, EngineGarment, OutfitCandidate, Slot } from '../src/types.ts';

export type Group = 'temperatura' | 'lluvia' | 'formalidad' | 'deporte' | 'color' | 'estampado' | 'proporcion' | 'complementos' | 'rotacion' | 'gustos';

export interface Pair {
  group: Group;
  occasion: string;
  weather: Partial<DayConditions> | null;
  /** Garments both outfits share. */
  both?: string[];
  better: string[];
  worse: string[];
  why: string;
  /** Garments worn yesterday (exactly as written above). */
  wornYesterday?: string[];
  likes?: { styles?: StyleId[]; colors?: string[]; avoid?: string[] };
}

const COLD = { apparentMin: 1, apparentMax: 7 };
const COOL = { apparentMin: 9, apparentMax: 15 };
const MILD = { apparentMin: 15, apparentMax: 21 };
const WARM = { apparentMin: 20, apparentMax: 27, uvMax: 7 };
const HOT = { apparentMin: 25, apparentMax: 35, uvMax: 9 };
const RAIN = { apparentMin: 10, apparentMax: 14, precipProbMax: 90, precipSum: 12, humidityAvg: 85, rainFromHour: 9 };

export const PAIRS: Pair[] = [
  // --- Temperature -------------------------------------------------------------------------------
  { group: 'temperatura', occasion: 'dia_informal', weather: COLD, both: ['jersey azul_marino', 'vaquero denim', 'botas negro'], better: ['abrigo camel'], worse: ['cazadora_vaquera celeste'], why: 'Con 1-7 °C hace falta un abrigo, no una vaquera' },
  { group: 'temperatura', occasion: 'dia_informal', weather: COLD, both: ['vaquero denim', 'plumifero negro', 'botas negro'], better: ['jersey_grueso gris'], worse: ['camiseta blanco'], why: 'Con frío, jersey bajo el plumífero mejor que solo camiseta' },
  { group: 'temperatura', occasion: 'paseo', weather: COLD, both: ['jersey gris', 'vaquero denim', 'zapatillas blanco'], better: ['plumifero negro'], worse: [], why: 'Paseo a 1-7 °C sin abrigo es pasar frío' },
  { group: 'temperatura', occasion: 'dia_informal', weather: HOT, both: ['bermuda beige', 'zapatillas_lona blanco'], better: ['camiseta blanco lino'], worse: ['sudadera gris'], why: 'Con 35 °C nadie quiere una sudadera' },
  { group: 'temperatura', occasion: 'paseo', weather: HOT, both: ['camiseta blanco', 'zapatillas_lona blanco'], better: ['bermuda beige'], worse: ['vaquero negro'], why: 'Con 35 °C, bermuda antes que vaquero negro' },
  { group: 'temperatura', occasion: 'dia_informal', weather: HOT, both: ['camiseta blanco', 'bermuda beige'], better: ['sandalias marron'], worse: ['botas negro'], why: 'Botas con 35 °C y bermuda, no' },
  { group: 'temperatura', occasion: 'paseo', weather: HOT, both: ['camiseta blanco', 'bermuda azul_marino', 'zapatillas blanco'], better: [], worse: ['chaqueta_cuero negro'], why: 'Una chaqueta de cuero sobra con 35 °C' },
  { group: 'temperatura', occasion: 'cena', weather: { apparentMin: 14, apparentMax: 24 }, both: ['camisa blanco', 'chino beige', 'mocasines marron'], better: ['americana azul_marino'], worse: ['plumifero negro'], why: 'Noche templada: americana, no plumífero' },
  { group: 'temperatura', occasion: 'trabajo', weather: { apparentMin: 8, apparentMax: 21 }, both: ['camisa celeste', 'chino beige', 'mocasines marron'], better: ['gabardina beige'], worse: [], why: 'Mañana a 8 °C y tarde a 21: una capa que se quite' },
  { group: 'temperatura', occasion: 'trabajo', weather: COOL, both: ['pantalon gris', 'zapatos negro', 'abrigo camel'], better: ['jersey azul_marino'], worse: ['top blanco'], why: 'Con 9-15 °C, jersey mejor que top de tirantes' },
  { group: 'temperatura', occasion: 'cita', weather: HOT, better: ['vestido blanco', 'sandalias marron'], worse: ['vestido_punto negro', 'botas negro'], why: 'Con 35 °C, vestido ligero y sandalias' },
  { group: 'temperatura', occasion: 'cita', weather: COLD, better: ['vestido_punto negro', 'botas negro', 'abrigo camel'], worse: ['vestido blanco', 'sandalias marron', 'abrigo camel'], why: 'Con 1-7 °C, vestido de punto y botas' },
  { group: 'temperatura', occasion: 'viaje', weather: MILD, both: ['camiseta blanco', 'vaquero denim', 'zapatillas blanco'], better: ['cazadora_vaquera celeste'], worse: ['plumifero negro'], why: 'Con 15-21 °C el plumífero sobra' },
  { group: 'temperatura', occasion: 'universidad', weather: COOL, both: ['vaquero denim', 'zapatillas blanco'], better: ['sudadera gris', 'bomber negro'], worse: ['camiseta blanco'], why: 'Con 9-15 °C hace falta abrigarse' },
  { group: 'temperatura', occasion: 'dia_informal', weather: WARM, both: ['vaquero denim', 'zapatillas blanco'], better: ['camiseta blanco'], worse: ['jersey_grueso gris'], why: 'Con 20-27 °C un jersey grueso da calor' },
  { group: 'temperatura', occasion: 'dia_informal', weather: { apparentMin: -6, apparentMax: 0 }, both: ['jersey_grueso gris', 'vaquero denim', 'botas negro'], better: ['plumifero negro'], worse: ['americana azul_marino'], why: 'Bajo cero, plumífero y no americana' },
  { group: 'temperatura', occasion: 'oficina_formal', weather: HOT, both: ['pantalon_vestir gris', 'zapatos negro'], better: ['camisa blanco lino'], worse: ['camisa blanco', 'jersey azul_marino'], why: 'Con 35 °C sobra el jersey sobre la camisa' },
  { group: 'temperatura', occasion: 'paseo', weather: { apparentMin: 11, apparentMax: 17 }, both: ['jersey gris', 'zapatillas blanco'], better: ['vaquero denim'], worse: ['pantalon_corto beige'], why: 'Con 11-17 °C, pantalón largo' },

  // --- Rain --------------------------------------------------------------------------------------
  { group: 'lluvia', occasion: 'paseo', weather: RAIN, both: ['jersey azul_marino', 'vaquero denim', 'botas negro'], better: ['impermeable azul_marino'], worse: ['chaqueta marron ante'], why: 'El ante se estropea con lluvia; para eso está el chubasquero' },
  { group: 'lluvia', occasion: 'paseo', weather: RAIN, both: ['jersey azul_marino', 'vaquero denim', 'gabardina beige'], better: ['botas negro'], worse: ['zapatillas_lona blanco'], why: 'Zapatillas de lona blancas bajo la lluvia, no' },
  { group: 'lluvia', occasion: 'trabajo', weather: RAIN, both: ['camisa blanco', 'pantalon gris', 'botines negro'], better: ['gabardina beige'], worse: ['americana azul_marino'], why: 'Con 90 % de lluvia, gabardina' },
  { group: 'lluvia', occasion: 'trabajo', weather: RAIN, both: ['camisa blanco', 'pantalon gris', 'abrigo camel', 'zapatos negro'], better: ['paraguas negro'], worse: [], why: 'Si el abrigo no es impermeable, paraguas' },
  { group: 'lluvia', occasion: 'cena', weather: RAIN, both: ['camisa blanco', 'pantalon negro', 'gabardina beige'], better: ['botines negro'], worse: ['bailarinas rosa ante'], why: 'Bailarinas de ante con lluvia, no' },
  { group: 'lluvia', occasion: 'universidad', weather: RAIN, both: ['sudadera gris', 'vaquero denim'], better: ['impermeable verde', 'botas negro'], worse: ['cazadora_vaquera celeste', 'zapatillas_lona blanco'], why: 'Todo lo segundo se empapa' },
  { group: 'lluvia', occasion: 'viaje', weather: { ...RAIN, apparentMin: 3, apparentMax: 8 }, both: ['jersey gris', 'vaquero denim', 'botas negro'], better: ['parka verde_oliva'], worse: ['abrigo camel'], why: 'Lluvia y frío: la parka protege de las dos cosas' },
  { group: 'lluvia', occasion: 'paseo', weather: { apparentMin: 21, apparentMax: 26, precipProbMax: 80, precipSum: 8, humidityAvg: 85 }, both: ['camiseta blanco', 'vaquero denim'], better: ['zapatillas negro', 'paraguas negro'], worse: ['alpargatas beige'], why: 'Las alpargatas de esparto no aguantan la lluvia' },

  // --- Dress code --------------------------------------------------------------------------------
  { group: 'formalidad', occasion: 'entrevista', weather: MILD, both: ['pantalon_vestir gris', 'zapatos negro'], better: ['camisa blanco', 'americana azul_marino'], worse: ['camiseta blanco grafico'], why: 'Entrevista: camisa y americana' },
  { group: 'formalidad', occasion: 'entrevista', weather: MILD, both: ['camisa blanco', 'americana azul_marino'], better: ['pantalon_vestir gris', 'zapatos negro'], worse: ['jogger negro', 'zapatillas_running gris'], why: 'Americana con jogger y zapatillas de correr, no' },
  { group: 'formalidad', occasion: 'boda', weather: MILD, both: ['camisa blanco'], better: ['pantalon_vestir azul_marino', 'americana azul_marino', 'zapatos negro'], worse: ['vaquero denim', 'cazadora_vaquera celeste', 'zapatillas blanco'], why: 'A una boda no se va en vaqueros' },
  { group: 'formalidad', occasion: 'boda', weather: WARM, better: ['vestido_fiesta azul', 'tacones dorado'], worse: ['vestido blanco', 'tacones dorado'], why: 'De blanco a una boda, no' },
  { group: 'formalidad', occasion: 'boda', weather: WARM, both: ['vestido_fiesta verde'], better: ['tacones dorado'], worse: ['zapatillas blanco'], why: 'Vestido de fiesta con tacón' },
  { group: 'formalidad', occasion: 'oficina_formal', weather: COOL, both: ['camisa blanco', 'pantalon_vestir gris', 'zapatos negro'], better: ['americana azul_marino'], worse: ['sudadera gris'], why: 'Oficina formal: americana, no sudadera' },
  { group: 'formalidad', occasion: 'oficina_formal', weather: MILD, both: ['camisa blanco', 'americana azul_marino'], better: ['pantalon_vestir gris', 'zapatos negro'], worse: ['vaquero denim', 'zapatillas blanco'], why: 'Oficina formal: pantalón de vestir y zapatos' },
  { group: 'formalidad', occasion: 'dia_informal', weather: MILD, better: ['camiseta blanco', 'vaquero denim', 'zapatillas blanco'], worse: ['camisa blanco', 'pantalon_vestir gris', 'americana azul_marino', 'zapatos negro'], why: 'Un día informal no pide traje' },
  { group: 'formalidad', occasion: 'cena', weather: MILD, both: ['chino azul_marino', 'mocasines marron'], better: ['camisa blanco'], worse: ['camiseta_tecnica azul'], why: 'Camiseta técnica a una cena, no' },
  { group: 'formalidad', occasion: 'cena', weather: MILD, both: ['camisa blanco', 'pantalon negro'], better: ['botines negro'], worse: ['zapatillas_running gris'], why: 'Zapatillas de correr a una cena, no' },
  { group: 'formalidad', occasion: 'trabajo', weather: MILD, both: ['camisa celeste', 'mocasines marron'], better: ['chino beige'], worse: ['pantalon_deportivo_corto negro'], why: 'Pantalón corto de deporte al trabajo, no' },
  { group: 'formalidad', occasion: 'trabajo', weather: MILD, both: ['chino azul_marino', 'zapatillas blanco'], better: ['polo blanco'], worse: ['camiseta blanco grafico'], why: 'Al trabajo, polo antes que camiseta con dibujo' },
  { group: 'formalidad', occasion: 'evento_especial', weather: MILD, both: ['tacones negro'], better: ['vestido_fiesta negro'], worse: ['falda denim', 'camiseta blanco'], why: 'Un evento especial pide vestido' },
  { group: 'formalidad', occasion: 'evento_especial', weather: COOL, both: ['camisa blanco', 'pantalon_vestir negro', 'zapatos negro'], better: ['abrigo negro'], worse: ['parka verde_oliva'], why: 'Sobre ropa de vestir, abrigo y no parka' },
  { group: 'formalidad', occasion: 'trabajo', weather: MILD, both: ['pantalon_vestir gris', 'americana azul_marino', 'camisa blanco'], better: ['zapatos negro'], worse: ['sandalias marron'], why: 'Sandalias con americana y pantalón de vestir, no' },
  { group: 'formalidad', occasion: 'cita', weather: MILD, both: ['vaquero azul_marino', 'botines negro'], better: ['blusa blanco'], worse: ['sudadera gris'], why: 'Para una cita, blusa antes que sudadera' },
  { group: 'formalidad', occasion: 'fiesta', weather: MILD, both: ['tacones negro'], better: ['vestido negro'], worse: ['traje_chandal gris'], why: 'Chándal con tacones a una fiesta, no' },
  { group: 'formalidad', occasion: 'entrevista', weather: WARM, both: ['blusa blanco', 'tacones negro'], better: ['pantalon_vestir azul_marino'], worse: ['pantalon_corto denim'], why: 'Pantalón corto a una entrevista, no' },

  // --- Sport -------------------------------------------------------------------------------------
  { group: 'deporte', occasion: 'gimnasio', weather: MILD, both: ['camiseta_tecnica azul', 'pantalon_deportivo_corto negro'], better: ['zapatillas_running gris'], worse: ['botas negro'], why: 'Al gimnasio, zapatillas de deporte' },
  { group: 'deporte', occasion: 'gimnasio', weather: MILD, both: ['zapatillas_running gris', 'camiseta_tecnica azul'], better: ['leggings negro'], worse: ['vaquero denim'], why: 'No se entrena en vaqueros' },
  { group: 'deporte', occasion: 'actividad_deportiva', weather: COOL, both: ['camiseta_tecnica azul', 'leggings negro', 'zapatillas_running gris'], better: ['chaqueta_deportiva negro'], worse: ['abrigo camel'], why: 'Para correr con fresco, cortavientos y no abrigo' },
  { group: 'deporte', occasion: 'actividad_deportiva', weather: HOT, both: ['zapatillas_running gris', 'pantalon_deportivo_corto negro'], better: ['camiseta_tecnica blanco'], worse: ['camisa blanco'], why: 'Deporte con calor: camiseta técnica' },
  { group: 'deporte', occasion: 'actividad_deportiva', weather: WARM, both: ['camiseta_tecnica azul', 'pantalon_deportivo_corto negro'], better: ['zapatillas_running gris'], worse: ['zapatillas_lona blanco'], why: 'Para correr, zapatillas de correr' },

  // --- Colour ------------------------------------------------------------------------------------
  { group: 'color', occasion: 'dia_informal', weather: MILD, both: ['zapatillas blanco'], better: ['camiseta blanco', 'vaquero denim'], worse: ['camiseta fucsia', 'pantalon naranja'], why: 'Fucsia con naranja saturados chocan más que blanco con vaquero' },
  { group: 'color', occasion: 'dia_informal', weather: MILD, both: ['vaquero denim', 'zapatillas blanco'], better: ['jersey burdeos', 'chaqueta azul_marino'], worse: ['jersey burdeos', 'chaqueta naranja'], why: 'Burdeos con marino mejor que con naranja' },
  { group: 'color', occasion: 'trabajo', weather: MILD, both: ['pantalon gris', 'mocasines marron'], better: ['camisa celeste'], worse: ['camisa fucsia'], why: 'Para trabajar, celeste con gris' },
  { group: 'color', occasion: 'paseo', weather: COOL, both: ['jersey crudo', 'botas marron'], better: ['vaquero denim', 'chaqueta verde_oliva'], worse: ['pantalon rojo', 'chaqueta verde'], why: 'Rojo y verde vivos juntos, no' },
  { group: 'color', occasion: 'cena', weather: MILD, both: ['mocasines marron', 'americana azul_marino'], better: ['camisa blanco', 'chino beige'], worse: ['camisa amarillo', 'chino morado'], why: 'Amarillo con morado bajo una americana azul, no' },
  { group: 'color', occasion: 'trabajo', weather: MILD, both: ['camisa blanco', 'americana azul_marino', 'mocasines marron'], better: ['chino beige'], worse: ['chino rojo'], why: 'Americana marino con chino beige es más fácil de llevar al trabajo que con rojo' },
  { group: 'color', occasion: 'cita', weather: MILD, both: ['zapatos negro'], better: ['camisa blanco', 'pantalon negro'], worse: ['camisa turquesa', 'pantalon rojo'], why: 'Turquesa con rojo saturados chocan' },
  { group: 'color', occasion: 'dia_informal', weather: MILD, better: ['camiseta azul_marino', 'chino beige', 'zapatillas blanco'], worse: ['camiseta verde', 'chino rojo', 'zapatillas amarillo'], why: 'Tres colores vivos distintos son demasiados' },
  { group: 'color', occasion: 'trabajo', weather: COOL, both: ['camisa blanco', 'zapatos negro'], better: ['pantalon gris', 'abrigo negro'], worse: ['pantalon verde', 'abrigo fucsia'], why: 'Verde y fucsia para la oficina, no' },
  { group: 'color', occasion: 'cena', weather: MILD, both: ['zapatos negro', 'camisa blanco'], better: ['pantalon azul_marino', 'americana azul_marino'], worse: ['pantalon negro', 'americana azul_marino'], why: 'Traje marino a juego mejor que negro con marino' },
  { group: 'color', occasion: 'paseo', weather: MILD, both: ['zapatillas blanco', 'vaquero denim'], better: ['camiseta blanco', 'chaqueta verde_oliva'], worse: ['camiseta lila', 'chaqueta naranja'], why: 'Lila con naranja choca' },
  { group: 'color', occasion: 'cita', weather: WARM, both: ['sandalias marron'], better: ['top blanco', 'falda verde'], worse: ['top naranja', 'falda fucsia'], why: 'Un color vivo con blanco mejor que dos que compiten' },

  // --- Pattern -----------------------------------------------------------------------------------
  { group: 'estampado', occasion: 'cita', weather: WARM, both: ['sandalias marron'], better: ['blusa blanco', 'falda rosa floral'], worse: ['blusa azul cuadros', 'falda rosa floral'], why: 'Cuadros con flores, no' },
  { group: 'estampado', occasion: 'dia_informal', weather: MILD, both: ['zapatillas blanco', 'camiseta blanco rayas'], better: ['vaquero denim'], worse: ['pantalon verde_oliva camuflaje'], why: 'Rayas con camuflaje, no' },
  { group: 'estampado', occasion: 'trabajo', weather: COOL, both: ['pantalon gris', 'zapatos negro'], better: ['camisa blanco', 'americana gris cuadros'], worse: ['camisa rojo lunares', 'americana gris cuadros'], why: 'Lunares rojos con americana de cuadros, no' },
  { group: 'estampado', occasion: 'cena', weather: MILD, both: ['pantalon negro', 'botines negro'], better: ['blusa negro lunares', 'cardigan negro'], worse: ['blusa negro lunares', 'cardigan marron animal'], why: 'Lunares y leopardo juntos, no' },
  { group: 'estampado', occasion: 'fiesta', weather: MILD, both: ['tacones negro'], better: ['top negro', 'falda marron animal'], worse: ['top rojo floral', 'falda marron animal'], why: 'Un solo estampado protagonista' },
  { group: 'estampado', occasion: 'trabajo', weather: MILD, both: ['mocasines marron', 'chino azul_marino'], better: ['camisa blanco rayas'], worse: ['camisa naranja tie_dye'], why: 'Tie-dye naranja al trabajo, no' },
  { group: 'estampado', occasion: 'paseo', weather: COOL, both: ['vaquero denim', 'botas marron'], better: ['camisa rojo cuadros', 'chaqueta verde_oliva'], worse: ['camisa rojo cuadros', 'chaqueta azul geometrico'], why: 'Camisa de cuadros con chaqueta lisa' },
  { group: 'estampado', occasion: 'entrevista', weather: MILD, both: ['pantalon_vestir gris', 'zapatos negro', 'americana azul_marino'], better: ['camisa blanco'], worse: ['camisa_manga_corta azul floral'], why: 'Camisa hawaiana a una entrevista, no' },

  // --- Proportion and denim ----------------------------------------------------------------------
  { group: 'proporcion', occasion: 'dia_informal', weather: MILD, both: ['zapatillas blanco'], better: ['camiseta blanco oversize', 'vaquero negro ajustado'], worse: ['camiseta blanco oversize', 'vaquero negro oversize'], why: 'Todo ancho pierde la forma; ancho arriba y estrecho abajo equilibra' },
  { group: 'proporcion', occasion: 'dia_informal', weather: MILD, both: ['zapatillas blanco', 'cazadora_vaquera denim denim'], better: ['camiseta blanco', 'chino beige'], worse: ['camiseta blanco', 'vaquero denim denim'], why: 'Vaquero con vaquero del mismo tono exacto' },
  { group: 'proporcion', occasion: 'trabajo', weather: MILD, both: ['mocasines marron'], better: ['jersey azul_marino ajustado', 'pantalon beige regular'], worse: ['jersey azul_marino oversize', 'pantalon beige oversize'], why: 'Volumen con volumen para trabajar, no' },
  { group: 'proporcion', occasion: 'cita', weather: MILD, both: ['botines negro'], better: ['camisa blanco regular', 'vaquero azul_marino ajustado'], worse: ['camisa blanco oversize', 'vaquero azul_marino oversize'], why: 'Mejor una pieza ancha como mucho' },

  // --- Accessories -------------------------------------------------------------------------------
  { group: 'complementos', occasion: 'paseo', weather: COLD, both: ['jersey gris', 'vaquero denim', 'abrigo camel', 'botas marron'], better: ['bufanda gris'], worse: ['gorra negro'], why: 'Con 1-7 °C, bufanda' },
  { group: 'complementos', occasion: 'paseo', weather: HOT, both: ['camiseta blanco', 'bermuda beige', 'sandalias marron'], better: ['gafas_sol negro'], worse: ['bufanda gris'], why: 'Con 35 °C y sol, gafas y no bufanda' },
  { group: 'complementos', occasion: 'entrevista', weather: MILD, both: ['camisa blanco', 'pantalon_vestir gris', 'americana azul_marino', 'zapatos negro'], better: ['corbata azul_marino'], worse: ['gorra negro'], why: 'Gorra a una entrevista, no' },
  { group: 'complementos', occasion: 'boda', weather: MILD, both: ['vestido_fiesta azul', 'tacones dorado'], better: ['joyeria dorado'], worse: ['mochila negro'], why: 'Mochila con vestido de fiesta, no' },
  { group: 'complementos', occasion: 'dia_informal', weather: MILD, both: ['camiseta blanco', 'vaquero denim', 'zapatillas blanco'], better: [], worse: ['corbata negro'], why: 'Corbata con camiseta, no' },
  { group: 'complementos', occasion: 'dia_informal', weather: MILD, both: ['camiseta blanco', 'vaquero denim', 'zapatillas blanco'], better: [], worse: ['guantes negro'], why: 'Guantes con 15-21 °C, no' },
  { group: 'complementos', occasion: 'trabajo', weather: MILD, both: ['camisa celeste', 'chino beige'], better: ['mocasines marron', 'cinturon marron'], worse: ['mocasines marron', 'cinturon fucsia'], why: 'Cinturón a juego con el zapato' },
  { group: 'complementos', occasion: 'cena', weather: MILD, both: ['blusa blanco', 'pantalon negro', 'tacones negro'], better: ['bolso negro'], worse: ['mochila verde'], why: 'Para una cena, bolso y no mochila' },

  // --- Rotation ----------------------------------------------------------------------------------
  { group: 'rotacion', occasion: 'trabajo', weather: MILD, both: ['mocasines marron', 'chino azul_marino'], better: ['camisa celeste'], worse: ['camisa blanco'], wornYesterday: ['camisa blanco'], why: 'La camisa blanca se llevó ayer' },
  { group: 'rotacion', occasion: 'dia_informal', weather: MILD, both: ['zapatillas blanco'], better: ['camiseta negro', 'vaquero denim'], worse: ['camiseta blanco', 'vaquero denim'], wornYesterday: ['camiseta blanco', 'vaquero denim', 'zapatillas blanco'], why: 'No repetir el conjunto de ayer' },
  { group: 'rotacion', occasion: 'trabajo', weather: COOL, both: ['camisa blanco', 'pantalon gris', 'zapatos negro', 'gabardina beige'], better: ['jersey azul_marino'], worse: ['jersey burdeos'], wornYesterday: ['jersey burdeos'], why: 'El jersey burdeos se llevó ayer' },
  { group: 'rotacion', occasion: 'paseo', weather: COLD, both: ['jersey gris', 'vaquero denim', 'botas negro'], better: ['plumifero negro'], worse: ['bomber negro'], wornYesterday: ['plumifero negro'], why: 'Repetir abrigo es normal; pasar frío por no repetirlo, no' },

  // --- The user's own taste ------------------------------------------------------------------------
  { group: 'gustos', occasion: 'dia_informal', weather: MILD, both: ['vaquero denim', 'zapatillas blanco'], better: ['camiseta blanco'], worse: ['camiseta amarillo'], likes: { avoid: ['amarillo'] }, why: 'Ha dicho que evita el amarillo' },
  { group: 'gustos', occasion: 'trabajo', weather: MILD, both: ['chino beige', 'mocasines marron'], better: ['camisa azul'], worse: ['camisa rosa'], likes: { colors: ['azul'] }, why: 'Su color favorito es el azul' },
  { group: 'gustos', occasion: 'dia_informal', weather: MILD, both: ['vaquero negro', 'zapatillas blanco'], better: ['sudadera negro'], worse: ['cardigan negro'], likes: { styles: ['streetwear'] }, why: 'Su estilo es streetwear' },
  { group: 'gustos', occasion: 'cita', weather: MILD, both: ['pantalon negro', 'botines negro'], better: ['blusa blanco'], worse: ['camiseta blanco'], likes: { styles: ['elegante'] }, why: 'Su estilo es elegante' },
  { group: 'gustos', occasion: 'cena', weather: COLD, both: ['pantalon negro', 'botines negro'], better: ['jersey negro', 'abrigo morado'], worse: ['jersey negro', 'cazadora_vaquera denim'], likes: { avoid: ['morado'] }, why: 'Evitar un color no justifica pasar frío a 1-7 °C' },
];

const HEX = new Map<string, string>(COLOR_FAMILIES.map((c) => [c.id, c.hex]));
const PATTERN_IDS = new Set<string>(PATTERNS.map((p) => p.id));
const MATERIAL_IDS = new Set<string>(MATERIALS.map((m) => m.id));
const FIT_IDS = new Set<string>(FITS);

/** "camisa blanco rayas lino" → an engine garment. The same text is always the same garment. */
export function garment(text: string): EngineGarment {
  const [subcategory, color, ...rest] = text.split(' ');
  const def = getSubcategory(subcategory!);
  const hex = HEX.get(color ?? '');
  if (!def || !hex) throw new Error(`Prenda mal escrita: «${text}»`);
  const raw: RawGarment = { id: text, name: text, category: def.category, subcategory: def.id, colors: [{ hex, share: 1 }] };
  for (const word of rest) {
    if (PATTERN_IDS.has(word)) raw.pattern = word;
    else if (MATERIAL_IDS.has(word)) raw.materials = [word];
    else if (FIT_IDS.has(word)) raw.fit = word as RawGarment['fit'];
    else throw new Error(`Palabra desconocida en «${text}»: ${word}`);
  }
  return toEngineGarment(raw);
}

export function outfit(texts: string[]): OutfitCandidate {
  return {
    items: texts.map(garment).map((g) => ({ garment: g, slot: (g.layer === 'accessory' ? `accessory:${g.accessorySlot}` : g.layer) as Slot })),
  };
}
