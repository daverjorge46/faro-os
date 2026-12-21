/**
 * Kaomoji: faces and little animals drawn with letters, shown big on the animated screen as an
 * extra touch (a laugh, a hello, a character in a story). They never replace the live face or the
 * pictures: they are one more thing it can show. Each has a short id (what travels to the phone)
 * and the words that name it in Spanish and English.
 */
export interface KaomojiSet {
  /** Ways to draw it; one is picked each time so it does not always look the same. */
  k: readonly string[];
  es: readonly string[];
  en: readonly string[];
}

export const KAOMOJI: Readonly<Record<string, KaomojiSet>> = {
  happy: { k: ['(◕‿◕)', '(＾▽＾)', '(✿◠‿◠)', '(´• ω •`)', '(≧◡≦)'], es: ['feliz', 'contento', 'contenta', 'alegre', 'sonrisa'], en: ['happy', 'smile', 'glad'] },
  laugh: { k: ['(≧▽≦)', '(＾▽＾)ﾉ', 'ヽ(>∀<☆)ノ', '(*≧ω≦*)', '(ﾉ´ヮ`)ﾉ'], es: ['risa', 'reir', 'reír', 'jaja', 'carcajada'], en: ['laugh', 'lol', 'haha'] },
  love: { k: ['(♡˙︶˙♡)', '(´｡• ᵕ •｡`) ♡', '(◍•ᴗ•◍)❤', '(灬º‿º灬)♡', '♡(ӦｖӦ｡)'], es: ['amor', 'quiero', 'corazon', 'corazón', 'cariño', 'enamorado'], en: ['love', 'heart', 'darling'] },
  sad: { k: ['(╥﹏╥)', '(︶︹︺)', '(._.)', '(´•︵•`)', '(ᗒᗣᗕ)'], es: ['triste', 'pena', 'tristeza'], en: ['sad', 'unhappy'] },
  cry: { k: ['(T_T)', '(ಥ﹏ಥ)', '(ノ_<。)', '(;´༎ຶД༎ຶ`)'], es: ['llorar', 'llora', 'llanto', 'lagrimas', 'lágrimas'], en: ['cry', 'crying', 'tears'] },
  surprised: { k: ['(⊙_⊙)', '(°ロ°)', 'Σ(°△°|||)', '(○o○)', '(⊙ˍ⊙)'], es: ['sorpresa', 'sorprendido', 'sorprendida', 'asombro', 'wow'], en: ['surprised', 'wow', 'shock'] },
  angry: { k: ['(╬ಠ益ಠ)', '(｀Д´)', '(ノಠ益ಠ)ノ', '(＃`Д´)'], es: ['enfadado', 'enfadada', 'enojado', 'enojada', 'furioso', 'rabia'], en: ['angry', 'mad', 'grumpy'] },
  shy: { k: ['(⁄ ⁄•⁄ω⁄•⁄ ⁄)', '(〃▽〃)', '(*/ω＼)', '(⁄ ⁄>⁄ ▽ ⁄<⁄ ⁄)'], es: ['timido', 'tímido', 'tímida', 'vergüenza', 'verguenza', 'sonrojado'], en: ['shy', 'blush', 'embarrassed'] },
  sleepy: { k: ['(－_－) zzZ', '(︶｡︶✽)', '(ᴗ˳ᴗ)', '(-.-)Zzz'], es: ['sueño', 'dormir', 'dormido', 'cansado', 'cansada', 'noche'], en: ['sleepy', 'sleep', 'tired', 'night'] },
  wink: { k: ['(^_~)', '(・ω<)', '(^_-)≡☆', '(｡•̀ᴗ-)✧'], es: ['guiño', 'guino', 'picaro', 'pícaro'], en: ['wink'] },
  cool: { k: ['(⌐■_■)', '(•_•)>⌐■-■', '(▀̿Ĺ̯▀̿ ̿)'], es: ['guay', 'genial', 'chulo', 'gafas'], en: ['cool', 'sunglasses'] },
  think: { k: ['(・・?)', '(￢_￢)', '(｀・ω・´)?', '( ˘･з･)'], es: ['pensar', 'pensando', 'duda', 'hmm', 'mmm'], en: ['think', 'thinking', 'hmm', 'wonder'] },
  confused: { k: ['(・_・ヾ', '(⊙_☉)', '(｡•́︿•̀｡)?', '¯\\_(ツ)_/¯'], es: ['confundido', 'confundida', 'nose', 'ni idea'], en: ['confused', 'shrug', 'dunno'] },
  scared: { k: ['(ﾟДﾟ;)', '(〇_ｏ)', 'ヽ(ﾟДﾟ)ﾉ', '(;;;*_*)'], es: ['miedo', 'susto', 'asustado', 'asustada'], en: ['scared', 'afraid', 'fear'] },
  proud: { k: ['(￣^￣)ゞ', '(•̀ᴗ•́)و', '(๑•̀ㅂ•́)و✧'], es: ['orgulloso', 'orgullosa', 'bravo', 'bien hecho'], en: ['proud', 'well done', 'bravo'] },
  hello: { k: ['(^-^)/', 'ヾ(＾∇＾)', '(＾▽＾)/', '(｡･∀･)ﾉﾞ', '(ノ^∇^)'], es: ['hola', 'saludo', 'buenos dias', 'buenos días', 'buenas'], en: ['hello', 'hi', 'hey', 'greet'] },
  bye: { k: ['(^_^)/~~', '(￣▽￣)ノ', '(*^▽^)/', 'ヾ(￣▽￣) Bye~'], es: ['adios', 'adiós', 'chao', 'hasta luego', 'despedida'], en: ['bye', 'goodbye', 'see you'] },
  thanks: { k: ['(人◕ω◕)', '(｡･ω･｡)ﾉ♡', 'm(_ _)m', '(◡‿◡✿)'], es: ['gracias', 'agradecido'], en: ['thanks', 'thank you'] },
  sorry: { k: ['m(_ _)m', '(シ_ _)シ', '(｡•́︿•̀｡)', '(人´∀`)'], es: ['perdon', 'perdón', 'lo siento', 'disculpa'], en: ['sorry', 'apologize'] },
  yes: { k: ['(๑˃ᴗ˂)ﻭ', '(＾ｰ^)ノ', 'd(^_^o)', '(•̀ᴗ•́)👍'], es: ['si', 'sí', 'vale', 'ok', 'de acuerdo'], en: ['yes', 'okay', 'ok', 'sure'] },
  no: { k: ['(＞﹏＜)', '(￣ヘ￣)', '(・_・)ノ⌒', '(っ˘̩╭╮˘̩)っ'], es: ['no', 'nop', 'nunca'], en: ['no', 'nope', 'never'] },
  dance: { k: ['┏(＾0＾)┛', '♪┏(・o･)┛♪', '(~˘▾˘)~', '~(˘▾˘~)', '└(＾＾)┐'], es: ['baile', 'bailar', 'bailando'], en: ['dance', 'dancing'] },
  music: { k: ['♪(´▽｀)', '(￣▽￣)/♫•*¨*•.¸¸♪', '♬♩♪(◕‿◕)', 'ヾ(´〇`)ﾉ♪♪♪'], es: ['musica', 'música', 'cancion', 'canción', 'cantar'], en: ['music', 'song', 'sing'] },
  party: { k: ['＼(＾▽＾)／', '٩(◕‿◕)۶', 'ヽ(・∀・)ﾉ', '(ﾉ◕ヮ◕)ﾉ*:･ﾟ✧'], es: ['fiesta', 'celebrar', 'cumpleaños', 'hurra', 'yupi'], en: ['party', 'celebrate', 'birthday', 'hooray', 'yay'] },
  hug: { k: ['(っ˘ω˘ς )', '(づ｡◕‿‿◕｡)づ', '⊂(・▽・⊂)', '(つ≧▽≦)つ'], es: ['abrazo', 'abrazar', 'abrazos'], en: ['hug', 'cuddle'] },
  kiss: { k: ['(˘³˘)', '(っ˘з(˘⌣˘ )', '( ˘ ³˘)♥', '(*˘︶˘*).｡.:*♡'], es: ['beso', 'besos', 'besito'], en: ['kiss', 'kisses'] },
  strong: { k: ['ᕦ(ò_óˇ)ᕤ', '(ง •̀_•́)ง', 'ᕙ(⇀‸↼‶)ᕗ'], es: ['fuerte', 'fuerza', 'animo', 'ánimo', 'tu puedes', 'tú puedes'], en: ['strong', 'power', 'you can'] },
  eat: { k: ['(っ˘ڡ˘ς)', '( ˘▽˘)っ♨', '(*´ڡ`●)', 'ψ(｀∇´)ψ'], es: ['comer', 'comida', 'hambre', 'rico', 'delicioso'], en: ['eat', 'food', 'hungry', 'yummy'] },
  run: { k: ['ε=ε=┌( >_<)┘', 'ᕕ( ᐛ )ᕗ', '┌(；`～,)┐'], es: ['correr', 'carrera', 'prisa'], en: ['run', 'hurry', 'race'] },
  magic: { k: ['(∩^o^)⊃━☆ﾟ.*･｡ﾟ', '(ﾉ>ω<)ﾉ :｡･:*:･ﾟ’★', '(⊃｡•́‿•̀｡)⊃━✿'], es: ['magia', 'magico', 'mágico', 'hechizo', 'varita', 'hada'], en: ['magic', 'spell', 'wand', 'fairy'] },
  star: { k: ['☆*:.｡.o(≧▽≦)o.｡.:*☆', '(☆▽☆)', '(*^‿^*)☆'], es: ['estrella', 'brillar', 'brilla'], en: ['star', 'shine', 'sparkle'] },
  flower: { k: ['(◕‿◕✿)', '✿◕ ‿ ◕✿', '(✿╹◡╹)'], es: ['flor', 'flores', 'primavera'], en: ['flower', 'flowers', 'spring'] },
  cat: { k: ['ฅ^•ﻌ•^ฅ', '(=^･ω･^=)', '(=①ω①=)', '(^・ω・^ )', '(ΦωΦ)'], es: ['gato', 'gatito', 'gata', 'michi', 'miau'], en: ['cat', 'kitty', 'kitten', 'meow'] },
  dog: { k: ['∪･ω･∪', 'U^ェ^U', '(◕ᴥ◕ʋ)', 'V●ᴥ●V'], es: ['perro', 'perrito', 'perra', 'guau'], en: ['dog', 'puppy', 'woof'] },
  bear: { k: ['ʕ•ᴥ•ʔ', 'ʕ￫ᴥ￩ʔ', 'ʕ ᵔᴥᵔ ʔ', 'ʕっ•ᴥ•ʔっ'], es: ['oso', 'osito', 'osa', 'peluche'], en: ['bear', 'teddy'] },
  bunny: { k: ['(•ㅅ•)', '(\\_/)\n(•ㅅ•)', '／(･ × ･)＼', '(=^･ｪ･^=)'], es: ['conejo', 'conejito', 'coneja'], en: ['bunny', 'rabbit'] },
  bird: { k: ['(•ө•)♡', '(・Θ・)', '(°v°)', 'ε(•ө•)з'], es: ['pajaro', 'pájaro', 'pajarito', 'pollito', 'pio'], en: ['bird', 'chick', 'tweet'] },
  fish: { k: ['<°)))彡', '><(((º>', '>゜))))彡'], es: ['pez', 'pescado', 'pececito'], en: ['fish'] },
  pig: { k: ['(´(ｪ)｀)', '( ´(00)ˋ )', '(￣(oo)￣)'], es: ['cerdo', 'cerdito', 'chancho', 'puerquito'], en: ['pig', 'piggy'] },
  monkey: { k: ['@(o･ｪ･)@', '@( ◕ x ◕ )@', 'ლ(́◉◞౪◟◉‵ლ)'], es: ['mono', 'monito', 'chango'], en: ['monkey'] },
};

export const KAOMOJI_IDS = Object.keys(KAOMOJI);

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

/** The kaomoji a name or feeling means ("gato", "risa", "a happy one"), or null. */
export function kaomojiFor(name: string): string | null {
  const said = fold(name).replace(/\b(kaomoji|kaomojis|carita|carita de|cara de|un|una|el|la|a|an|the|de|of)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!said) return 'happy';
  if (KAOMOJI[said]) return said;
  for (const [id, set] of Object.entries(KAOMOJI)) if ([...set.es, ...set.en].some((w) => fold(w) === said)) return id;
  const words = said.split(' ');
  for (const [id, set] of Object.entries(KAOMOJI)) if ([...set.es, ...set.en].some((w) => words.includes(fold(w)))) return id;
  return null;
}

/** One way of drawing it: the owner's favourites first, never the same as last time when it can. */
export function drawKaomoji(id: string, favourites: readonly string[] = [], last = ''): string {
  const set = KAOMOJI[id];
  if (!set) return '';
  const own = favourites.filter((f) => set.k.includes(f));
  const pool = (own.length ? own : set.k).filter((k) => k !== last);
  const from = pool.length ? pool : set.k;
  return from[Math.floor(Math.random() * from.length)]!;
}
