/**
 * The user manual shown inside Faro (menu → Guide): what Faro can do, how things show, and what it
 * cannot do. Plain words, for anyone. Written in Markdown; {agent} becomes the agent's name.
 */

export interface ManualSection {
  id: string;
  icon: string;
  title: string;
  body: string;
}

const en: ManualSection[] = [
  {
    id: 'start',
    icon: '👋',
    title: 'Getting started',
    body: `Faro is your own assistant, **{agent}**, on your own private server. You talk to {agent} like to a person: by writing in the chat, or by voice.

- **Connect your AI** first: tap the agent's picture → *AI accounts* (your ChatGPT, Claude or Gemini account, or a key). Faro never sees your AI password.
- **Its name and picture**: tap the agent's picture to change them. *Create with AI* draws a new picture from a few words (it uses the Gemini or xAI key in the Key vault).
- **On your phone**, install **Faro Phone** (Android). It lets you call {agent}, use the animated screen and let {agent} help with the phone.
- On an iPhone or a computer, use Faro in the browser.

Talk normally. You do not need special words.`,
  },
  {
    id: 'talk',
    icon: '📞',
    title: 'Talking by voice',
    body: `- **Call**: tap the orange handset (or the animated face). {agent} greets you and listens.
- **Without touching**: say **"Hey {agent}"** / **"Oye {agent}"** when the wake phrase is on.
- **While {agent} works** on something (your mail, the web, the phone), the microphone rests by itself; {agent} tells you the result when it is ready. You can still say **"{agent}"** or **"stop / para"**.
- **Stop anything**: say *"stop"*, *"para"*, *"déjalo"*.
- **Hang up**: say *"hang up"*, *"cuelga"* or *"goodbye"*, or tap the red button.
- After the last answer the call keeps listening about 40 seconds, then steps aside quietly. Call again any time.`,
  },
  {
    id: 'companion',
    icon: '🤖',
    title: 'The animated screen (Companion)',
    body: `On the phone, the animated screen is {agent}'s face, full screen. It is the phone's main view.

- **The face is alive**: it breathes, blinks and looks around; it listens (soft rings), thinks (little dots), works (a small sign circles it: ✉️ mail, 🌤️ weather, 📅 calendar, 🔎 web…), and its mouth moves with {agent}'s voice.
- **Feelings**: ask *"make a happy face"*, *"ponte triste"*: happy, sad, angry, scared, shy, surprised, in love, sleepy, silly, calm and more.
- **Tap the face** to talk. Left alone for two minutes, it falls asleep; a tap wakes it.
- **Stroke it**: a stroke makes it react (a different face each time); keep stroking slowly and it purrs, rub quickly and it gets tickles.
- **Buttons on the right**: home (tap twice to leave), chat, behaviour modes, options (stories, songs, games, learning, today, music, shapes, animals), microphone and call.
- The big clock and the date are at the top; tap the weather chip to see the sky.
- **The camera button** (👁, in the row of buttons): on, its eyes follow you, it is glad when you come back, and it recognises the family. Off, the camera is not used at all. **Menu → Family faces** (under Family on WhatsApp, in Faro Phone): add the people at home (a few looks at the camera, whether a child, how to be with them); {agent} greets them by name, and with a child keeps to games, stories and things fine for a child. Faces stay on the phone only.
- **Touch games**: ask *"let's play"*, *"find the cat"*, *"practise letters"*: big cards appear to tap, with stars when right.
- **Chat**: the chat button opens the conversation right there, under the face.`,
  },
  {
    id: 'background',
    icon: '🌃',
    title: 'The background',
    body: `Behind the face there is a background, drawn by Faro itself (never a photo). It stays still, with only small lights twinkling (stars, lit windows), and its colours follow the time of day.

- **Pick one** in *Settings → Background of the animated screen*: city at night, beach at sunset, mountains and moon, desert, lighthouse, under the sea, garden and rainbow, fireworks, planets, northern lights and more. *Sky of the hour* goes back to the automatic sky.
- **Make your own** there with a few words: *"beach with a moon and 🐬"*. Up to three scenes together, colours and up to four emojis.
- **Or just ask** {agent}: *"put a city at night as the background"*, *"pon de fondo una playa"*.`,
  },
  {
    id: 'show',
    icon: '🦒',
    title: 'Showing things on the screen',
    body: `Ask {agent} to show something and it appears big on the animated screen, while the face waits in a corner:

- **Animals**: cat, dog, lion, giraffe, zebra, dinosaur, whale, butterfly, penguin… (about 80).
- **Things**: car, train, helicopter, rocket, pizza, cake, guitar, ball, snowman, volcano… (about 90).
- **Shapes and colours**: *"three red stars"*, *"a blue heart"*, *"a green triangle"*.
- **Letters, numbers and words**: *"the letter A"*, *"the number 7"*, *"write hola"*.
- **The weather**: *"what's the weather?"* shows the sky and the temperature.

They move in their own way: dogs hop, birds fly, fish swim across, pizzas spin. Tap to close. Great for children (one thing at a time, ask what it is) and for older people.`,
  },
  {
    id: 'cards',
    icon: '🗂️',
    title: 'Answers you can read (cards)',
    body: `When {agent} brings an answer from its work, a card appears on the animated screen while it tells you:

- **Weather**: the sky, the temperature and the place.
- **Mail**: who wrote and about what.
- **Messages** (WhatsApp and others): each person and what they wrote.
- **Lists**: news, events, steps.
- **Notes**: a short answer to read.

Close it with ✕; otherwise it goes away a while after {agent} stops talking.`,
  },
  {
    id: 'video',
    icon: '📺',
    title: 'Videos and apps',
    body: `- **Videos**: *"put on a video of puppies"*, *"ábreme YouTube con…"*. {agent} finds it on YouTube and it plays **inside the animated screen**, in a soft glowing frame. {agent} says one line and stops listening so the microphone does not hear the video. Close it with ✕. A few videos do not allow playing outside YouTube; then the frame stays empty.
- **Apps**: *"open WhatsApp"*, *"abre Maps"*. The app opens as usual, with a soft glow around the edges and {agent}'s little face at the bottom. Touch the app normally. Going back to Faro removes the frame.
- **Music**: *"play some salsa"*, or *"play what's there"* to resume. In a call {agent} says one line and hangs up so you hear it; the animated screen then shows what is playing with big play, pause and next buttons while something plays (also a video on the screen, which they drive); paused from there, they stay a minute.
- **Closing apps**: *"close YouTube Music"*, *"close all apps"*. {agent} does it as you would, from the recent apps, and comes back to Faro. A player is paused first.`,
  },
  {
    id: 'care',
    icon: '💗',
    title: '{agent} calls you',
    body: `In *Menu → Care*, choose when {agent} calls you by itself (morning, midday, afternoon, evening), how (it rings, or it simply starts talking, like an intercom), and what about (company, health, ideas, learning, fun, your interests).

When it calls, its face comes up with a line and four answers: **Talk**, **Not now, all fine**, **In writing** and **Later**. Quiet hours and a most-per-day keep it from calling too much. You can also say *"don't call me tomorrow"* or *"call me at 10 in the morning"*.`,
  },
  {
    id: 'do',
    icon: '✅',
    title: 'What {agent} can do for you',
    body: `- **Mail**: read and summarise your mail, find a message, draft replies.
- **Calendar and reminders**: what you have today, add an event, remind you of something.
- **Messages**: read WhatsApp messages, and write one when you say who and what.
- **The phone**: call someone, open an app, navigate somewhere, answer or decline an incoming call, set the volume, take steps inside apps for you.
- **The web**: look things up, news, prices, opening hours.
- **Plans**: goals, ideas, notes, expenses (*"I spent 20 on gas"*) and 100-day challenges, in *Plans*.
- **Files**: make documents, images and spreadsheets; they appear in the chat and in the *Library*.
- **Modes**: storyteller, games and other behaviours, from the sparkles button.`,
  },
  {
    id: 'cannot',
    icon: '🚫',
    title: 'What {agent} will not do (or cannot)',
    body: `- **Never tells passwords, keys or codes**, and never puts them in the chat. Secrets for {agent} go in *menu → Key vault*; it uses them without showing them.
- **Never sends, deletes or buys** anything without your clear yes for that one thing.
- **Cannot open your documents vault** (ID, insurance, health card…). Only you see them, on the phone, with your fingerprint.
- **Cannot put other apps inside the animated screen**: Android does not allow it. Videos play inside; apps open in their frame.
- **Needs the internet** and your AI account. A free AI key (for example Gemini's free tier) allows few answers a day; when it is used up, {agent} says so.
- **Faro Phone is for Android.** On iPhone, use Faro in the browser (no calls with the wake phrase).`,
  },
  {
    id: 'views',
    icon: '🖥️',
    title: 'Views',
    body: `Choose the view in *Settings → Faro opens in*, or with the view button in the chat:

- **Animated** (Companion): the face, mostly by voice. The phone's default.
- **Car**: large and calm, for the car screen or a tablet.
- **Normal**: the full chat with every section.`,
  },
  {
    id: 'privacy',
    icon: '🔒',
    title: 'Privacy and security',
    body: `- Your Faro is **yours alone**: your own server, your own data.
- You sign in with a **passkey** (your fingerprint or face on your device). New devices need your approval.
- {agent} uses **your** AI account; YoYoClaw never holds your AI credentials.
- What a screenshot or a message shows is used only for what you asked.`,
  },
  {
    id: 'help',
    icon: '💡',
    title: 'Tips and problems',
    body: `- **{agent} does not answer**: check *tap the agent's picture → AI accounts*; your AI may be out of free answers.
- **The call is silent**: check that Faro Phone has the microphone permission, and that the phone is online.
- **Something new does not show**: *menu → Updates → Update* (it updates Faro and Faro Phone).
- **Say less, do more**: short requests work best: *"summarise my mail"*, *"weather tomorrow"*, *"show a lion"*.`,
  },
];

