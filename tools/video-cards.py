#!/usr/bin/env python3
"""Contact sheets, facts, speech and meta files for the talk's videos.

Re-run with:   python3 tools/video-cards.py
Options:       --force        redo everything for the chosen videos
               --only TEXT    only videos whose file name contains TEXT
               --no-speech    skip the speech model (cards and facts only)

For every slides/*.mp4 (top level only) it writes into slides/cards/ (a git-ignored
folder; frames and transcripts of people never leave it):
  <name>.card.png, <name>.card-2.png ...  contact sheet(s), frames in reading order
                                          with m:ss stamps, from scene changes AND
                                          even steps through time, near-twins removed
  <name>.audio.png                        the whole soundtrack as a spectrogram
  <name>.facts.json                       ffprobe/ffmpeg facts, frame times, speech verdict
  <name>.srt | <name>.nospeech.srt        word-timed transcript (house whisper command)
  <name>.md                               meta file; the description sections are TODO
  INDEX.md                                one row per video

Work already done is skipped. Speech verdicts: a first guess is made from the
transcript's shape; a person's call can be kept in slides/cards/speech-decisions.json
as {"<name>": {"speech": true|false|"uncertain", "why": "..."}} and wins over the guess.
Read only on the videos. Needs ffmpeg, ffprobe, PIL, numpy and mlx_whisper.
"""
import json, os, re, shutil, subprocess, sys, tempfile, urllib.parse
from fractions import Fraction
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageStat

ROOT = Path(__file__).resolve().parent.parent
SLIDES = ROOT / 'slides'
CARDS = SLIDES / 'cards'
DECK = ROOT / 'documents' / 'talk-deck.json'
FFMPEG = '/opt/homebrew/bin/ffmpeg'
FFPROBE = '/opt/homebrew/bin/ffprobe'
WHISPER = shutil.which('mlx_whisper') or '/Library/Frameworks/Python.framework/Versions/3.13/bin/mlx_whisper'
MODEL = 'mlx-community/whisper-large-v3-turbo'

TILE_W, GAP, COLS = 312, 6, 6
PER_CARD = 24
MIN_FRAMES = 12
TWIN = 0.004          # diff() (0..1) under which two frames are twins
BLACK = 5.0           # mean luma (0..255) under which a frame is black
HEADER_H = 92
FONT_PATHS = ['/System/Library/Fonts/Helvetica.ttc', '/System/Library/Fonts/HelveticaNeue.ttc',
              '/System/Library/Fonts/Supplemental/Arial.ttf']


def font(size, bold=False):
    for p in FONT_PATHS:
        try:
            return ImageFont.truetype(p, size, index=1 if (bold and p.endswith('Helvetica.ttc')) else 0)
        except Exception:
            continue
    return ImageFont.load_default()


def run(cmd, **kw):
    return subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, **kw)


# ---------- facts ----------
def probe(path):
    r = run([FFPROBE, '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', str(path)])
    j = json.loads(r.stdout)
    v = next(s for s in j['streams'] if s['codec_type'] == 'video')
    a = next((s for s in j['streams'] if s['codec_type'] == 'audio'), None)
    fps = float(Fraction(v['r_frame_rate'])) if v.get('r_frame_rate') not in (None, '0/0') else 0.0
    sar = 1.0
    try:
        n, d = v.get('sample_aspect_ratio', '1:1').split(':')
        if float(d) and float(n):
            sar = float(n) / float(d)
    except Exception:
        pass
    dur = float(j['format'].get('duration') or v.get('duration') or 0)
    return {
        'seconds': round(dur, 3), 'minutes': round(dur / 60, 2),
        'size_mb': round(int(j['format']['size']) / 1e6, 1),
        'width': v['width'], 'height': v['height'], 'sar': round(sar, 4),
        'fps': round(fps, 3), 'video_codec': v['codec_name'],
        'audio': a is not None,
        'audio_codec': a['codec_name'] if a else None,
        'channels': a['channels'] if a else None,
        'sample_rate': int(a['sample_rate']) if a else None,
    }


