import WebSocket from 'ws';

/**
 * A voice conversation with Gemini Live (Google's realtime voice model): the owner's sound goes
 * in as it is heard, the model's voice comes back as it speaks, it hears when the owner has
 * finished and stops when talked over. It answers by itself what it can, and calls tools for
 * the rest (the agent, the phone, the memory). Used by Faro Phone calls.
 *
 * https://ai.google.dev/api/live
 */

const ENDPOINT = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
const MODELS = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000';

export interface LiveTool {
  name: string;
  description: string;
  /** Each parameter: its description (all are strings); the ones in `required` must be given. */
  parameters: Record<string, string>;
  required?: string[];
  /**
   * Only shows something (a picture on the screen): the voice goes on talking while it runs, and its
   * answer is added quietly. Without this, the voice often said its sentence again after the answer.
   */
  silent?: boolean;
}

export interface LiveOptions {
  key: string;
  model: string;
  voice: string;
  instructions: string;
  tools: LiveTool[];
  /** The rate of the sound sent (PCM16 mono). */
  inputRate: number;
  /** A session to resume (Google's handle from the previous one): the call goes on with its context. */
  resume?: string;
  /** How long a silence ends the owner's turn (ms): shorter answers sooner. */
  silenceMs?: number;
  /** Faro decides when the owner's turn ends (core/src/turns.ts); the voice's own end is a long safety net. */
  turnTaking?: boolean;
}

export interface LiveEvents {
  ready(): void;
  /** The model's voice: PCM16 mono at 24 kHz, base64. */
  audio(pcm: string): void;
  /** The owner spoke over the model: what was not played yet must go. */
  interrupted(): void;
  /** What the owner said, as the model heard it (pieces). */
  heard(text: string): void;
  /** What the model said (pieces). */
  said(text: string): void;
  /** The model finished its answer. */
  turnDone(): void;
  /** The model asks for tools; each answer goes back as given. */
  tools(calls: Array<{ id: string; name: string; args: Record<string, unknown> }>): void;
  closed(reason: string): void;
  /** Google gave a handle to resume this session later (kept for a reconnect). */
  resumable?(handle: string): void;
}

/** Google's model list: the newest realtime model with native audio, kept for an hour. */
let picked: { model: string; at: number } | null = null;

