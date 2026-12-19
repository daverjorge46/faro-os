#!/usr/bin/env python3
"""
Faro's turn-taking: decides when the owner starts and stops talking in a voice call.

The realtime voice used to decide by itself, after a fixed silence. That cut people off when they
paused to think, and sometimes never closed the turn (steady sound around them kept it open), so
the agent stayed "listening" without answering. Here two small open models do it instead:

- Silero VAD (MIT): is there a voice in each 32 ms of sound.
- Smart Turn v3 (BSD 2-Clause, pipecat-ai): from the voice itself (intonation, how the phrase ends)
  is the phrase finished, or is the owner only pausing.

The ideas come from LiveKit Agents and Pipecat: a short pause asks the model; a finished phrase
ends the turn at once, an unfinished one waits for more (up to a limit); while the agent speaks a
voice must last a little longer to count, so "ajá" or a cough do not stop it.

Protocol (one process for all calls; JSON lines):
  in   {"id": "c1", "pcm": "<base64 int16 mono>", "rate": 24000}   sound, as it comes
       {"id": "c1", "agent": true}                                 the agent is speaking (or false)
       {"id": "c1", "close": true}                                 the call ended
  out  {"ready": true}
       {"id": "c1", "ev": "start", "back": 520}                    owner started; send the last 520 ms too
       {"id": "c1", "ev": "end", "why": "model", "p": 0.93, "silence": 220, "ms": 14}
       {"id": "c1", "ev": "short", "voiced": 280}                  a short sound while the agent spoke (ignored)
"""

from __future__ import annotations

import base64
import json
import os
import sys
import time

import numpy as np
import onnxruntime as ort

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from whisper_features import compute_whisper_log_mel_features  # noqa: E402

RATE = 16000
FRAME = 512  # Silero's window at 16 kHz (32 ms)
FRAME_MS = FRAME * 1000 // RATE

# Turn-taking settings (milliseconds), tunable from the environment.
START_MS = int(os.environ.get("FARO_TURN_START_MS", "160"))  # voice needed to start a turn
START_OVER_AGENT_MS = int(os.environ.get("FARO_TURN_OVER_AGENT_MS", "480"))  # ... while the agent speaks
FIRST_CHECK_MS = int(os.environ.get("FARO_TURN_CHECK_MS", "200"))  # silence before asking the model
SECOND_CHECK_MS = int(os.environ.get("FARO_TURN_CHECK2_MS", "700"))  # asked again after this much
MAX_SILENCE_MS = int(os.environ.get("FARO_TURN_MAX_SILENCE_MS", "1600"))  # the turn ends anyway
MAX_TURN_MS = int(os.environ.get("FARO_TURN_MAX_MS", "45000"))  # a very long turn ends anyway
PREROLL_MS = 300  # sound before the voice was confirmed, sent too (the first syllable)
THRESHOLD = float(os.environ.get("FARO_TURN_THRESHOLD", "0.5"))
VOICE = 0.6  # Silero confidence that counts as voice
QUIET = 0.35  # ... and as silence (between the two: keeps the state it had)


def session(path: str) -> ort.InferenceSession:
    options = ort.SessionOptions()
    options.inter_op_num_threads = 1
    options.intra_op_num_threads = 1
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    return ort.InferenceSession(path, sess_options=options, providers=["CPUExecutionProvider"])


class Silero:
    def __init__(self, model: ort.InferenceSession):
        self.model = model
        self.reset()

    def reset(self) -> None:
        self.state = np.zeros((2, 1, 128), dtype=np.float32)
        self.context = np.zeros((1, 64), dtype=np.float32)

    def __call__(self, frame: np.ndarray) -> float:
        x = np.concatenate((self.context, frame.reshape(1, -1)), axis=1)
        out, self.state = self.model.run(None, {"input": x, "state": self.state, "sr": np.array(RATE, dtype=np.int64)})
        self.context = x[:, -64:]
        return float(out[0][0])


def smart_turn(model: ort.InferenceSession, audio: np.ndarray) -> float:
    """Probability that the phrase in `audio` (16 kHz float, the turn so far) is finished."""
    n = RATE * 8
    audio = audio[-n:]
    if audio.size < n:
        audio = np.pad(audio, (n - audio.size, 0))  # padded at the start, as the model was trained
    features = compute_whisper_log_mel_features(audio, do_normalize=True)
    out = model.run(None, {"input_features": features[np.newaxis]})
    return float(np.asarray(out[0]).reshape(-1)[0])


def to_16k(pcm: np.ndarray, rate: int) -> np.ndarray:
    """int16 at `rate` to float32 at 16 kHz (a light low-pass, then linear steps: enough for these models)."""
    x = pcm.astype(np.float32) / 32768.0
    if rate == RATE or x.size == 0:
        return x
    if rate > RATE:
        x = np.convolve(x, np.array([0.25, 0.5, 0.25], dtype=np.float32), mode="same")
    count = int(round(x.size * RATE / rate))
    return np.interp(np.linspace(0, x.size - 1, count, dtype=np.float64), np.arange(x.size), x).astype(np.float32)