def loudness(path):
    r = run([FFMPEG, '-nostdin', '-hide_banner', '-nostats', '-i', str(path), '-map', '0:a:0',
             '-af', 'ebur128=peak=true', '-f', 'null', '-'])
    txt = r.stderr
    tail = txt[txt.rfind('Summary:'):] if 'Summary:' in txt else txt
    li = re.search(r'I:\s+(-?[\d.]+|-inf)\s+LUFS', tail)
    tp = re.search(r'Peak:\s+(-?[\d.]+|-inf)\s+dBFS', tail)
    f = lambda m: (None if (not m or m.group(1) == '-inf') else float(m.group(1)))
    return f(li), f(tp)


# ---------- frames ----------
def thumbs(path, start, length, fps, w=64):
    """Small frames for brightness scans: returns [(time, PIL image)]."""
    tmp = Path(tempfile.mkdtemp(prefix='vc-thumbs-', dir=TMP))
    cmd = [FFMPEG, '-nostdin', '-v', 'error']
    if start is not None:
        cmd += ['-ss', f'{start:.3f}']
    cmd += ['-i', str(path), '-t', f'{length:.3f}', '-vf', f'fps={fps},scale={w}:-2', '-an',
            str(tmp / 't%04d.png')]
    run(cmd)
    out = []
    for i, p in enumerate(sorted(tmp.glob('t*.png'))):
        im = Image.open(p).convert('RGB'); im.load()
        out.append(((start or 0) + i / fps, im))
    shutil.rmtree(tmp, ignore_errors=True)
    return out


def luma(im):
    """Brightness of a frame, 0..255. A frame that is dark but holds bright marks
    (stars, small text) counts as at least BLACK, so a credit on black is not a fade."""
    L = np.asarray(im.convert('L'), dtype=np.float32)
    mean = float(L.mean())
    if mean < BLACK and float(np.percentile(L, 99.5)) > 60:
        return BLACK + 0.5
    return mean


def first_real_time(path, dur):
    """First frame that is not black, then past the fade-in to its settled brightness."""
    ts = thumbs(path, 0, min(5.0, max(dur, 0.1)), 10)
    if not ts:
        return 0.0
    first = next((t for t, im in ts if luma(im) >= BLACK), ts[0][0])
    window = [(t, luma(im)) for t, im in ts if first <= t <= first + 1.5]
    top = max(b for _, b in window)
    return next(t for t, b in window if b >= 0.85 * top)


def last_real_time(path, dur):
    span = min(20.0, dur)   # far enough back to get out of a long black tail
    start = max(0.0, dur - span)
    ts = thumbs(path, start, span, 10)
    if not ts:
        return max(0.0, dur - 0.05)
    good = [(t, luma(im)) for t, im in ts if luma(im) >= BLACK]
    if not good:
        return ts[-1][0]
    last_t = good[-1][0]
    # skip back out of a fade-out to the settled brightness
    win = [(t, b) for t, b in good if last_t - 1.5 <= t <= last_t]
    top = max(b for _, b in win)
    return [t for t, b in win if b >= 0.85 * top][-1]


def scene_times(path):
    r = run([FFMPEG, '-nostdin', '-hide_banner', '-i', str(path), '-an',
             '-vf', "scale=320:-2,select='gt(scene,0.22)',showinfo", '-f', 'null', '-'])
    ts = [float(x) for x in re.findall(r'pts_time:([\d.]+)', r.stderr)]
    out = []
    for t in ts:
        if not out or t - out[-1] > 1.0:
            out.append(t)
    return out


def grab(path, t, w, h, dest):
    """One tile-sized frame at time t. Returns the PIL image (RGB)."""
    r = run([FFMPEG, '-nostdin', '-v', 'error', '-y', '-ss', f'{max(t, 0):.3f}', '-i', str(path),
             '-frames:v', '1', '-vf', f'scale={w}:{h}:flags=lanczos', str(dest)])
    if not dest.exists():
        return None
    im = Image.open(dest).convert('RGB'); im.load()
    return im


def diff(a, b):
    """How different two frames are, 0..1: mean change plus the share of pixels that moved,
    at 160x90 so that a thin moving line on a still picture still counts."""
    s = (160, 90)
    A = np.asarray(a.resize(s, Image.BOX), dtype=np.float32)
    B = np.asarray(b.resize(s, Image.BOX), dtype=np.float32)
    d = np.abs(A - B).max(axis=2)
    return float(d.mean() / 255.0 + (d > 16).mean())