const es: ManualSection[] = [
  {
    id: 'start',
    icon: '👋',
    title: 'Para empezar',
    body: `Faro es tu propio asistente, **{agent}**, en tu propio servidor privado. Le hablas a {agent} como a una persona: escribiendo en el chat o con la voz.

- **Conecta tu IA** primero: toca la imagen del agente → *Cuentas de IA* (tu cuenta de ChatGPT, Claude o Gemini, o una clave). Faro nunca ve la contraseña de tu IA.
- **Su nombre y su foto**: toca la foto del agente para cambiarlos. *Crear con IA* dibuja una foto nueva a partir de unas palabras (usa la clave de Gemini o de xAI del Baúl de claves).
- **En el teléfono**, instala **Faro Phone** (Android). Con él puedes llamar a {agent}, usar la pantalla animada y dejar que {agent} te ayude con el teléfono.
- En un iPhone o un ordenador, usa Faro en el navegador.

Habla normal. No hacen falta palabras especiales.`,
  },
  {
    id: 'talk',
    icon: '📞',
    title: 'Hablar con la voz',
    body: `- **Llamar**: toca el auricular naranja (o la carita animada). {agent} te saluda y te escucha.
- **Sin tocar nada**: di **"Oye {agent}"** cuando la frase de activación está encendida.
- **Mientras {agent} trabaja** en algo (tu correo, la web, el teléfono), el micrófono descansa solo; {agent} te dice el resultado cuando está listo. Aun así puedes decir **"{agent}"** o **"para"**.
- **Parar cualquier cosa**: di *"para"*, *"déjalo"*, *"cancela"*.
- **Colgar**: di *"cuelga"* o *"adiós"*, o toca el botón rojo.
- Tras la última respuesta, la llamada sigue escuchando unos 40 segundos y luego se aparta en silencio. Vuelve a llamar cuando quieras.`,
  },
  {
    id: 'companion',
    icon: '🤖',
    title: 'La pantalla animada',
    body: `En el teléfono, la pantalla animada es la cara de {agent}, a pantalla completa. Es la vista principal del teléfono.

- **La cara está viva**: respira, parpadea y mira alrededor; escucha (anillos suaves), piensa (puntitos), trabaja (un icono le da vueltas: ✉️ correo, 🌤️ tiempo, 📅 calendario, 🔎 web…), y mueve la boca con la voz de {agent}.
- **Sentimientos**: pide *"pon cara de feliz"*, *"ponte triste"*: feliz, triste, enfadado, asustado, tímido, sorprendido, enamorado, con sueño, tonto, tranquilo y más.
- **Toca la cara** para hablar. Si nadie le habla en dos minutos, se duerme; un toque la despierta.
- **Acaríciala**: una caricia la hace reaccionar (cada vez con una cara distinta); si sigues despacio ronronea, y si frotas rápido le dan cosquillas.
- **Botones a la derecha**: inicio (dos toques para salir), chat, modos de comportamiento, opciones (cuentos, canciones, juegos, aprender, el día, música, formas, animales), micrófono y llamada.
- Arriba están la hora y la fecha en grande; toca el tiempo para ver el cielo.
- **El botón de la cámara** (👁, en la fila de botones): encendido, sus ojos te siguen, se alegra cuando vuelves y reconoce a la familia. Apagado, la cámara no se usa para nada. **Menú → Caras de la familia** (bajo Familia de WhatsApp, en Faro Phone): añade a las personas de casa (unas miradas a la cámara, si es menor y cómo tratarla); {agent} las saluda por su nombre y, con un niño, se queda en juegos, cuentos y cosas aptas para niños. Las caras se quedan solo en el teléfono.
- **Juegos táctiles**: pide *"juguemos"*, *"¿dónde está el gato?"*, *"practicar letras"*: salen tarjetas grandes para tocar, con estrellas al acertar.
- **Chat**: el botón de chat abre la conversación ahí mismo, bajo la cara.`,
  },
  {
    id: 'background',
    icon: '🌃',
    title: 'El fondo',
    body: `Detrás de la cara hay un fondo dibujado por Faro (nunca una foto). Está quieto, solo con pequeñas luces que titilan (estrellas, ventanas encendidas), y sus colores siguen la hora del día.

- **Elige uno** en *Ajustes → Fondo de la pantalla animada*: ciudad de noche, playa al atardecer, montañas con luna, desierto, faro, fondo del mar, jardín con arcoíris, fuegos artificiales, planetas, aurora boreal y más. *Cielo de la hora* vuelve al cielo automático.
- **Crea el tuyo** ahí con unas palabras: *"playa con luna y 🐬"*. Hasta tres escenas juntas, colores y hasta cuatro emojis.
- **O pídeselo** a {agent}: *"pon de fondo una ciudad de noche"*, *"put a beach as the background"*.`,
  },
  {
    id: 'show',
    icon: '🦒',
    title: 'Mostrar cosas en la pantalla',
    body: `Pide a {agent} que te enseñe algo y aparece en grande en la pantalla animada, mientras la cara espera en una esquina:

- **Animales**: gato, perro, león, jirafa, cebra, dinosaurio, ballena, mariposa, pingüino… (unos 80).
- **Cosas**: coche, tren, helicóptero, cohete, pizza, tarta, guitarra, pelota, muñeco de nieve, volcán… (unas 90).
- **Formas y colores**: *"tres estrellas rojas"*, *"un corazón azul"*, *"un triángulo verde"*.
- **Letras, números y palabras**: *"la letra A"*, *"el número 7"*, *"escribe hola"*.
- **El tiempo**: *"¿qué tiempo hace?"* muestra el cielo y la temperatura.

Cada uno se mueve a su manera: el perro salta, los pájaros vuelan, los peces cruzan nadando, la pizza gira. Tócalo para cerrarlo. Ideal para niños (una cosa cada vez, preguntar qué es) y para personas mayores.`,
  },
  {
    id: 'cards',
    icon: '🗂️',
    title: 'Respuestas para leer (tarjetas)',
    body: `Cuando {agent} trae una respuesta de su trabajo, aparece una tarjeta en la pantalla animada mientras te la cuenta:

- **El tiempo**: el cielo, la temperatura y el lugar.
- **Correo**: quién escribió y de qué.
- **Mensajes** (WhatsApp y otros): cada persona y lo que escribió.
- **Listas**: noticias, citas, pasos.
- **Notas**: una respuesta corta para leer.

Ciérrala con la ✕; si no, se va sola un rato después de que {agent} deje de hablar.`,
  },
  {
    id: 'video',
    icon: '📺',
    title: 'Vídeos y aplicaciones',
    body: `- **Vídeos**: *"pon un vídeo de perritos"*, *"ábreme YouTube con…"*. {agent} lo busca en YouTube y se reproduce **dentro de la pantalla animada**, en un marco que brilla suave. {agent} dice una frase y deja de escuchar para que el micrófono no oiga el vídeo. Ciérralo con la ✕. Algunos vídeos no se dejan poner fuera de YouTube; entonces el marco se queda vacío.
- **Aplicaciones**: *"abre WhatsApp"*, *"abre Maps"*. La app se abre normal, con un brillo suave en los bordes y la carita de {agent} abajo. Úsala como siempre. Al volver a Faro, el marco se va.
- **Música**: *"pon salsa"*, o *"reproduce lo que está"* para seguir. En una llamada {agent} dice una frase y cuelga para que la escuches; luego la pantalla animada muestra lo que suena con botones grandes de reproducir, pausa y siguiente mientras algo suena (también un vídeo en la pantalla, que manejan); si pausas desde ahí, siguen un minuto.
- **Cerrar apps**: *"cierra YouTube Music"*, *"cierra todas las apps"*. {agent} lo hace como tú, desde las apps recientes, y vuelve a Faro. Si es un reproductor, primero lo pausa.`,
  },
  {
    id: 'care',
    icon: '💗',
    title: '{agent} te llama',
    body: `En *Menú → Cuidados* eliges cuándo te llama {agent} por su cuenta (mañana, mediodía, tarde, noche), cómo (suena, o empieza a hablar solo, como un interfono) y de qué (compañía, salud, ideas, aprender, diversión, tus intereses).

Cuando llama, sale su cara con una frase y cuatro respuestas: **Hablar**, **Ahora no, todo bien**, **Por escrito** y **Más tarde**. El horario de silencio y el máximo al día evitan que llame de más. También puedes decirle *"mañana no me llames"* o *"llámame a las 10 de la mañana"*.`,
  },
  {
    id: 'do',
    icon: '✅',
    title: 'Lo que {agent} puede hacer por ti',
    body: `- **Correo**: leer y resumir tu correo, buscar un mensaje, preparar respuestas.
- **Calendario y recordatorios**: qué tienes hoy, añadir una cita, recordarte algo.
- **Mensajes**: leer tus WhatsApp, y escribir uno cuando le dices a quién y qué.
- **El teléfono**: llamar a alguien, abrir una app, llevarte a un sitio, contestar o rechazar una llamada, el volumen, hacer pasos dentro de las apps por ti.
- **La web**: buscar cosas, noticias, precios, horarios.
- **Planes**: metas, ideas, notas, gastos (*"gasté 20 en gasolina"*) y retos de 100 días, en *Planes*.
- **Archivos**: crear documentos, imágenes y hojas de cálculo; aparecen en el chat y en la *Biblioteca*.
- **Modos**: cuentacuentos, juegos y otros comportamientos, desde el botón de destellos.`,
  },
  {
    id: 'cannot',
    icon: '🚫',
    title: 'Lo que {agent} no hace (o no puede)',
    body: `- **Nunca dice contraseñas, claves ni códigos**, ni los pone en el chat. Los secretos para {agent} van en *menú → Bóveda de claves*; los usa sin enseñarlos.
- **Nunca envía, borra ni compra** nada sin tu sí claro para esa cosa.
- **No puede abrir tu bóveda de documentos** (identificación, seguro, tarjeta sanitaria…). Solo tú los ves, en el teléfono, con tu huella.
- **No puede meter otras apps dentro de la pantalla animada**: Android no lo permite. Los vídeos se ven dentro; las apps se abren en su marco.
- **Necesita internet** y tu cuenta de IA. Una clave gratuita (por ejemplo, la de Gemini gratis) permite pocas respuestas al día; cuando se acaban, {agent} te lo dice.
- **Faro Phone es para Android.** En iPhone, usa Faro en el navegador (sin llamadas con la frase de activación).`,
  },
  {
    id: 'views',
    icon: '🖥️',
    title: 'Vistas',
    body: `Elige la vista en *Ajustes → Faro se abre en*, o con el botón de vista del chat:

- **Animada**: la cara, sobre todo con la voz. La del teléfono por defecto.
- **Coche**: grande y tranquila, para la pantalla del coche o una tablet.
- **Normal**: el chat completo con todas las secciones.`,
  },
  {
    id: 'privacy',
    icon: '🔒',
    title: 'Privacidad y seguridad',
    body: `- Tu Faro es **solo tuyo**: tu propio servidor, tus propios datos.
- Entras con una **llave de acceso** (tu huella o tu cara en tu dispositivo). Los dispositivos nuevos necesitan tu aprobación.
- {agent} usa **tu** cuenta de IA; YoYoClaw nunca guarda tus credenciales de IA.
- Lo que se ve en una captura o en un mensaje se usa solo para lo que pediste.`,
  },
  {
    id: 'help',
    icon: '💡',
    title: 'Consejos y problemas',
    body: `- **{agent} no responde**: mira *toca la imagen del agente → Cuentas de IA*; puede que tu IA se haya quedado sin respuestas gratis.
- **La llamada está en silencio**: comprueba que Faro Phone tiene permiso de micrófono y que el teléfono tiene internet.
- **Algo nuevo no aparece**: *menú → Actualizaciones → Actualizar* (actualiza Faro y Faro Phone).
- **Pide corto**: funciona mejor *"resume mi correo"*, *"el tiempo de mañana"*, *"enséñame un león"*.`,
  },
];

export const manualFor = (language: string): ManualSection[] => (language.startsWith('es') ? es : en);
