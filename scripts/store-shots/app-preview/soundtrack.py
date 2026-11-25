# Soundtrack for the App Store preview: a soft, newly written electric-piano groove under the app's own card sounds.
#   python soundtrack.py <cues.json> <repo>/assets/sounds <out.wav>
import json, sys, wave
import numpy as np

CUES, SOUNDS, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
SR = 48000
spec = json.load(open(CUES))
DUR = spec['duration']
N = int(DUR * SR) + SR
music = np.zeros((N, 2))
rng = np.random.default_rng(7)

BPM = 88
BEAT = 60 / BPM
def hz(m): return 440 * 2 ** ((m - 69) / 12)

def epiano(f, dur, vel=1.0):
    t = np.arange(int(dur * SR)) / SR
    mod = np.sin(2 * np.pi * f * 1.0 * t) * (1.6 * np.exp(-t * 6) + .25)
    tone = np.sin(2 * np.pi * f * t + mod)
    tone += .18 * np.sin(2 * np.pi * f * 2 * t) * np.exp(-t * 3)
    env = (1 - np.exp(-t * 400)) * np.exp(-t * 1.6)
    rel = np.clip((dur - t) / .08, 0, 1)
    return tone * env * rel * vel

def add(buf, sig, at, pan=0.0, gain=1.0):
    i = int(at * SR)
    j = min(len(buf), i + len(sig))
    if j <= i: return
    l, r = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
    buf[i:j, 0] += sig[:j - i] * l * gain
    buf[i:j, 1] += sig[:j - i] * r * gain

# Fmaj9 - Dm9 - Bbmaj7 - C6/9, one chord per bar, voiced close around middle C.
CHORDS = [[53, 57, 60, 64, 67], [50, 57, 60, 65, 64], [46, 57, 62, 65, 69], [48, 55, 62, 64, 69]]
BAR = 4 * BEAT
bars = int(DUR / BAR) + 1
for b in range(bars):
    chord = CHORDS[b % 4]
    t0 = b * BAR
    # Bass on 1 and the "and" of 3.
    for at, d in ((0, 1.6 * BEAT), (2.5 * BEAT, 1.2 * BEAT)):
        t = np.arange(int(d * SR)) / SR
        f = hz(chord[0] - 12)
        bass = (np.sin(2 * np.pi * f * t) + .25 * np.sin(4 * np.pi * f * t)) * np.exp(-t * 2.2) * (1 - np.exp(-t * 200))
        add(music, bass, t0 + at, 0, .32)
    # Chord stabs: beat 1 held, a soft push on the "and" of 2.
    for at, d, v in ((0, 1.9 * BEAT, .5), (1.5 * BEAT, 1.3 * BEAT, .32), (3.5 * BEAT, .5 * BEAT, .22)):
        for k, m in enumerate(chord[1:]):
            add(music, epiano(hz(m), d, v), t0 + at + k * .008, (k - 1.5) * .35, .16)
    # A short melodic answer in the second half of every other bar.
    if b % 2 == 1:
        for k, m in enumerate([72, 69, 67, 69] if b % 4 == 1 else [72, 74, 72, 69]):
            add(music, epiano(hz(m), .7 * BEAT, .45), t0 + (2 + k * .5) * BEAT, .25, .12)
    # Brushed shaker on off-beats.
    for k in range(8):
        n = rng.standard_normal(int(.06 * SR))
        n = np.diff(n, prepend=0) * np.exp(-np.arange(len(n)) / SR * 70)
        add(music, n, t0 + k * BEAT / 2 + .01, .4 if k % 2 else -.4, .05 if k % 2 else .025)

# Simple room: two short delays per side.
wet = np.zeros_like(music)
for d, g in ((.031, .28), (.047, .22), (.089, .14)):
    s = int(d * SR)
    wet[s:, 0] += music[:-s, 1] * g
    wet[s:, 1] += music[:-s, 0] * g
music = music + wet

def load(name):
    with wave.open(f'{SOUNDS}/{name}.wav') as w:
        sr, ch = w.getframerate(), w.getnchannels()
        x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(float) / 32768
    if ch == 2: x = x.reshape(-1, 2).mean(1)
    if sr != SR: x = np.interp(np.arange(int(len(x) * SR / sr)) * sr / SR, np.arange(len(x)), x)
    return x

FILE = {'tap': 'tap', 'deal': 'deal', 'draw': 'card-draw-2', 'arrange': 'arrange', 'meld': 'meld-1', 'place': 'card-place-3', 'victory': 'victory'}
GAIN = {'tap': .35, 'deal': .5, 'draw': .7, 'arrange': .75, 'meld': .75, 'place': .7, 'victory': .6}
sfx = np.zeros_like(music)
duck = np.ones(N)
for cue in spec['cues']:
    add(sfx, load(FILE[cue['sound']]), cue['at'], 0, GAIN[cue['sound']])
    if cue['sound'] == 'victory':
        i = int(cue['at'] * SR)
        ramp = np.ones(N - i) * .45
        ramp[:int(.05 * SR)] = np.linspace(1, .45, int(.05 * SR))
        back = int(2.6 * SR)
        if back < len(ramp): ramp[back:back + int(1.2 * SR)] = np.linspace(.45, 1, len(ramp[back:back + int(1.2 * SR)]))
        if back + int(1.2 * SR) < len(ramp): ramp[back + int(1.2 * SR):] = 1
        duck[i:] = ramp

mix = music * .55 * duck[:, None] + sfx
mix = mix[:int(DUR * SR)]
t = np.arange(len(mix)) / SR
mix *= np.clip(t / .25, 0, 1)[:, None] * np.clip((DUR - t) / 1.2, 0, 1)[:, None]
mix /= max(1e-9, np.abs(mix).max()) / .89
with wave.open(OUT, 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((mix * 32767).astype(np.int16).tobytes())
print(OUT, f'{DUR:.2f} s')