def choose_frames(path, info, tile_h):
    """Merge scene-change frames and evenly spaced frames; drop twins; return
    [(time, image, kind)] in time order, plus the shot count."""
    dur = info['seconds']
    t0 = first_real_time(path, dur)
    t1 = last_real_time(path, dur)
    if t1 < t0:
        t1 = t0
    scenes = [t + 0.12 for t in scene_times(path) if t0 < t < t1]
    n_shots = len(scenes) + 1
    ncards = -(-int(dur) // 360) or 1
    n_even = 16 * max(ncards, 1)
    cap = PER_CARD * (max(ncards, 2) if n_shots > PER_CARD else ncards)
    span = t1 - t0
    even = [t0 + span * i / (n_even - 1) for i in range(n_even)] if span > 0.25 else [t0]
    cand = {round(t0, 2): 'first', round(t1, 2): 'last'}
    for t in scenes:
        cand.setdefault(round(min(t, t1), 2), 'scene')
    for t in even:
        cand.setdefault(round(t, 2), 'even')
    if span <= 0.25:
        cand = {round(t0, 2): 'first'}
    tmp = Path(tempfile.mkdtemp(prefix='vc-frames-', dir=TMP))
    frames = []
    for i, (t, kind) in enumerate(sorted(cand.items())):
        im = grab(path, t, TILE_W, tile_h, tmp / f'f{i}.png')
        if im is not None:
            frames.append({'t': t, 'im': im, 'kind': kind})
    shutil.rmtree(tmp, ignore_errors=True)
    rank = {'first': 3, 'last': 3, 'scene': 2, 'even': 1}
    # a black frame between shots tells nothing: drop it (the first and last are already real frames)
    frames = [f for f in frames if f['kind'] in ('first', 'last') or luma(f['im']) >= BLACK] or frames

    def drop_twins(fr):
        while True:
            worst = None
            for i in range(len(fr) - 1):
                d = diff(fr[i]['im'], fr[i + 1]['im'])
                close = fr[i + 1]['t'] - fr[i]['t'] < 0.8 and d < 0.05   # a dissolve's two halves
                if (d < TWIN or close) and (worst is None or d < worst[0]):
                    worst = (d, i)
            if worst is None:
                return fr
            i = worst[1]
            a, b = fr[i], fr[i + 1]
            # keep the higher rank; on a tie, keep the earlier unless the later is the last
            gone = i + 1 if (rank[a['kind']] > rank[b['kind']] or
                             (rank[a['kind']] == rank[b['kind']] and b['kind'] != 'last')) else i
            if rank[fr[gone]['kind']] == 3 and len(fr) > 1:
                gone = i if gone == i + 1 else i + 1
            del fr[gone]

    frames = drop_twins(frames)
    # thin to the cap: lose the frame whose removal opens the smallest gap in time,
    # weighing scene frames heavier than evenly spaced ones
    while len(frames) > cap:
        best = None
        for i in range(1, len(frames) - 1):
            gap = frames[i + 1]['t'] - frames[i - 1]['t']
            key = gap * (1 + rank[frames[i]['kind']])
            if best is None or key < best[0]:
                best = (key, i)
        del frames[best[1]]
    # top up to the minimum from the middles of the widest gaps, if they hold something new
    tmp = Path(tempfile.mkdtemp(prefix='vc-frames-', dir=TMP))
    tried = set()
    n_try = 0
    while len(frames) < min(MIN_FRAMES, cap) and n_try < 40:
        n_try += 1
        gaps = sorted(((frames[i + 1]['t'] - frames[i]['t'], i) for i in range(len(frames) - 1)
                       if (i, round(frames[i]['t'], 2), round(frames[i + 1]['t'], 2)) not in tried),
                      reverse=True)
        if not gaps or gaps[0][0] < 0.3:
            break
        _, i = gaps[0]
        tried.add((i, round(frames[i]['t'], 2), round(frames[i + 1]['t'], 2)))
        tm = (frames[i]['t'] + frames[i + 1]['t']) / 2
        im = grab(path, tm, TILE_W, tile_h, tmp / f'x{n_try}.png')
        if im is None:
            continue
        if diff(im, frames[i]['im']) >= TWIN and diff(im, frames[i + 1]['im']) >= TWIN:
            frames.insert(i + 1, {'t': round(tm, 2), 'im': im, 'kind': 'even'})
            tried = set()
    shutil.rmtree(tmp, ignore_errors=True)
    return frames, n_shots


def stamp(t, fine):
    m, s = divmod(t, 60)
    if fine:
        return f'{int(m)}:{s:04.1f}'
    return f'{int(m)}:{int(s):02d}'


def fmt_fps(fps):
    return ('%.2f' % fps).rstrip('0').rstrip('.')


def draw_cards(name, info, frames, tile_h, out_dir):
    fine = info['seconds'] < 30
    n = len(frames)
    ncards = -(-n // PER_CARD)
    per = -(-n // ncards)
    per = -(-per // COLS) * COLS if ncards > 1 else per
    per = min(per, PER_CARD)
    paths = []
    f_big, f_small, f_tag = font(31, True), font(24), font(22, True)
    for ci in range(ncards):
        chunk = frames[ci * per:(ci + 1) * per]
        if not chunk:
            break
        rows = -(-len(chunk) // COLS)
        W = COLS * TILE_W + (COLS + 1) * GAP
        H = HEADER_H + rows * (tile_h + GAP) + GAP
        img = Image.new('RGB', (W, H), (18, 18, 22))
        d = ImageDraw.Draw(img)
        d.text((GAP + 8, 8), f'{name}.mp4', font=f_big, fill=(255, 255, 255))
        line = f"{info['minutes']:.1f} min   |   {info['width']}x{info['height']}   |   {fmt_fps(info['fps'])} fps"
        if ncards > 1:
            line += f"   |   card {ci + 1} of {ncards}: {stamp(chunk[0]['t'], fine)} to {stamp(chunk[-1]['t'], fine)}"
        d.text((GAP + 8, 52), line, font=f_small, fill=(200, 200, 210))
        for k, fr in enumerate(chunk):
            r_, c_ = divmod(k, COLS)
            x = GAP + c_ * (TILE_W + GAP)
            y = HEADER_H + GAP + r_ * (tile_h + GAP)
            img.paste(fr['im'], (x, y))
            label = stamp(fr['t'], fine)
            tw = d.textlength(label, font=f_tag)
            d.rectangle([x, y + tile_h - 30, x + tw + 14, y + tile_h], fill=(0, 0, 0))
            d.text((x + 7, y + tile_h - 28), label, font=f_tag, fill=(255, 240, 120))
        p = out_dir / (f'{name}.card.png' if ci == 0 else f'{name}.card-{ci + 1}.png')
        img.save(p, optimize=True)
        paths.append(p)
    return paths


# ---------- audio picture ----------
def audio_picture(path, info, dest):
    W, SPEC_H, WAVE_H, AX_H = 1900, 200, 56, 44
    tmp = Path(tempfile.mkdtemp(prefix='vc-audio-', dir=TMP))
    spec, wave = tmp / 's.png', tmp / 'w.png'
    run([FFMPEG, '-nostdin', '-v', 'error', '-y', '-i', str(path), '-filter_complex',
         f'[0:a:0]aformat=channel_layouts=mono,apad=whole_dur={info['seconds']},atrim=duration={info['seconds']},showspectrumpic=s={W}x{SPEC_H}:legend=0:fscale=log:color=fire:scale=log[v]',
         '-map', '[v]', '-frames:v', '1', str(spec)])
    run([FFMPEG, '-nostdin', '-v', 'error', '-y', '-i', str(path), '-filter_complex',
         f'[0:a:0]aformat=channel_layouts=mono,apad=whole_dur={info['seconds']},atrim=duration={info['seconds']},showwavespic=s={W}x{WAVE_H}:colors=0xffd060[v]',
         '-map', '[v]', '-frames:v', '1', str(wave)])
    if not spec.exists():
        shutil.rmtree(tmp, ignore_errors=True)
        return False
    img = Image.new('RGB', (W, SPEC_H + WAVE_H + AX_H), (18, 18, 22))
    img.paste(Image.open(spec).convert('RGB'), (0, 0))
    if wave.exists():
        img.paste(Image.open(wave).convert('RGB'), (0, SPEC_H))
    d = ImageDraw.Draw(img)
    f = font(20)
    dur = info['seconds']
    # a tick at a round step so that there are 6 to 14 of them
    for step in (1, 2, 5, 10, 15, 30, 60, 120, 300):
        if dur / step <= 14:
            break
    t = 0.0
    y0 = SPEC_H + WAVE_H
    while t <= dur + 1e-6:
        x = min(W - 1, int(round(t / dur * (W - 1)))) if dur else 0
        d.line([x, y0, x, y0 + 9], fill=(230, 230, 230), width=2)
        label = stamp(t, False)
        tw = d.textlength(label, font=f)
        d.text((min(max(x - tw / 2, 2), W - tw - 2), y0 + 12), label, font=f, fill=(230, 230, 230))
        t += step
    img.save(dest, optimize=True)
    shutil.rmtree(tmp, ignore_errors=True)
    return True


# ---------- speech ----------
def transcribe(path, dest):
    tmp = Path(tempfile.mkdtemp(prefix='vc-wav-', dir=TMP))
    wav = tmp / 'a.wav'
    r = run([FFMPEG, '-nostdin', '-v', 'error', '-y', '-i', str(path), '-vn', '-map', '0:a:0', '-ac', '1',
             '-ar', '16000', '-c:a', 'pcm_s16le', str(wav)])
    ok = wav.exists()
    if ok:
        r = run([WHISPER, str(wav), '--model', MODEL, '--language', 'en', '--output-dir', str(tmp),
                 '--output-format', 'srt', '--word-timestamps', 'True',
                 '--condition-on-previous-text', 'False', '--hallucination-silence-threshold', '2',
                 '--verbose', 'False'])
        ok = (tmp / 'a.srt').exists()
        if ok:
            shutil.move(str(tmp / 'a.srt'), str(dest))
        else:
            print('   whisper failed:', r.stderr[-300:].strip())
    shutil.rmtree(tmp, ignore_errors=True)
    return ok


def read_srt(p):
    segs = []
    txt = Path(p).read_text(encoding='utf-8', errors='replace')
    for block in re.split(r'\n\s*\n', txt.strip()):
        lines = block.strip().split('\n')
        m = next((re.match(r'(\d+):(\d+):(\d+)[,.](\d+) --> (\d+):(\d+):(\d+)[,.](\d+)', l) for l in lines
                  if '-->' in l), None)
        if not m:
            continue
        g = [int(x) for x in m.groups()]
        a = g[0] * 3600 + g[1] * 60 + g[2] + g[3] / 1000
        b = g[4] * 3600 + g[5] * 60 + g[6] + g[7] / 1000
        text = ' '.join(l for l in lines if '-->' not in l and not l.strip().isdigit()).strip()
        if text:
            segs.append((a, b, text))
    return segs


STOCK = re.compile(r"^(thank you|thanks( for watching)?|you|bye|okay|oh|yeah|so|the|\.+|♪.*|\[.*\]|\(.*\))[.! ]*$", re.I)


def guess_speech(segs, seconds):
    """A first guess from the shape of the transcript. Returns (verdict, why)."""
    words = re.findall(r"[A-Za-z']+", ' '.join(t for _, _, t in segs).lower())
    if not words:
        return False, 'the model heard nothing'
    stock = sum(1 for _, _, t in segs if STOCK.match(t.strip()))
    uniq_segs = len({re.sub(r'\W+', ' ', t.lower()).strip() for _, _, t in segs})
    diversity = len(set(words)) / len(words)
    talk_time = sum(b - a for a, b, _ in segs)
    if len(words) < 8 or stock >= 0.7 * len(segs):
        return False, f'{len(words)} word(s), mostly stock phrases or music marks'
    if len(segs) >= 4 and uniq_segs <= 0.6 * len(segs):
        return False, 'the same lines repeat'
    if len(words) >= 25 and diversity > 0.45 and talk_time >= 0.15 * seconds:
        return True, f'{len(words)} words, varied, over {talk_time / max(seconds, 1) * 100:.0f}% of the length'
    return 'uncertain', f'{len(words)} words, diversity {diversity:.2f}, {len(segs)} lines; needs a human read'


def paragraphs(segs):
    out, cur, start, last_end = [], [], None, None
    for a, b, t in segs:
        if cur and (a - last_end > 2.5 or len(' '.join(cur).split()) > 70):
            out.append((start, ' '.join(cur)))
            cur, start = [], None
        if start is None:
            start = a
        cur.append(t)
        last_end = b
    if cur:
        out.append((start, ' '.join(cur)))
    return out


# ---------- the deck ----------
def load_deck():
    try:
        deck = json.loads(DECK.read_text())
    except Exception:
        return {}, {}
    cues = deck.get('cues', [])
    on_order = [c for c in cues if c.get('on')]
    short = set(deck.get('sets', {}).get('short', []))
    by_file = {}
    for c in cues:
        key = c.get('file') or (c.get('preview') and ('prefix:' + c['preview']))
        if not key:
            continue
        n = (on_order.index(c) + 1) if c.get('on') else None
        by_file[key] = {'cue': n, 'total': len(on_order), 'label': c['label'].replace(' \u2014 ', ' - ').replace('\u2014', '-'), 'on': bool(c.get('on')), 'short': c['id'] in short}
    return by_file


def in_talk(fname, deck):
    c = deck.get(fname) or deck.get('prefix:' + fname[:3])
    if not c:
        return None, 'not in the current deck'
    if c['cue'] is None:
        return None, f"not in the current deck (kept switched off in documents/talk-deck.json as \"{c['label']}\")"
    return c, f"cue {c['cue']} of {c['total']}, \"{c['label']}\"" + \
        ('; also in the short talk' if c['short'] else '; not in the short talk')


# ---------- text files ----------
def title_of(name):
    t = re.sub(r'^\d+_', '', name)
    t = re.sub(r'\.(jpe?g|png)$', '', t, flags=re.I)
    return t.replace('_', ' ').strip()


def link(p):
    return urllib.parse.quote(p)


def write_md(name, facts, deck, card_names, audio_name, srt_name):
    info = facts
    secs = info['seconds']
    c, where = in_talk(name + '.mp4', deck)
    if info['audio']:
        if info.get('audio_silent'):
            sound = f"a silent track ({info['channels']} ch, {info['sample_rate']} Hz)"
        else:
            sound = f"{info['channels']} channels, {info['sample_rate']} Hz; integrated {info['lufs']} LUFS, true peak {info['true_peak_db']} dBTP"
    else:
        sound = 'none'
    length = f"{info['minutes']:.1f} minutes ({secs:.1f} s)" if secs >= 6 else f"{info['minutes']:.1f} minutes ({secs:.2f} s, a still image)"
    L = [f'# {title_of(name)}', '',
         f'**File:** `{name}.mp4`',
         f'**Length:** {length}',
         f"**Picture:** {info['width']}x{info['height']}, {fmt_fps(info['fps'])} fps",
         f'**Sound:** {sound}',
         f'**In the talk:** {where}', '', '## Cards', '']
    for p in card_names:
        L += [f'![{p}]({link(p)})', '']
    if audio_name:
        L += [f'![soundtrack]({link(audio_name)})', '']
    L += ['## What it shows', '', 'TODO: description', '', '## Timeline', '', 'TODO: timeline', '', '## Speech', '']
    sp = facts.get('speech')
    if not info['audio']:
        L += ['No speech.', '']
    elif sp is True or sp == 'uncertain':
        segs = read_srt(srt_path_for(name, facts))
        if sp == 'uncertain':
            L += [f"Uncertain whether this is speech ({facts['speech_why']}). Raw recognised text:", '']
        for st, text in paragraphs(segs):
            L += [f'[{stamp(st, False)}] {text}', '']
        L += [f'Full word-timed transcript: `{srt_name}`', '']
    else:
        L += ['No speech.', '']
    (CARDS / f'{name}.md').write_text('\n'.join(L), encoding='utf-8')


def srt_path_for(name, facts=None):
    a = CARDS / f'{name}.srt'
    b = CARDS / f'{name}.nospeech.srt'
    return a if a.exists() else b


def write_index(names, deck):
    L = ['# Talk videos', '',
         'One row per video in `slides/`. Open a video\'s `.md` for its cards, soundtrack picture, description and speech.', '',
         '| Video | Minutes | Speech | In the talk | Description |', '|---|---|---|---|---|']
    for n in names:
        f = json.loads((CARDS / f'{n}.facts.json').read_text())
        c, _ = in_talk(n + '.mp4', deck)
        cue = f"{c['cue']}. {c['label']}" if c else 'not in the deck'
        sp = 'yes' if f.get('speech') is True else ('maybe' if f.get('speech') == 'uncertain' else 'no')
        mins = f"{f['minutes']:.1f}" + (' (still)' if f['seconds'] < 2 else '')
        L.append(f'| [{n}]({link(n + ".md")}) | {mins} | {sp} | {cue} | TODO |')
    (CARDS / 'INDEX.md').write_text('\n'.join(L) + '\n', encoding='utf-8')


# ---------- main ----------
def main():
    global TMP
    args = sys.argv[1:]
    force = '--force' in args
    no_speech = '--no-speech' in args
    only = args[args.index('--only') + 1] if '--only' in args else None
    CARDS.mkdir(parents=True, exist_ok=True)
    TMP = Path(tempfile.mkdtemp(prefix='video-cards-'))
    try:
        decisions = {}
        dp = CARDS / 'speech-decisions.json'
        if dp.exists():
            decisions = json.loads(dp.read_text())
        deck = load_deck()
        files = sorted(p for p in SLIDES.glob('*.mp4'))
        names = []
        for path in files:
            name = path.stem
            if only and only not in path.name:
                continue
            names.append(name)
            fpath = CARDS / f'{name}.facts.json'
            facts = json.loads(fpath.read_text()) if (fpath.exists() and not force) else {}
            print(f'== {path.name}', flush=True)
            if not facts.get('seconds'):
                facts = probe(path)
                if facts['audio']:
                    facts['lufs'], facts['true_peak_db'] = loudness(path)
                    facts['audio_silent'] = facts['lufs'] is None or facts['lufs'] < -60
            # cards
            card1 = CARDS / f'{name}.card.png'
            if force or not card1.exists() or 'cards' not in facts:
                for old in CARDS.glob(f'{name}.card*.png'):
                    old.unlink()
                disp_w = facts['width'] * facts['sar']
                tile_h = int(round(TILE_W * facts['height'] / disp_w))
                frames, n_shots = choose_frames(path, facts, tile_h)
                paths = draw_cards(name, facts, frames, tile_h, CARDS)
                facts['shots_detected'] = n_shots
                facts['cards'] = split_record(frames, paths)
                print(f'   {len(frames)} frames, {len(paths)} card(s), {n_shots} shots')
            # audio picture
            apic = CARDS / f'{name}.audio.png'
            if facts['audio'] and (force or not apic.exists()):
                audio_picture(path, facts, apic)
            # speech
            srt, nos = CARDS / f'{name}.srt', CARDS / f'{name}.nospeech.srt'
            if facts['audio'] and not no_speech and not (srt.exists() or nos.exists()):
                print('   transcribing ...', flush=True)
                transcribe(path, srt)
            if facts['audio'] and (srt.exists() or nos.exists()):
                segs = read_srt(srt_path_for(name))
                guess, why = guess_speech(segs, facts['seconds'])
                d = decisions.get(name)
                facts['speech'], facts['speech_why'] = (d['speech'], d['why']) if d else (guess, why + ' (automatic guess)')
                facts['speech_source'] = 'decision' if d else 'guess'
                facts['transcript_words'] = len(re.findall(r"[A-Za-z']+", ' '.join(t for _, _, t in segs)))
                if facts['speech'] is False and srt.exists():
                    srt.rename(nos)
                elif facts['speech'] is not False and nos.exists():
                    nos.rename(srt)
            elif not facts['audio']:
                facts['speech'], facts['speech_why'], facts['speech_source'] = False, 'no audio track', 'none'
            fpath.write_text(json.dumps(facts, indent=1, ensure_ascii=False), encoding='utf-8')
            cards = [c['file'] for c in facts['cards']]
            srt_name = f'{name}.srt'
            write_md(name, facts, deck, cards, apic.name if apic.exists() else None, srt_name)
        if not only:
            write_index(names, deck)
    finally:
        shutil.rmtree(TMP, ignore_errors=True)


def split_record(frames, paths):
    """Frame times per card, using the same split draw_cards used."""
    n = len(frames)
    ncards = -(-n // PER_CARD)
    per = -(-n // ncards)
    per = -(-per // COLS) * COLS if ncards > 1 else per
    per = min(per, PER_CARD)
    out = []
    for i, p in enumerate(paths):
        out.append({'file': p.name, 'frame_times_s': [round(fr['t'], 2) for fr in frames[i * per:(i + 1) * per]]})
    return out


if __name__ == '__main__':
    main()
