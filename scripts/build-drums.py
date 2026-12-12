#!/usr/bin/env python3
"""
Builds the recorded drum kit (public/samples/drums/*.mp3) from Virtuosity Drums
(https://github.com/sfzinstruments/virtuosity_drums, CC0 1.0 — public domain).

Each drum = one hit, mixed from the close mic + overheads + room (like a mixed kit),
trimmed, faded and encoded as mono-compatible stereo MP3. Needs git, curl and ffmpeg.
Usage: python3 scripts/build-drums.py <work dir>
"""
import os, re, subprocess, sys

REPO = 'https://github.com/sfzinstruments/virtuosity_drums.git'
RAW = 'https://raw.githubusercontent.com/sfzinstruments/virtuosity_drums/master/'
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'samples', 'drums')

# name: (folder per mic, file prefix per mic, mic weights, max seconds, which velocity layer: 'top' or 'second')
DRUMS = {
    'kick':       ({'kickmic': 'kick', 'oh': 'kick', 'room': 'kick'}, 'kick_snon', {'kickmic': 1.0, 'oh': 0.5, 'room': 0.35}, 1.2),
    'snare':      ({'snaremic': 'snare', 'oh': 'snare', 'room': 'snare'}, 'snare_center', {'snaremic': 0.9, 'oh': 0.6, 'room': 0.4}, 1.2),
    'rim':        ({'snaremic': 'snare', 'oh': 'snare', 'room': 'snare'}, 'snare_crossstick', {'snaremic': 0.9, 'oh': 0.6, 'room': 0.3}, 0.6),
    'rimshot':    ({'snaremic': 'snare', 'oh': 'snare', 'room': 'snare'}, 'snare_rimshot', {'snaremic': 0.9, 'oh': 0.6, 'room': 0.4}, 1.2),
    'closedHat':  ({'oh': 'hh', 'room': 'hh'}, 'hh_closed', {'oh': 1.0, 'room': 0.3}, 0.5),
    'halfHat':    ({'oh': 'hh', 'room': 'hh'}, 'hh_half', {'oh': 1.0, 'room': 0.3}, 1.0),
    'openHat':    ({'oh': 'hh', 'room': 'hh'}, 'hh_open', {'oh': 1.0, 'room': 0.3}, 2.0),
    'pedalHat':   ({'oh': 'hh', 'room': 'hh'}, 'hh_pedal', {'oh': 1.0, 'room': 0.3}, 0.5),
    'crash':      ({'oh': 'crash', 'room': 'crash'}, 'crash_crash', {'oh': 1.0, 'room': 0.4}, 3.5),
    'ride':       ({'oh': 'ride', 'room': 'ride'}, 'ride_ride', {'oh': 1.0, 'room': 0.4}, 2.5),
    'rideBell':   ({'oh': 'ride', 'room': 'ride'}, 'ride_bell', {'oh': 1.0, 'room': 0.4}, 2.5),
    'highTom':    ({'mid': 'htom', 'oh': 'htom', 'room': 'htom'}, 'htom_center', {'mid': 0.9, 'oh': 0.6, 'room': 0.4}, 1.5),
    'lowTom':     ({'mid': 'ltom', 'oh': 'ltom', 'room': 'ltom'}, 'ltom_center', {'mid': 0.9, 'oh': 0.6, 'room': 0.4}, 1.8),
    # more articulations (round 10: "more and more interesting drums")
    'kickDry':    ({'kickmic': 'kick', 'oh': 'kick', 'room': 'kick'}, 'kick_snoff', {'kickmic': 1.0, 'oh': 0.4, 'room': 0.2}, 1.0),
    'snareFlam':  ({'snaremic': 'snare', 'oh': 'snare', 'room': 'snare'}, 'snare_flam', {'snaremic': 0.9, 'oh': 0.6, 'room': 0.4}, 1.2),
    'snareRoll':  ({'snaremic': 'snare', 'oh': 'snare', 'room': 'snare'}, 'snare_buzz', {'snaremic': 0.9, 'oh': 0.6, 'room': 0.4}, 1.0),
    'snareMuted': ({'snaremic': 'snare', 'oh': 'snare', 'room': 'snare'}, 'snare_muted', {'snaremic': 1.0, 'oh': 0.4, 'room': 0.2}, 0.6),
    'snareSoft':  ({'snaremic': 'snare', 'oh': 'snare', 'room': 'snare'}, 'snare_offcenter', {'snaremic': 0.9, 'oh': 0.6, 'room': 0.4}, 1.0),
    'snareOff':   ({'snaremic': 'snareoff', 'oh': 'snareoff', 'room': 'snareoff'}, 'snareoff_center', {'snaremic': 0.9, 'oh': 0.6, 'room': 0.4}, 1.0),
    'stickShot':  ({'snaremic': 'snare', 'oh': 'snare', 'room': 'snare'}, 'snare_stickshot1', {'snaremic': 0.9, 'oh': 0.6, 'room': 0.4}, 0.6),
    'crashSizzle':({'oh': 'crash', 'room': 'crash'}, 'crash_sizzle', {'oh': 1.0, 'room': 0.4}, 3.5),
    'flatRide':   ({'oh': 'flatride', 'room': 'flatride'}, 'flatride_ride', {'oh': 1.0, 'room': 0.4}, 2.0),
    'hatQuarter': ({'oh': 'hh', 'room': 'hh'}, 'hh_34', {'oh': 1.0, 'room': 0.3}, 1.2),
    'tomMuted':   ({'mid': 'ltom', 'oh': 'ltom', 'room': 'ltom'}, 'ltom_muted', {'mid': 0.9, 'oh': 0.6, 'room': 0.4}, 0.8),
    'tomRim':     ({'mid': 'ltom', 'oh': 'ltom', 'room': 'ltom'}, 'ltom_rimshot', {'mid': 0.9, 'oh': 0.6, 'room': 0.4}, 1.5),
    # the "lofi" microphone of the whole kit: small, crunchy, perfect for lo-fi beats
    'lofiKick':   ({'lofi': 'kick'}, 'kick_snon', {'lofi': 1.0}, 1.0),
    'lofiSnare':  ({'lofi': 'snare'}, 'snare_center', {'lofi': 1.0}, 1.0),
    'lofiRim':    ({'lofi': 'snare'}, 'snare_crossstick', {'lofi': 1.0}, 0.5),
    'lofiHat':    ({'lofi': 'hh'}, 'hh_closed', {'lofi': 1.0}, 0.4),
    'lofiOpenHat':({'lofi': 'hh'}, 'hh_open', {'lofi': 1.0}, 1.5),
    'lofiRide':   ({'lofi': 'ride'}, 'ride_ride', {'lofi': 1.0}, 2.0),
    'lofiCrash':  ({'lofi': 'crash'}, 'crash_crash', {'lofi': 1.0}, 3.0),
    'lofiTom':    ({'lofi': 'ltom'}, 'ltom_center', {'lofi': 1.0}, 1.2),
}
# percussion: folder under Samples/perc/<mic>/, file pattern, seconds
PERC = {
    'cowbell':    ('cowbell', 'Cowbell1_Normal_v3_rr1', 0.8),
    'clave':      ('claves', 'Claves1_Hit_v3_rr1', 0.5),
    'highConga':  ('conga', 'Conga_17_HitHM1_71_127_rr1', 0.8),
    'lowConga':   ('conga', 'Conga_22_HitN_101_127_rr1', 1.0),
    'shaker':     ('shaker', 'LShaker_Shake1D', 0.5),
    'tambourine': ('tambourine', 'Tamb1_Shake', 0.8),
    'triangle':   ('triangle', 'Triangle1_HitM_v1', 2.0),
    'bongo':      ('bongoh', 'BongoH_Hit1_v3_rr1', 0.6),
    'lowBongo':   ('bongol', 'BongoL_Hit1_v3_rr1', 0.7),
    'tumba':      ('tumba', 'Tumba_24_HitN_101_127_rr1', 1.0),
    'agogoHigh':  ('agogo', 'Agogo_High_v2_rr1', 0.8),
    'agogoLow':   ('agogo', 'Agogo_Low_v2_rr1', 0.8),
    'cabasa':     ('cabasa', 'Cabasa1_Rub_v2_rr1', 0.5),
    'guiro':      ('guiro', 'Guiro_Fast_rr1', 0.8),
    'sleighbells':('sleighbells', 'Sleighbells_Hit_rr1', 1.2),
    'vibraslap':  ('vibraslap', 'Vibraslap1_1_Hit_71_127_rr1', 1.5),
    'whistle':    ('whistle', 'BallWhistle_Short-001', 0.6),
    'belltree':   ('belltree', 'BellTree_Stroke_rr1', 2.5),
}

