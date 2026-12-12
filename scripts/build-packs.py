#!/usr/bin/env python3
"""Builds the sound packs in public/packs/ from tonejs-instruments MP3 samples (CC BY 3.0).

Usage: python3 scripts/build-packs.py <dir with one folder per npm package, e.g. guitar-acoustic/package/*.mp3>

Each sound keeps one recording every ~3 semitones (Tone.Sampler fills the gaps), shortened to a few
seconds with a fade-out and re-encoded as 96 kbps mono MP3, then stored as base64 inside the pack JSON.
Needs ffmpeg.
"""
import base64, json, os, re, subprocess, sys, tempfile

SRC = sys.argv[1]
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'packs')
NAMES = ['C', 'Cs', 'D', 'Ds', 'E', 'F', 'Fs', 'G', 'Gs', 'A', 'As', 'B']
CREDITS = 'tonejs-instruments by Nicholaus Brosowsky (github.com/nbrosowsky/tonejs-instruments), CC BY 3.0'
LICENSE = 'CC BY 3.0'


def midi(name):
    m = re.fullmatch(r'([A-G]s?)(-?\d)', name)
    return None if not m else NAMES.index(m[1]) + 12 * (int(m[2]) + 1)


def tone_name(name):
    return name.replace('s', '#')


def pick(folder, step, lo=0, hi=127):
    files = [f[:-4] for f in os.listdir(folder) if f.endswith('.mp3')]
    notes = sorted((midi(f), f) for f in files if midi(f) is not None and lo <= midi(f) <= hi)
    keep, last = [], -99
    for m, f in notes:
        if m - last >= step:
            keep.append(f)
            last = m
    return keep


def encode(path, seconds):
    with tempfile.NamedTemporaryFile(suffix='.mp3') as tmp:
        fade = 0.4
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', path, '-t', str(seconds), '-ac', '1', '-ar', '44100',
                        '-af', f'afade=t=out:st={seconds - fade}:d={fade}', '-b:a', '96k', tmp.name], check=True)
        return base64.b64encode(open(tmp.name, 'rb').read()).decode()


def sound(pkg, sid, en, fa, category, icon, seconds=3.5, step=3, lo=0, hi=127, volume=0, glide='triangle', params=None):
    folder = os.path.join(SRC, pkg, 'package')
    files = {tone_name(f): encode(os.path.join(folder, f + '.mp3'), seconds) for f in pick(folder, step, lo, hi)}
    s = {'id': sid, 'icon': icon, 'category': category, 'kind': 'sampler', 'samples': sid,
         'glide': {'oscillator': glide}, 'volume': volume, 'name': {'en': en, 'fa': fa}}
    if params:
        s['params'] = params
    return s, files


def pack(pid, en, fa, den, dfa, sounds, presets):
    sample_sets, defs = {}, []
    for s, files in sounds:
        defs.append(s)
        sample_sets[s['samples']] = {'files': files}
    data = {'format': 'melo-pack', 'version': 1, 'id': pid, 'name': {'en': en, 'fa': fa},
            'description': {'en': den, 'fa': dfa}, 'license': LICENSE, 'credits': CREDITS,
            'sampleSets': sample_sets, 'sounds': defs, 'presets': presets}
    text = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
    with open(os.path.join(OUT, f'{pid}.json'), 'w') as f:
        f.write(text)
    print(pid, len(defs), 'sounds', sum(len(v['files']) for v in sample_sets.values()), 'samples', len(text) // 1024, 'KB')
    return {'id': pid, 'file': f'{pid}.json', 'name': data['name'], 'description': data['description'],
            'license': LICENSE, 'sizeKb': len(text) // 1024, 'sounds': len(defs)}


def preset(pid, sound_id, en, fa, params):
    return {'id': pid, 'soundId': sound_id, 'name': {'en': en, 'fa': fa}, 'params': params}


os.makedirs(OUT, exist_ok=True)
listing = [
    pack('guitars', 'Guitars', 'گیتارها', 'Acoustic, electric and nylon-string guitar recordings.',
         'صدای ضبط‌شده‌ی گیتار آکوستیک، الکتریک و کلاسیک (نایلونی).',
         [sound('guitar-acoustic', 'acoustic', 'Acoustic guitar', 'گیتار آکوستیک', 'guitar', 'guitar'),
          sound('guitar-electric', 'electric', 'Electric guitar', 'گیتار الکتریک', 'guitar', 'guitar', glide='sawtooth'),
          sound('guitar-nylon', 'nylon', 'Nylon guitar', 'گیتار کلاسیک', 'guitar', 'guitar')],
         [preset('ring', 'acoustic', 'Ringing', 'طنین‌دار', {'release': 2.5}),
          preset('warm', 'electric', 'Warm', 'گرم', {'brightness': 2400, 'release': 1.2}),
          preset('gentle', 'nylon', 'Gentle', 'لطیف', {'attack': 0.02, 'brightness': 3500, 'release': 1.8})]),
    pack('bass-strings', 'Bass & strings', 'بیس و زهی‌ها', 'Electric bass, cello, violin and harp recordings.',
         'صدای ضبط‌شده‌ی بیس الکتریک، ویولنسل، ویولن و چنگ.',
         [sound('bass-electric', 'electricBass', 'Electric bass', 'بیس الکتریک', 'bass', 'bass', step=3, hi=60, volume=-3, glide='sine'),
          sound('cello', 'cello', 'Cello', 'ویولنسل', 'strings', 'violin', step=4),
          sound('violin', 'violin', 'Violin', 'ویولن', 'strings', 'violin', step=1),
          sound('harp', 'harp', 'Harp', 'چنگ', 'strings', 'strings', step=1, lo=40, hi=90)],
         [preset('finger', 'electricBass', 'Finger', 'انگشتی', {'release': 0.25, 'brightness': 2600}),
          preset('bowedCello', 'cello', 'Slow bow', 'آرشه‌ی آرام', {'attack': 0.18, 'release': 1.2}),
          preset('bowedViolin', 'violin', 'Slow bow', 'آرشه‌ی آرام', {'attack': 0.18, 'release': 1.2})]),
    pack('winds-mallets', 'Winds & mallets', 'بادی و مالت', 'Saxophone, trumpet and xylophone recordings.',
         'صدای ضبط‌شده‌ی ساکسیفون، ترومپت و زایلوفون.',
         [sound('saxophone', 'sax', 'Saxophone', 'ساکسیفون', 'winds', 'flute', step=4, volume=-4),
          sound('trumpet', 'trumpet', 'Trumpet', 'ترومپت', 'winds', 'brass', step=1, volume=-3),
          sound('xylophone', 'xylophone', 'Xylophone', 'زایلوفون', 'other', 'musicBox', seconds=2, step=1)],
         [preset('breathy', 'sax', 'Breathy', 'نفس‌دار', {'attack': 0.06, 'brightness': 3200}),
          preset('soft', 'xylophone', 'Soft mallets', 'چکش نرم', {'brightness': 2500, 'volume': -2})]),
]
with open(os.path.join(OUT, 'index.json'), 'w') as f:
    json.dump({'packs': listing}, f, ensure_ascii=False, indent=2)