class Stream:
    """One call: its sound, and where its owner's turn is."""

    def __init__(self, sid: str, vad: ort.InferenceSession, turn: ort.InferenceSession, emit):
        self.sid = sid
        self.silero = Silero(vad)
        self.turn = turn
        self.emit = emit
        self.pending = np.zeros(0, dtype=np.float32)  # less than a frame, waiting for more
        self.recent = np.zeros(0, dtype=np.float32)  # the last seconds, for the start of a turn
        self.agent = False
        self.speaking = False  # inside the owner's turn
        self.voiced = 0  # voice heard towards a start (ms)
        self.gap = 0  # silence inside that start (ms)
        self.silence = 0  # silence inside the turn (ms)
        self.turn_ms = 0
        self.checks = 0
        self.audio: list[np.ndarray] = []  # the turn so far

    def agent_speaking(self, on: bool) -> None:
        self.agent = on

    def feed(self, x: np.ndarray) -> None:
        self.pending = np.concatenate((self.pending, x))
        while self.pending.size >= FRAME:
            frame, self.pending = self.pending[:FRAME], self.pending[FRAME:]
            self.frame(frame)

    def frame(self, frame: np.ndarray) -> None:
        self.recent = np.concatenate((self.recent, frame))[-RATE * 2 :]
        p = self.silero(frame)
        if not self.speaking:
            self.towards_start(p)
            return
        self.audio.append(frame)
        self.turn_ms += FRAME_MS
        if p >= VOICE:
            self.silence = 0
            self.checks = 0
        elif p < QUIET:
            self.silence += FRAME_MS
        if self.turn_ms >= MAX_TURN_MS:
            return self.end("long", None)
        if self.silence >= MAX_SILENCE_MS:
            return self.end("silence", None)
        if (self.checks == 0 and self.silence >= FIRST_CHECK_MS) or (self.checks == 1 and self.silence >= SECOND_CHECK_MS):
            self.checks += 1
            began = time.monotonic()
            probability = smart_turn(self.turn, np.concatenate(self.audio))
            if probability >= THRESHOLD:
                self.end("model", probability, int((time.monotonic() - began) * 1000))
            else:
                self.emit({"id": self.sid, "ev": "wait", "p": round(probability, 3), "silence": self.silence})

    def towards_start(self, p: float) -> None:
        need = START_OVER_AGENT_MS if self.agent else START_MS
        if p >= VOICE:
            self.voiced += FRAME_MS
            self.gap = 0
        elif self.voiced:
            self.gap += FRAME_MS
            # A break longer than a syllable: what was heard was not a phrase starting.
            if self.gap > 160:
                if self.agent and self.voiced >= 96:
                    self.emit({"id": self.sid, "ev": "short", "voiced": self.voiced})
                self.voiced = 0
                self.gap = 0
        if self.voiced >= need:
            back = self.voiced + self.gap + PREROLL_MS
            self.speaking = True
            self.silence = 0
            self.turn_ms = 0
            self.checks = 0
            take = min(self.recent.size, back * RATE // 1000)
            self.audio = [self.recent[-take:]] if take else []
            self.voiced = 0
            self.gap = 0
            self.emit({"id": self.sid, "ev": "start", "back": back})

    def end(self, why: str, probability: float | None, ms: int = 0) -> None:
        event = {"id": self.sid, "ev": "end", "why": why, "silence": self.silence, "turn": self.turn_ms}
        if probability is not None:
            event["p"] = round(probability, 3)
            event["ms"] = ms
        self.speaking = False
        self.audio = []
        self.silence = 0
        self.checks = 0
        self.emit(event)


def main() -> None:
    models = os.environ.get("FARO_TURN_MODELS", "/opt/faro/turn-models")
    vad = session(os.path.join(models, "silero_vad.onnx"))
    turn = session(os.path.join(models, "smart-turn-v3.onnx"))
    out = sys.stdout

    def emit(event: dict) -> None:
        out.write(json.dumps(event) + "\n")
        out.flush()

    # The first run of a model is slow: it is done now, not during a call.
    smart_turn(turn, np.zeros(RATE, dtype=np.float32))
    streams: dict[str, Stream] = {}
    emit({"ready": True})
    for line in sys.stdin:
        try:
            message = json.loads(line)
            sid = str(message.get("id", ""))
            if not sid:
                continue
            if message.get("close"):
                streams.pop(sid, None)
                continue
            stream = streams.get(sid)
            if stream is None:
                stream = streams[sid] = Stream(sid, vad, turn, emit)
            if "agent" in message:
                stream.agent_speaking(bool(message["agent"]))
            if message.get("pcm"):
                pcm = np.frombuffer(base64.b64decode(message["pcm"]), dtype=np.int16)
                stream.feed(to_16k(pcm, int(message.get("rate", RATE))))
        except Exception as error:  # one bad message never stops the others
            emit({"error": str(error)[:200]})


if __name__ == "__main__":
    main()
