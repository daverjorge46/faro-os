# Faro OS

**Tu propio agente de IA, en un servidor que controlas, accesible desde cualquier navegador.**

[English](README.md)

> **¿No quieres montar un servidor?** [**YoYoClaw**](https://yoyo-claw.com) te aloja un Faro privado, con Faro Phone para Android, listo en minutos: **7 días gratis y después 15 $/mes**. Pruébalo en [yoyo-claw.com](https://yoyo-claw.com).

Faro OS convierte un servidor Ubuntu corriente en un sistema personal donde el agente es la interfaz. Lo abres desde el navegador del móvil, la tablet o el ordenador (se instala como aplicación) y trabajas con un agente que hace lo que harías sentado frente a un PC: ejecutar comandos, escribir y ejecutar código, navegar e iniciar sesión en webs, instalar software, gestionar archivos, correo y almacenamiento en la nube, y hacer tareas programadas.

No es una distribución Linux nueva. Es una capa pequeña sobre Ubuntu y sobre el motor de agentes [OpenClaw](https://github.com/openclaw/openclaw) que responde a la pregunta que plantea un agente personal cuando tiene una máquina entera: quién lo autoriza, con qué cuentas y por qué puerta.

> [!WARNING]
> **Proyecto en sus inicios.** Faro OS tiene pocas semanas y cambia a diario. Funciona todos los días en un servidor real, usado sobre todo desde el móvil; lo que se ha verificado, y cómo, está en [Estado](#estado). Nada de esto ha pasado una auditoría de seguridad independiente. No lo pongas delante de datos que no puedas permitirte perder.

<p align="center">
  <img src="docs/screenshots/companion-es.webp" alt="La pantalla animada (Compañero), sobre una ciudad de noche" width="32%">
  <img src="docs/screenshots/messages-es.webp" alt="Mensajes en la pantalla animada" width="32%">
  <img src="docs/screenshots/backgrounds-es.webp" alt="Eligiendo un fondo dibujado en Ajustes" width="32%">
</p>

## Qué hace

Faro se abre en su propio chat con el agente, pensado primero para el móvil, con cinco secciones abajo:

- **Chat.** Las conversaciones con el agente: crear, renombrar, fijar, archivar y eliminar. Las respuestas llegan mientras se escriben, con el trabajo que hay detrás (herramientas, búsquedas, páginas). Eliges el modelo y cuánto piensa, ves cuánto contexto queda, escribes `/` para sus habilidades o mandas una pregunta aparte a Grok o Gemini. Adjuntos de hasta 200 MB. Fotos, audio, vídeo, PDF, documentos y **modelos 3D (GLB/glTF)** se abren en el propio chat.
- **Voz.** Dicta en la caja de texto o habla con el agente en el mismo chat: el botón del micrófono es un interruptor (se cierra mientras el agente habla, y al tocarlo lo interrumpes y te escucha). La voz del agente, su acento, tono y velocidad se ajustan en Faro, y es la misma en todos los sitios donde habla.
- **Modos.** Cambia cómo habla el agente, para divertirse: serio, picante, desatado, «terapeuta», cuentacuentos, tutor de idiomas, meditación, dos para niños y más. Cada modo tiene su propia conversación y su propia memoria.
- **Compañero.** La cara animada del agente a pantalla completa, la vista principal de Faro en el móvil, para cualquiera (mayores, niños, personas que ven o se mueven con dificultad): escucha, piensa, trabaja, habla, pone caras y reacciona cuando la acaricias. Detrás, un fondo dibujado por Faro (el cielo de la hora, o una ciudad de noche, una playa, montañas, el fondo del mar… elegido en Ajustes o pidiéndolo), quieto salvo pequeñas luces que titilan, con colores que siguen la hora del día. Muestra animales, formas, letras, tarjetas, juegos y vídeos, un reproductor mientras suena música, y desde ahí el agente te llama a las horas que elijas (Cuidado). Una respuesta con algo que ver se abre encima con un gran botón Atrás.
- **Modo coche.** Una pantalla oscura y grande para una tablet en el salpicadero o un móvil en el soporte: un botón grande para hablar, lo que dijo el agente en letra grande, y Maps, Waze, música y teléfono a un toque.
- **Navegador.** Un Chrome en el servidor que compartís el agente y tú. En el móvil ves solo la página, con forma de móvil y la versión móvil de las webs; en el ordenador, una página de escritorio. Tocas, desplazas y escribes directamente, e inicias sesión tú mismo. Cuando el agente abre una página mientras trabaja, Faro te lleva a ella. El escritorio Linux completo del agente (XFCE) está a un toque.
- **Planes.** Objetivos, ideas y notas que llevas con el agente, **Gastos** (por mes y categoría), **Retos de 100 días** (un hábito al día, con racha), todo también por voz, y **Tareas**: todo lo que hace de forma programada, los próximos 7 días, el resultado de la última vez, y controles para pausar, ejecutar ahora, ver el historial, cambiar o eliminar.
- **Biblioteca.** Los archivos del agente y un mural con sus fotos, audio y vídeo. Lo que eliminas va a una papelera del servidor durante 30 días.
- **La ficha del agente.** Lo que ha hecho y tiene programado, un resumen de tu correo que él mantiene, las aprobaciones que pidió y los archivos que dicen quién es.
- **Mis documentos.** Tus papeles importantes (DNI, licencia, seguro, tarjeta sanitaria, recibos) sellados en tu servidor y mostrados tras la huella o el PIN de tu teléfono. Escanéalos con la cámara, añade un archivo o pídele al agente que traiga una copia de tu correo: puede añadir copias pero nunca las lee.

Alrededor del agente:

- **Una sola puerta, que se abre con passkey.** HTTPS en tu propio dominio, sin contraseñas. El acceso con Google se puede activar para un administrador y las personas que añada. Los dispositivos se dan de alta con un código de un solo uso o un QR.
- **Root, con tu permiso.** El agente corre con su propia cuenta sin privilegios. Cuando necesita root lo pide, y la petición aparece encima de lo que estés viendo: permitir una vez, permitir siempre ese comando exacto, o denegar. Cada petición queda registrada.
- **Secretos fuera del chat.** Cuando el agente necesita una contraseña (la de aplicación del correo, por ejemplo), la escribes en una tarjeta o en la bóveda; nunca aparece en la conversación.
- **Tus cuentas.** Suscripción de ChatGPT o Claude, niveles gratuitos o claves de API; el motor pasa al siguiente modelo cuando uno falla. Una bóveda guarda las claves API cifradas en el servidor.
- **Tu almacenamiento en la nube.** Google Drive, Dropbox u OneDrive, que conectas tú desde el navegador compartido (con [rclone](https://rclone.org)); el agente pregunta antes de borrar o sobrescribir nada.
- **Tu móvil (Android).** Faro Phone, una app que tu servidor crea y firma solo para ti: Faro mismo, una llamada de verdad con el agente con manos libres (voz a texto en tu servidor, interrumpirle, silenciar, Bluetooth), el agente usando las apps del móvil cuando se lo pides (preguntándote sí o no en el propio móvil antes de algo importante, o enseñándote dónde tocar), la música puesta y las apps cerradas desde las recientes igual que lo harías tú, y el asistente del teléfono en el botón de encendido. No entra en contraseñas, autenticadores, carteras ni bancos. Android 10 o más nuevo. También comparte la ubicación, el calendario y una foto cuando el agente los pide, sin ninguna otra app. Un solo QR la instala y la vincula, y una guía en la app explica sus permisos. Guía: [docs/faro-phone.md](docs/faro-phone.md) (en inglés).
- **Un cerebro común a todas las IA.** Contexto, memoria y habilidades en un repositorio Git privado tuyo, que recibe el agente y cada tarea que Faro manda a otra IA.
- **Tema claro y oscuro, tamaño de letra** y **actualizaciones con un toque**.

## Cómo funciona

Faro pone una puerta (passkey) delante del motor OpenClaw y del navegador compartido, que nunca están expuestos a internet, y añade lo que pertenece a la máquina y a ti: el chat, los paneles, dispositivos, root, secretos y actualizaciones. Faro vive en `/faro/`; la interfaz propia del motor sigue disponible en **Avanzado**, solo para dispositivos con sesión. Faro no modifica el motor: lo configura y lo protege. Diagrama y detalles en [docs/architecture.md](docs/architecture.md) (en inglés).

## Inicio rápido

Necesitas un **Ubuntu Server 24.04 o superior** recién instalado (se recomiendan 4 vCPU y 16 GB de RAM, mínimo 8 GB), un nombre de dominio con un registro DNS A apuntando al servidor, los puertos 80 y 443 abiertos y acceso SSH con clave. Un VPS es lo habitual; un ordenador de casa solo sirve si se puede alcanzar desde internet por esos puertos.

```bash
git clone https://github.com/daverjorge46/faro-os.git
cd faro-os
sudo ./install/install.sh --domain faro.ejemplo.com
```

El instalador imprime un enlace de un solo uso. Ábrelo en el móvil o en el ordenador, pon nombre a tu sistema y a tu agente, y crea tu passkey. Después te guía un asistente corto: el nombre, la foto y la personalidad de tu agente, conectar una cuenta de modelos (suscripción de ChatGPT o Claude, nivel gratuito o clave de API) para que pueda pensar, e instalar Faro en el móvil.

Guía completa, con todo lo que el instalador cambia en la máquina: [docs/installation.md](docs/installation.md) (en inglés).

## Estado

«Servidor real» es el único servidor donde funciona Faro OS hoy, que su dueño usa a diario, sobre todo desde un móvil Android.

| Área | Estado |
|---|---|
| Inicio de sesión con passkey, alta y baja de dispositivos | Funciona. Pruebas automáticas y prueba en navegador real con autenticador virtual. |
| Chat de Faro: conversaciones, modelos, adjuntos, archivos y media en el chat | Funciona en el servidor real, usado a diario desde el móvil. |
| Voz: dictado, conversación hablada con el micrófono como interruptor, ajustes de voz | Funciona para el dueño. En el navegador el reconocimiento es el del navegador; en Faro Phone se hace en el servidor. |
| Navegador compartido, con forma de móvil en el teléfono | Verificado en el servidor real en tamaño móvil y escritorio (abrir una web, tocar un campo, escribir, buscar) y usado por el dueño con el agente. Llevarte a la página que abre el agente: **aún sin ver en una conversación real**. |
| El escritorio completo del agente, visto y controlado desde el navegador | Funciona en el servidor real. |
| Aprobación de root | Funciona. Verificado en navegador con ejecución real como root; un script de la página no puede aprobar. |
| Planes (objetivos, ideas, notas) y la ficha del agente | Funciona en el servidor real. La sección Correo muestra lo que el agente escribe en ella. |
| Gastos y retos de 100 días | Verificado en el servidor real (añadir, resumen del mes, marcar un día, borrar). **Aún sin usar por voz en una conversación real.** |
| Modos | Usados por el dueño en el servidor real y en su móvil (elegir un modo, su propia conversación). La memoria de los modos: **nueva**. |
| Modo coche | Revisado en el servidor real a tamaño de tablet. **Aún sin probar en una tablet de coche.** |
| Tareas programadas | Lista y próximos 7 días verificados con las tareas del servidor real. Pausar verificado sin cambiar nada; ejecutar ahora y eliminar **aún sin usar en una tarea real**. |
| Eliminar archivos desde la Biblioteca | Verificada la parte del servidor (rechaza archivos protegidos e inexistentes); **aún sin usar con un archivo real**. |
| Visor 3D | Hecho y probado en la compilación; **aún sin abrir un modelo real en la interfaz**. |
| Almacenamiento en la nube | Google Drive y Dropbox conectados por el agente en el servidor real. |
| Actualizaciones desde la interfaz | Funciona: el servidor real se actualiza así varias veces al día. |
| Instalador | Se ejecuta en cada actualización del servidor real. **Aún no se ha hecho una instalación limpia de esta versión en una máquina nueva.** |
| Faro Phone | Compilada en el servidor real y usada a diario por el dueño en un Pixel (Android 17): la app, la llamada nativa, el agente usando las apps (llamadas, WhatsApp, Bluetooth, música, Maps) y el asistente en el botón de encendido. Preguntas sí/no, enseñar y notificaciones: **nuevo**. Android 10 a 12: **aún sin probar en un dispositivo real**. |
| Datos separados para cada persona | **Sin hacer.** Las personas que añadas preguntan por la caja única (un hilo cada una) y no pueden abrir el chat ni el motor del agente, pero hablan con el mismo agente, con sus archivos y su memoria. Ver [docs/security.md](docs/security.md). |
| Notificaciones con la aplicación cerrada | En Faro Phone (el agente terminó, una aprobación espera). Notificaciones web para el navegador: sin hacer. |

El plan está en [docs/roadmap.md](docs/roadmap.md) (en inglés).

## Cómo se construye este proyecto

Faro OS lo escribe [Claude](https://claude.com/claude-code), el modelo de IA de Anthropic, trabajando en Claude Code. El responsable del proyecto ([@daverjorge46](https://github.com/daverjorge46)) marca la dirección, toma las decisiones de producto y revisa el trabajo; el análisis y el diseño se hacen conjuntamente, en conversación.

Se dice con claridad porque importa para la confianza. El código no lo ha escrito una persona línea a línea y no ha pasado una auditoría independiente. Lo que se ha verificado, y cómo, está en [Estado](#estado); todo lo demás debe considerarse sin probar. Las revisiones, incidencias y correcciones de personas son especialmente bienvenidas.

## Seguridad

Faro OS da a un agente de IA un camino hacia root en una máquina conectada a internet. Lee [docs/security.md](docs/security.md) antes de instalarlo, y consulta [SECURITY.md](SECURITY.md) para saber cómo comunicar una vulnerabilidad.

## Contribuir

Mira [CONTRIBUTING.md](CONTRIBUTING.md). Las incidencias y los pull requests pueden escribirse en español o en inglés.

## Licencia

[MIT](LICENSE). Úsalo, cámbialo, compártelo.
