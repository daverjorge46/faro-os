/**
 * Connections: the services the owner uses, and how the agent reaches each one. Directly when the
 * service gives a real connection (Google: one sign-in, a permission that can be taken back, no
 * password kept), and otherwise with its hands, through the app already signed in on the phone.
 * No password is ever asked for or kept here.
 */

export type ConnectionWay = 'google' | 'phone';

export interface Service {
  id: string;
  name: string;
  icon: string;
  group: 'google' | 'watch' | 'music' | 'social' | 'messages' | 'shop' | 'go';
  /** Android packages of its app (the first one installed counts). */
  packages: string[];
  /** It has a direct connection (Google) besides the phone. */
  direct?: 'google';
  /** What the agent can do with it, and an example to try. */
  can: { es: string; en: string };
  example: { es: string; en: string };
}

export const SERVICES: Service[] = [
  { id: 'gmail', name: 'Gmail', icon: '✉️', group: 'google', packages: ['com.google.android.gm'], direct: 'google', can: { es: 'Leer, resumir, buscar y contestar tu correo.', en: 'Read, summarise, search and answer your mail.' }, example: { es: '¿Tengo correos importantes hoy?', en: 'Any important mail today?' } },
  { id: 'calendar', name: 'Google Calendar', icon: '📅', group: 'google', packages: ['com.google.android.calendar'], direct: 'google', can: { es: 'Ver tu agenda, crear y mover citas, recordarte cosas.', en: 'See your schedule, add and move events, remind you.' }, example: { es: '¿Qué tengo mañana?', en: 'What do I have tomorrow?' } },
  { id: 'drive', name: 'Google Drive', icon: '📁', group: 'google', packages: ['com.google.android.apps.docs'], direct: 'google', can: { es: 'Buscar, leer y guardar documentos.', en: 'Find, read and save documents.' }, example: { es: 'Busca en mi Drive la factura de la luz', en: 'Find the power bill in my Drive' } },
  { id: 'youtube', name: 'YouTube', icon: '▶️', group: 'watch', packages: ['com.google.android.youtube', 'com.google.android.youtube.tv'], direct: 'google', can: { es: 'Buscar y poner vídeos, en la pantalla animada o en la tele.', en: 'Find and play videos, on the animated screen or the TV.' }, example: { es: 'Pon en la tele un vídeo de recetas de pollo', en: 'Put a chicken recipe video on the TV' } },
  { id: 'googletv', name: 'Google TV / Chromecast', icon: '📺', group: 'watch', packages: ['com.google.android.videos', 'com.google.android.apps.chromecast.app'], can: { es: 'Enviar a la tele lo que suena o se ve en el móvil.', en: 'Send to the TV what plays on the phone.' }, example: { es: 'Envía esto a la tele del salón', en: 'Send this to the living room TV' } },
  { id: 'netflix', name: 'Netflix', icon: '🎬', group: 'watch', packages: ['com.netflix.mediaclient'], can: { es: 'Buscar una serie o película y ponerla, también en la tele.', en: 'Find a show or film and play it, on the TV too.' }, example: { es: 'Pon en la tele la última temporada de mi serie', en: 'Put the latest season of my show on the TV' } },
  { id: 'primevideo', name: 'Prime Video', icon: '🎞️', group: 'watch', packages: ['com.amazon.avod.thirdpartyclient'], can: { es: 'Buscar y poner películas y series.', en: 'Find and play films and shows.' }, example: { es: 'Busca una película de acción en Prime Video', en: 'Find an action film on Prime Video' } },
  { id: 'disney', name: 'Disney+', icon: '🏰', group: 'watch', packages: ['com.disney.disneyplus'], can: { es: 'Buscar y poner películas y series.', en: 'Find and play films and shows.' }, example: { es: 'Pon una película de dibujos para los niños', en: 'Put a cartoon film on for the kids' } },
  { id: 'max', name: 'Max', icon: '🎥', group: 'watch', packages: ['com.wbd.stream', 'com.hbo.hbonow'], can: { es: 'Buscar y poner películas y series.', en: 'Find and play films and shows.' }, example: { es: 'Busca un documental en Max', en: 'Find a documentary on Max' } },
  { id: 'ytmusic', name: 'YouTube Music', icon: '🎵', group: 'music', packages: ['com.google.android.apps.youtube.music'], can: { es: 'Poner música, listas y artistas; pausar y pasar.', en: 'Play music, playlists and artists; pause and skip.' }, example: { es: 'Pon salsa', en: 'Play some salsa' } },
  { id: 'spotify', name: 'Spotify', icon: '🎧', group: 'music', packages: ['com.spotify.music'], can: { es: 'Poner música, listas y pódcasts.', en: 'Play music, playlists and podcasts.' }, example: { es: 'Pon mi lista favorita en Spotify', en: 'Play my favourite playlist on Spotify' } },
  { id: 'whatsapp', name: 'WhatsApp', icon: '💬', group: 'messages', packages: ['com.whatsapp', 'com.whatsapp.w4b'], can: { es: 'Leer mensajes y escribir a quien digas.', en: 'Read messages and write to whoever you say.' }, example: { es: '¿Tengo mensajes nuevos en WhatsApp?', en: 'Any new WhatsApp messages?' } },
  { id: 'telegram', name: 'Telegram', icon: '✈️', group: 'messages', packages: ['org.telegram.messenger'], can: { es: 'Leer mensajes y escribir a quien digas.', en: 'Read messages and write to whoever you say.' }, example: { es: 'Lee mis mensajes de Telegram', en: 'Read my Telegram messages' } },
  { id: 'messenger', name: 'Messenger', icon: '💭', group: 'messages', packages: ['com.facebook.orca'], can: { es: 'Leer y enviar mensajes.', en: 'Read and send messages.' }, example: { es: '¿Algún mensaje en Messenger?', en: 'Any Messenger messages?' } },
  { id: 'instagram', name: 'Instagram', icon: '📸', group: 'social', packages: ['com.instagram.android'], can: { es: 'Ver mensajes y novedades, publicar lo que le des.', en: 'See messages and news, post what you give it.' }, example: { es: '¿Tengo mensajes en Instagram?', en: 'Any Instagram messages?' } },
  { id: 'facebook', name: 'Facebook', icon: '👥', group: 'social', packages: ['com.facebook.katana', 'com.facebook.lite'], can: { es: 'Ver notificaciones y publicar lo que le des.', en: 'See notifications and post what you give it.' }, example: { es: '¿Qué hay nuevo en Facebook?', en: 'What is new on Facebook?' } },
  { id: 'x', name: 'X (Twitter)', icon: '𝕏', group: 'social', packages: ['com.twitter.android'], can: { es: 'Ver novedades y publicar lo que le des.', en: 'See what is new and post what you give it.' }, example: { es: 'Publica en X: "Buenos días"', en: 'Post on X: "Good morning"' } },
  { id: 'tiktok', name: 'TikTok', icon: '🎵', group: 'social', packages: ['com.zhiliaoapp.musically', 'com.ss.android.ugc.trill'], can: { es: 'Ver mensajes y publicar el vídeo que le des.', en: 'See messages and post the video you give it.' }, example: { es: '¿Tengo mensajes en TikTok?', en: 'Any TikTok messages?' } },
  { id: 'amazon', name: 'Amazon', icon: '📦', group: 'shop', packages: ['com.amazon.mShop.android.shopping'], can: { es: 'Buscar y comparar productos, añadir al carrito, volver a pedir lo de siempre, ver tus pedidos y cuándo llegan, y pedir una devolución. Antes de comprar o pagar, siempre te pregunta.', en: 'Find and compare products, add to the cart, reorder the usual, see your orders and when they arrive, and start a return. It always asks before buying or paying.' }, example: { es: '¿Cuándo llega mi pedido de Amazon?', en: 'When does my Amazon order arrive?' } },
  { id: 'walmart', name: 'Walmart', icon: '🛒', group: 'shop', packages: ['com.walmart.android'], can: { es: 'Buscar productos y precios, preparar la compra y ver tus pedidos. Antes de pagar, te pregunta.', en: 'Find products and prices, build the order and see your orders. It asks before paying.' }, example: { es: 'Busca en Walmart pañales y leche y dime el precio', en: 'Find diapers and milk on Walmart and tell me the price' } },
  { id: 'ebay', name: 'eBay', icon: '🏷️', group: 'shop', packages: ['com.ebay.mobile'], can: { es: 'Buscar artículos, seguir pujas y ver tus pedidos. Antes de pujar o pagar, te pregunta.', en: 'Find items, follow bids and see your orders. It asks before bidding or paying.' }, example: { es: 'Busca en eBay una cámara Canon usada', en: 'Find a used Canon camera on eBay' } },
  { id: 'maps', name: 'Google Maps', icon: '🗺️', group: 'go', packages: ['com.google.android.apps.maps'], can: { es: 'Llevarte a un sitio y buscar lugares cerca.', en: 'Take you somewhere and find places nearby.' }, example: { es: 'Llévame a la farmacia más cercana', en: 'Take me to the nearest pharmacy' } },
  { id: 'uber', name: 'Uber', icon: '🚗', group: 'go', packages: ['com.ubercab'], can: { es: 'Pedir un viaje (te pregunta antes de confirmar).', en: 'Order a ride (asks before confirming).' }, example: { es: 'Pídeme un Uber a casa', en: 'Get me an Uber home' } },
  { id: 'doordash', name: 'DoorDash', icon: '🍔', group: 'go', packages: ['com.dd.doordash'], can: { es: 'Buscar comida y pedirla (te pregunta antes de pagar).', en: 'Find food and order it (asks before paying).' }, example: { es: 'Busca pizza cerca en DoorDash', en: 'Find pizza nearby on DoorDash' } },
];