def run(*a, **k):
    return subprocess.run(a, check=True, capture_output=True, text=True, **k).stdout

def main(work):
    os.makedirs(work, exist_ok=True)
    os.makedirs(OUT, exist_ok=True)
    repo = os.path.join(work, 'repo')
    if not os.path.isdir(repo):
        run('git', 'clone', '-q', '--depth', '1', '--filter=blob:none', '--no-checkout', REPO, repo)
    files = run('git', '-C', repo, 'ls-tree', '-r', '--name-only', 'HEAD', 'Samples').split('\n')

    def fetch(path):
        local = os.path.join(work, 'dl', path.replace('/', '_'))
        os.makedirs(os.path.dirname(local), exist_ok=True)
        if not os.path.exists(local):
            run('curl', '-sSfL', '-o', local, RAW + path)
        return local

    def top_layer(prefix_re):
        """The second-loudest velocity layer, first round robin (the loudest is often harsh)."""
        found = {}
        for f in files:
            m = re.search(prefix_re + r'_vl(\d+)_rr1\.flac$', f) or re.search(prefix_re + r'_vl(\d+)\.flac$', f)
            if m:
                found[int(m.group(1))] = f
        if not found:
            return None
        layers = sorted(found)
        return found[layers[-2] if len(layers) > 2 else layers[-1]]

    def mix(name, inputs, seconds):
        out = os.path.join(OUT, f'{name}.mp3')
        args = ['ffmpeg', '-y', '-loglevel', 'error']
        for path, _ in inputs:
            args += ['-i', path]
        n = len(inputs)
        weights = ' '.join(str(w) for _, w in inputs)
        fade = max(0.05, seconds * 0.3)
        flt = f"amix=inputs={n}:weights={weights}:normalize=0,atrim=0:{seconds},afade=t=out:st={seconds - fade}:d={fade},loudnorm=I=-14:TP=-1.5,aresample=44100" if n > 1 else \
              f"atrim=0:{seconds},afade=t=out:st={seconds - fade}:d={fade},loudnorm=I=-14:TP=-1.5,aresample=44100"
        args += ['-filter_complex', flt, '-ac', '2', '-b:a', '128k', out]
        run(*args)
        print(name, os.path.getsize(out))

    for name, (folders, prefix, weights, seconds) in DRUMS.items():
        inputs = []
        for mic, folder in folders.items():
            f = top_layer(rf'Samples/{mic}/{folder}/{mic}_{prefix}')
            if f:
                inputs.append((fetch(f), weights[mic]))
        if inputs:
            mix(name, inputs, seconds)
        else:
            print('missing', name)

    for name, (folder, pattern, seconds) in PERC.items():
        inputs = []
        for mic, w in (('close', 1.0), ('room', 0.4)):
            cands = sorted(f for f in files if f.startswith(f'Samples/perc/{mic}/{folder}/') and pattern in f)
            if cands:
                inputs.append((fetch(cands[0]), w))
        if inputs:
            mix(name, inputs, seconds)
        else:
            print('missing', name)

if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else '/tmp/vdrums')
