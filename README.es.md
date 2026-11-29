# Faro OS

**Tu propio agente de IA, en un servidor que controlas, accesible desde cualquier navegador.**

[English](README.md)

Faro OS convierte un servidor Ubuntu corriente en un sistema personal donde el agente es la interfaz. Lo abres desde el navegador del móvil, la tablet o el ordenador y hablas con un agente que hace lo que harías sentado frente a un PC: ejecutar comandos, escribir y ejecutar código, navegar, instalar software, gestionar servicios y archivos.

No es una distribución Linux nueva. Es una capa pequeña sobre Ubuntu y sobre el motor de agentes [OpenClaw](https://github.com/openclaw/openclaw) que responde a la pregunta que plantea un agente personal cuando tiene una máquina entera: quién lo autoriza, con qué cuentas y por qué puerta.

> [!WARNING]
> **Proyecto en sus inicios.** Faro OS tiene pocos días y acaba de cambiar de enfoque: ahora pone la interfaz propia del motor de agentes, y un escritorio que el agente maneja, detrás de su puerta con passkey. Lo que funciona y cómo se comprobó está en [Estado](#estado). Nada de esto ha pasado una auditoría de seguridad independiente. No lo pongas delante de datos que no puedas permitirte perder.

<p align="center">
  <img src="docs/screenshots/home.png" alt="Pantalla de inicio de Faro OS" width="49%">
  <img src="docs/screenshots/root-approval.png" alt="Aprobación de un comando de administrador" width="49%">
</p>

## Qué hace

- **Un ordenador Linux entero, manejado por el agente.** En el servidor vive un escritorio gráfico (XFCE). El agente abre programas, navega, edita documentos y te enseña el resultado; tú lo ves en vivo desde el navegador y puedes tomar el control.
- **Un espacio de trabajo de verdad.** Faro usa la interfaz propia del motor de agentes: chat con adjuntos y fotos, imágenes y documentos en la conversación, terminal, panel de navegador, los archivos que el agente ha cambiado, varias sesiones y agentes.
- **Una sola puerta, que se abre con passkey.** HTTPS en tu propio dominio, sin contraseñas. El acceso con Google se puede activar para un administrador y las personas que añada; está desactivado salvo que lo configures. Los dispositivos se dan de alta con un código de un solo uso o un QR.
- **Root, con tu permiso.** El agente corre con su propia cuenta sin privilegios. Cuando necesita root lo pide, y la petición aparece encima de lo que estés viendo: permitir una vez, permitir siempre ese comando exacto, o denegar. También puedes abrir una ventana de confianza, y cada petición queda registrada.
- **El agente se cuida solo.** Puede cambiar su identidad, su avatar, su configuración, sus habilidades y sus plugins.
- **Tus cuentas.** Suscripción de ChatGPT o Claude, niveles gratuitos o claves de API; el motor pasa al siguiente modelo cuando uno falla.
- **Una caja para varias IA.** Escribes la tarea una vez; Faro la envía al agente, o a Grok o Gemini cuando encajan mejor, y muestra a dónde fue y por qué.
- **Una bóveda para claves API**, cifradas en el servidor y que nunca vuelven a un navegador.
- **Actualizaciones con un toque**, desde las páginas de sistema de Faro.

## Cómo funciona

Faro pone una puerta (passkey) delante de la interfaz del motor OpenClaw, que nunca está expuesta a internet, y añade lo que pertenece a la máquina: dispositivos, root y actualizaciones. Las páginas de Faro viven en `/faro/`; todo lo demás es la interfaz del agente, solo para dispositivos con sesión. Faro no modifica el motor: lo configura y lo protege. Diagrama y detalles en [docs/architecture.md](docs/architecture.md) (en inglés).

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
| Inicio de sesión con passkey, alta y baja de dispositivos | Funciona. Pruebas automáticas y prueba en navegador real con autenticador virtual. |
| Interfaz del motor detrás de la puerta con passkey | Funciona. Verificado en navegador: al entrar llegas a la interfaz del motor, el chat responde y nada llega al motor sin sesión. |
| Escritorio que controla el agente | El motor arranca el escritorio XFCE y su control de pantalla está listo; se hizo una captura a través de ese control. **Aún sin verificar al agente manejándolo en una conversación real ni verlo desde el navegador.** |
| Aprobación de root sobre la interfaz del agente | Funciona. Verificado en navegador con ejecución real como root; un script de la página no puede aprobar. |
| El agente gestionándose a sí mismo | Desbloqueado: los clientes internos del motor ya se autentican. Verificado con una llamada directa; aún no en una conversación. |
| Actualizaciones desde la interfaz | Comprobación y disparo probados. **La parte con root que descarga y reinstala aún no ha completado una ejecución en un servidor real.** |
| Instalador para VPS | Funciona en el primer servidor real. Esta versión añade el escritorio, Chrome, la contraseña interna del motor y una migración de configuración; **aún sin ejecutar en un servidor real**. |
| Notificaciones con la aplicación cerrada | Sin hacer. |
| Almacenamiento en la nube, conectores | Sin hacer. |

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