export interface ConnectionView {
  id: string;
  name: string;
  icon: string;
  group: Service['group'];
  /** On the phone (its app is installed), or null when no phone answered. */
  onPhone: boolean | null;
  /** Connected directly (Google), when it can be. */
  direct: 'google' | null;
  directOn: boolean;
  /** How the agent reaches it now: 'direct', 'phone' or 'none'. */
  way: 'direct' | 'phone' | 'none';
  can: string;
  example: string;
  /** The package to install it, when it is not on the phone. */
  install: string;
}

/** Each service as the owner sees it, from the phone's apps and what is connected directly. */
export function connectionsView(installed: Set<string> | null, googleOn: Set<string>, lang: 'es' | 'en'): ConnectionView[] {
  return SERVICES.map((s) => {
    const onPhone = installed ? s.packages.some((p) => installed.has(p)) : null;
    const directOn = !!s.direct && googleOn.has(s.id);
    return {
      id: s.id,
      name: s.name,
      icon: s.icon,
      group: s.group,
      onPhone,
      direct: s.direct ?? null,
      directOn,
      way: directOn ? 'direct' : onPhone ? 'phone' : 'none',
      can: s.can[lang],
      example: s.example[lang],
      install: s.packages[0]!,
    };
  });
}

/** For the agent: what it can reach and how, in a few lines. */
export function connectionsNote(view: ConnectionView[]): string {
  const direct = view.filter((v) => v.way === 'direct').map((v) => v.name);
  const phone = view.filter((v) => v.way === 'phone').map((v) => v.name);
  return [
    direct.length ? `Connected directly: ${direct.join(', ')}.` : '',
    phone.length ? `On the owner's phone (use them with your hands): ${phone.join(', ')}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}