export async function pickLiveModel(key: string, fetcher: typeof fetch = fetch): Promise<string> {
  if (picked && Date.now() - picked.at < 3_600_000) return picked.model;
  const response = await fetcher(MODELS, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Gemini models: HTTP ${response.status}`);
  const body = (await response.json()) as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> };
  const model = chooseLiveModel(body.models ?? []);
  if (!model) throw new Error('Gemini offers no realtime voice model for this key');
  picked = { model, at: Date.now() };
  return model;
}

/** Every realtime voice model this key may use (for the owner to choose one in Menu → AI models). */
export async function listLiveModels(key: string, fetcher: typeof fetch = fetch): Promise<string[]> {
  const response = await fetcher(MODELS, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Gemini models: HTTP ${response.status}`);
  const body = (await response.json()) as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> };
  return (body.models ?? [])
    .filter((m) => typeof m.name === 'string' && (m.supportedGenerationMethods ?? []).includes('bidiGenerateContent'))
    .map((m) => (m.name as string).replace(/^models\//, ''))
    // Only models that hold a conversation (not transcription, translation or robotics).
    .filter((name) => !/(transcribe|translate|robotics)/.test(name))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
}

/**
 * A stable conversational live model of Gemini 4 or newer first (faster to answer: tried on the
 * owner's own calls), then native audio, then stable before preview or experimental, then the newest.
 * Never transcription, translation, robotics or extended thinking (slow).
 */
export function chooseLiveModel(models: Array<{ name?: string; supportedGenerationMethods?: string[] }>): string | null {
  const live = models
    .filter((m) => typeof m.name === 'string' && (m.supportedGenerationMethods ?? []).includes('bidiGenerateContent'))
    .map((m) => m.name as string)
    .filter((name) => !/(transcribe|translate|robotics|thinking)/.test(name));
  const modern = live
    .filter((name) => /^(models\/)?gemini-(\d+)(\.\d+)?-live$/.test(name) && Number(/gemini-(\d+)/.exec(name)![1]) >= 4)
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  if (modern.length) return modern[0]!;
  if (!live.length) return null;
  const score = (name: string) => (name.includes('native-audio') ? 4 : 0) + (/(preview|exp)/.test(name) ? 0 : 2) + (/flash/.test(name) ? 1 : 0);
  live.sort((a, b) => score(b) - score(a) || b.localeCompare(a, 'en', { numeric: true }));
  return live[0]!;
}

export class GeminiLive {
  private ws: WebSocket | null = null;
  private ready = false;
  private ended = false;

  private readonly options: LiveOptions;
  private readonly on: LiveEvents;

  constructor(options: LiveOptions, on: LiveEvents) {
    this.options = options;
    this.on = on;
  }

  open(): void {
    const ws = new WebSocket(ENDPOINT, { headers: { 'x-goog-api-key': this.options.key }, handshakeTimeout: 10_000 });
    this.ws = ws;
    ws.on('open', () => ws.send(JSON.stringify({ setup: setupMessage(this.options) })));
    ws.on('message', (data) => {
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(data.toString()) as Record<string, unknown>;
      } catch {
        return;
      }
      this.handle(message);
    });
    ws.on('close', (code, reason) => this.end(`closed ${code} ${reason.toString().slice(0, 160)}`.trim()));
    ws.on('error', (error) => this.end(`error: ${error.message}`.slice(0, 200)));
  }

  /** Sound from the owner, as it is heard. */
  sendAudio(pcm: string): void {
    // An empty piece is refused by Google (it closes the session with 1007).
    if (!this.ready || !pcm) return;
    this.send({ realtimeInput: { audio: { data: pcm, mimeType: `audio/pcm;rate=${this.options.inputRate}` } } });
  }

  /** Words to say or a question to answer, as if the owner had said them (a quick action). */
  sendText(text: string): void {
    if (!this.ready) return;
    this.send({ realtimeInput: { text } });
  }

  /**
   * Tells Google the owner has stopped talking (the microphone keeps going afterwards): when steady
   * background sound keeps its listening open, this closes the owner's turn so it answers.
   */
  endOfSpeech(): void {
    if (!this.ready) return;
    this.send({ realtimeInput: { audioStreamEnd: true } });
  }

  answerTools(responses: Array<{ id: string; name: string; result: string }>): void {
    const silent = new Set(/2\.5|native-audio/.test(this.options.model) ? this.options.tools.filter((t) => t.silent).map((t) => t.name) : []);
    this.send({
      toolResponse: {
        functionResponses: responses.map((r) => ({ id: r.id, name: r.name, response: { result: r.result }, ...(silent.has(r.name) ? { scheduling: 'SILENT' } : {}) })),
      },
    });
  }

  close(): void {
    this.ended = true;
    this.ready = false;
    try {
      this.ws?.close();
    } catch {
      // already closed
    }
    this.ws = null;
  }

  private send(message: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
  }

  private end(reason: string): void {
    if (this.ended) return;
    this.ended = true;
    this.ready = false;
    this.on.closed(reason);
  }

  private handle(message: Record<string, unknown>): void {
    if (message.setupComplete) {
      this.ready = true;
      this.on.ready();
      return;
    }
    const content = message.serverContent as Record<string, unknown> | undefined;
    if (content) {
      if (content.interrupted) this.on.interrupted();
      const input = content.inputTranscription as { text?: string } | undefined;
      if (input?.text) this.on.heard(input.text);
      const output = content.outputTranscription as { text?: string } | undefined;
      if (output?.text) this.on.said(output.text);
      const turn = content.modelTurn as { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> } | undefined;
      for (const part of turn?.parts ?? []) {
        if (part.inlineData?.data && (part.inlineData.mimeType ?? '').startsWith('audio/')) this.on.audio(part.inlineData.data);
      }
      if (content.turnComplete) this.on.turnDone();
    }
    const call = message.toolCall as { functionCalls?: Array<{ id?: string; name?: string; args?: Record<string, unknown> }> } | undefined;
    if (call?.functionCalls?.length) {
      this.on.tools(call.functionCalls.map((c) => ({ id: c.id ?? '', name: c.name ?? '', args: c.args ?? {} })));
    }
    const update = message.sessionResumptionUpdate as { newHandle?: string; resumable?: boolean } | undefined;
    if (update?.resumable && update.newHandle) this.on.resumable?.(update.newHandle);
    // Google ends long sessions: the call goes on the usual way when it does.
    if (message.goAway) this.end('the session reached its time limit');
  }
}

