# Faro OS

**Tu propio agente de IA, en un servidor que controlas, accesible desde cualquier navegador.**

[English](README.md)

Faro OS convierte un servidor Ubuntu corriente en un sistema personal donde el agente es la interfaz. Lo abres desde el navegador del móvil, la tablet o el ordenador y hablas con un agente que hace lo que harías sentado frente a un PC: ejecutar comandos, escribir y ejecutar código, navegar, instalar software, gestionar servicios y archivos.

No es una distribución Linux nueva. Es una capa pequeña sobre Ubuntu y sobre el motor de agentes [OpenClaw](https://github.com/openclaw/openclaw) que responde a la pregunta que plantea un agente personal cuando tiene una máquina entera: quién lo autoriza, con qué cuentas y por qué puerta.

> [!WARNING]
> **Proyecto en sus inicios.** Faro OS tiene pocos días de vida. El chat, el inicio de sesión, la gestión de dispositivos, la conexión de cuentas y la aprobación de comandos de administrador funcionan y están probados como se describe en [Estado](#estado). El instalador todavía no se ha ejecutado de principio a fin en un servidor real, la voz no está hecha y nada de esto ha pasado una auditoría de seguridad independiente. No lo pongas delante de datos que no puedas permitirte perder.

<p align="center">
  <img src="docs/screenshots/home.png" alt="Pantalla de inicio de Faro OS" width="49%">
  <img src="docs/screenshots/root-approval.png" alt="Aprobación de un comando de administrador" width="49%">
</p>

## Qué hace

- **Una sola puerta, que se abre con passkey.** HTTPS en tu propio dominio, sin contraseñas y sin servicios de login de terceros. Los dispositivos se dan de alta con un código de un solo uso o con un código QR.
- **Un agente con toda la máquina.** Corre con su propia cuenta sin privilegios y hace por sí mismo todo lo que no necesita root.
- **Root, con tu permiso.** Cuando el agente necesita root, lo pide. Ves el comando exacto en tu dispositivo y lo permites una vez, permites siempre ese comando exacto, o lo deniegas. También puedes abrir una ventana de confianza, y cada petición queda registrada.
- **Tus cuentas, en tu orden.** Conecta una cuenta de ChatGPT, una suscripción de Claude, niveles gratuitos (Google AI Studio, Groq, OpenRouter) o claves de API de pago por uso, y define en qué orden se relevan los modelos.
- **Háblale.** Dicta un mensaje o mantén una conversación manos libres en español o inglés: escucha, responde breve y en voz alta, y vuelve a escuchar. Gratis: el reconocimiento de voz del navegador y una voz que eliges por idioma (la del dispositivo o voces neuronales de Microsoft, masculinas o femeninas, con varios acentos).
- **Aplicación web instalable.** Funciona en móviles y ordenadores, en español e inglés.

## Cómo funciona

```
navegador del móvil / tablet / ordenador
        │  HTTPS en tu dominio (certificado automático)
        ▼
     Caddy ──► faro-core (local)           inicio de sesión con passkey, alta de
                  │        ▲                dispositivos, sesiones, la interfaz web
                  │        │ "¿puede ejecutarse esto como root?"
                  │   faro-root (root)      ejecuta un comando solo tras tu aprobación
                  │        ▲
                  │        │ faro-sudo <comando>
                  ▼        │
           motor del agente (local, cuenta sin privilegios)
```

- El motor del agente nunca está expuesto a internet. `faro-core` es la única entrada, y responde por ti ante el motor con cabeceras que un navegador no puede fijar.
- `faro-root` es el único proceso que corre como root. No decide nada: pregunta a `faro-core`, por un socket que la cuenta del agente no puede abrir, si permitiste el comando.

Más detalle en [docs/architecture.md](docs/architecture.md) y [docs/security.md](docs/security.md) (en inglés).

## Inicio rápido

Necesitas un Ubuntu Server 24.04 o superior recién instalado (se recomiendan 4 vCPU y 8 GB de RAM), un nombre de dominio con un registro DNS A apuntando al servidor y acceso SSH con clave.

```bash
git clone https://github.com/daverjorge46/faro-os.git
cd faro-os
sudo ./install/install.sh --domain faro.ejemplo.com
```

El instalador imprime un enlace de un solo uso. Ábrelo en el móvil o en el ordenador, pon nombre a tu sistema y a tu agente, y crea tu passkey. Después entra en **Menú → Modelos y cuentas** y conecta al menos una cuenta para que el agente pueda responder.

Guía completa, con todo lo que el instalador cambia en la máquina: [docs/installation.md](docs/installation.md).

## Estado

| Área | Estado |
|---|---|
| Inicio de sesión con passkey, alta y baja de dispositivos | Funciona. Pruebas automáticas y una ejecución en navegador real con autenticador virtual. |
| Conversación con el agente (streaming, historial, actividad de herramientas) | Funciona. Cada respuesta se espera también directamente, así que un evento perdido no puede dejar la interfaz "pensando". Verificado en navegador contra OpenClaw 2026.11.3 con un modelo de pruebas. |
| Aprobación de root, reglas de "permitir siempre", ventanas de confianza, registro | Funciona. Verificado en navegador con ejecución real como root. |
| Modelos y cuentas (conectar, desconectar, prioridad) | Funciona: conectar, desconectar, arrastrar para ordenar y orientación por modelo. Probado contra el motor con credenciales de prueba; los inicios de sesión reales se están probando en la primera instalación en vivo. |
| Actualizaciones desde la interfaz (aviso y botón) | La comprobación y el disparo están probados, también en navegador contra un sustituto de GitHub. **La unidad con root que descarga y reinstala aún no se ha ejecutado en un servidor real.** |
| Instalador para VPS | Escrito y probado por piezas. **Todavía no ejecutado de principio a fin en un servidor real.** |
| Notificaciones con la aplicación cerrada | Sin hacer. Una petición de root solo te llega con la interfaz abierta. |
| Aprobación de los comandos normales (sin root) del agente | Sin hacer. Se ejecutan sin preguntar. |
| Voz (español e inglés): dictado y conversación manos libres | Rehecha sobre los servicios de voz del propio navegador. Funciona en una prueba de navegador con servicios de voz simulados: el dictado rellena la caja; la conversación escucha, pide al agente una respuesta corta y hablada, la lee en voz alta y vuelve a escuchar, sin escuchar nunca mientras habla. **Aún sin confirmar con un micrófono real.** Mejor en Chrome y Edge; a medias en Safari. |
| Elección de modelo según coste | Sin hacer. Los modelos siguen una cadena de prioridad fija con relevo ante fallos. |
| Archivos y espacios de trabajo, conectores, almacenamiento en la nube | Sin hacer. |

El plan está en [docs/roadmap.md](docs/roadmap.md).

## Cómo se construye este proyecto

Faro OS lo escribe [Claude](https://claude.com/claude-code), el modelo de IA de Anthropic, trabajando en Claude Code. El responsable del proyecto ([@daverjorge46](https://github.com/daverjorge46)) marca la dirección, toma las decisiones de producto y revisa el trabajo; el análisis y el diseño se hacen conjuntamente, en conversación.

Se dice con claridad porque importa para la confianza. El código no lo ha escrito una persona línea a línea y no ha pasado una auditoría independiente. Lo que se ha verificado, y cómo, está en [Estado](#estado); todo lo demás debe considerarse sin probar. Las revisiones, incidencias y correcciones de personas son especialmente bienvenidas.

## Seguridad

Faro OS da a un agente de IA un camino hacia root en una máquina conectada a internet. Lee [docs/security.md](docs/security.md) antes de instalarlo, y consulta [SECURITY.md](SECURITY.md) para saber cómo comunicar una vulnerabilidad.

## Contribuir

Mira [CONTRIBUTING.md](CONTRIBUTING.md). Las incidencias y los pull requests pueden escribirse en español o en inglés.

## Licencia

[MIT](LICENSE). Úsalo, cámbialo, compártelo.