/** The session's settings: voice, instructions, tools, transcripts both ways, endless context. */
export function setupMessage(options: LiveOptions): Record<string, unknown> {
  return {
    model: options.model.startsWith('models/') ? options.model : `models/${options.model}`,
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: options.voice } } },
    },
    systemInstruction: { parts: [{ text: options.instructions }] },
    tools: [
      {
        functionDeclarations: options.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          // Asynchronous tools are a 2.5 (native audio) feature; newer live models refuse them.
          ...(tool.silent && /2\.5|native-audio/.test(options.model) ? { behavior: 'NON_BLOCKING' } : {}),
          // A tool without parameters declares none (an empty object is refused).
          ...(Object.keys(tool.parameters).length
            ? {
                parameters: {
                  type: 'OBJECT',
                  properties: Object.fromEntries(Object.entries(tool.parameters).map(([name, description]) => [name, { type: 'STRING', description }])),
                  required: tool.required ?? [],
                },
              }
            : {}),
        })),
      },
    ],
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    contextWindowCompression: { slidingWindow: {} },
    // Resumable: a reconnect keeps what was said (no summary, no greeting again).
    sessionResumption: options.resume ? { handle: options.resume } : {},
    // The owner's turn ends after a short silence, so the answer starts sooner.
    // Google's own end of turn decides when to answer: tried leaving it to Faro's detector
    // (core/src/turns.ts) with Google's end set long, but Google then waited out its long end anyway
    // (answers 2 to 9 s late), so the detector only measures and handles talking over the agent.
    realtimeInputConfig: {
      automaticActivityDetection: { endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH', silenceDurationMs: options.silenceMs ?? 650, prefixPaddingMs: 120 },
    },
  };
}

/** Gemini's voices, with the style Google gives each (they all speak Spanish and English). */
export const LIVE_VOICES: Array<{ id: string; style: string }> = [
  ['Charon', 'Informative'], ['Puck', 'Upbeat'], ['Orus', 'Firm'], ['Fenrir', 'Excitable'], ['Iapetus', 'Clear'], ['Umbriel', 'Easy-going'],
  ['Algieba', 'Smooth'], ['Algenib', 'Gravelly'], ['Rasalgethi', 'Informative'], ['Alnilam', 'Firm'], ['Schedar', 'Even'], ['Gacrux', 'Mature'],
  ['Achird', 'Friendly'], ['Zubenelgenubi', 'Casual'], ['Sadachbia', 'Lively'], ['Sadaltager', 'Knowledgeable'], ['Enceladus', 'Breathy'],
  ['Kore', 'Firm'], ['Zephyr', 'Bright'], ['Leda', 'Youthful'], ['Aoede', 'Breezy'], ['Callirrhoe', 'Easy-going'], ['Autonoe', 'Bright'],
  ['Despina', 'Smooth'], ['Erinome', 'Clear'], ['Laomedeia', 'Upbeat'], ['Achernar', 'Soft'], ['Pulcherrima', 'Forward'], ['Vindemiatrix', 'Gentle'], ['Sulafat', 'Warm'],
].map(([id, style]) => ({ id: id!, style: style! }));

export const DEFAULT_LIVE_VOICE = 'Charon';

/** A short sample of a voice, as calls will sound: a brief Gemini Live session that says `text`. WAV. */
export async function liveSample(key: string, voice: string, text: string, tone = ''): Promise<Buffer> {
  const model = await pickLiveModel(key);
  return new Promise<Buffer>((resolve, reject) => {
    const parts: Buffer[] = [];
    let live: GeminiLive | null = null;
    const timer = setTimeout(() => finish(new Error('Gemini Live did not answer')), 20_000);
    const finish = (error?: Error) => {
      clearTimeout(timer);
      live?.close();
      if (error && !parts.length) return reject(error);
      resolve(wav(Buffer.concat(parts), 24_000));
    };
    live = new GeminiLive(
      { key, model, voice, instructions: `Read aloud exactly the text you are given, naturally, and nothing else.${tone ? ` ${tone}` : ' Warmly.'}`, tools: [], inputRate: 24_000 },
      {
        ready: () => live?.sendText(text),
        audio: (pcm) => parts.push(Buffer.from(pcm, 'base64')),
        interrupted: () => undefined,
        heard: () => undefined,
        said: () => undefined,
        turnDone: () => finish(),
        tools: () => undefined,
        closed: (reason) => finish(new Error(reason)),
      },
    );
    live.open();
  });
}

function wav(pcm: Buffer, rate: number): Buffer {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}
