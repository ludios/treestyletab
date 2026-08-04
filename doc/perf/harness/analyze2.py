#!/usr/bin/env python3
"""Fully-symbolicated attribution of op windows in a raw Gecko profile.

Usage: analyze2.py profile.json [top_n]
Splits create windows into sync (first 160ms) and async (rest) phases.
Caches symbolication results in runs/symcache.json.
"""
import json, sys, re, collections, os, urllib.request

path = sys.argv[1]
top_n = int(sys.argv[2]) if len(sys.argv) > 2 else 25
SYNC_MS = 160
CACHE = os.path.join(os.path.dirname(path), 'symcache.json')

root = json.load(open(path))

def walk(n, out):
    out.append(n)
    for p in n.get('processes', []):
        walk(p, out)
    return out

procs = walk(root, [])

def threads():
    for proc in procs:
        delta = proc['meta']['startTime'] - root['meta']['startTime']
        for th in proc.get('threads', []):
            yield proc, delta, th

ext = None
for proc, delta, th in threads():
    if th.get('name') == 'GeckoMain':
        hits = sum(1 for s in th['stringTable'] if 'moz-extension://' in s)
        if hits > 50 and (ext is None or hits > ext[3]):
            ext = (proc, delta, th, hits)
ext_proc, ext_delta, ext_th, _ = ext
parent = next((proc, delta, th) for proc, delta, th in threads()
              if proc is root and th.get('name') == 'GeckoMain')

# ---- windows ----
msch = ext_th['markers']['schema']
estr = ext_th['stringTable']
marks = []
for row in ext_th['markers']['data']:
    data = row[msch['data']] if len(row) > msch['data'] else None
    if isinstance(data, dict) and data.get('type') == 'UserTiming':
        marks.append((data.get('name', ''), row[msch['startTime']] + ext_delta))
starts = {n[:-6]: t for n, t in marks if n.endswith('-start')}
ends = {n[:-4]: t for n, t in marks if n.endswith('-end')}
windows = []  # (phase, t0, t1)
for op, t0 in starts.items():
    if op not in ends:
        continue
    group = re.sub(r'-\d+$', '', op)
    if group.startswith('create'):
        windows.append((group + ':sync', t0, min(t0 + SYNC_MS, ends[op])))
        windows.append((group + ':async', min(t0 + SYNC_MS, ends[op]), ends[op]))
    else:
        windows.append((group, t0, ends[op]))
reps = collections.Counter(re.sub(r'-\d+$', '', op) for op in starts if op in ends)

# ---- symbolication with cache ----
try:
    symcache = json.load(open(CACHE))
except Exception:
    symcache = {}

hexre = re.compile(r'^0x[0-9a-f]+$')

def collect_requests(proc, th, sample_stacks):
    libs = proc.get('libs', [])
    fsch = th['frameTable']['schema']
    ssch = th['stackTable']['schema']
    frames = th['frameTable']['data']
    stacks = th['stackTable']['data']
    strings = th['stringTable']
    frame_syms = {}
    need = collections.defaultdict(set)
    def lib_of(addr):
        for lib in libs:
            if lib['start'] <= addr < lib['end']:
                return lib
        return None
    for si in sample_stacks:
        cur = si
        while cur is not None:
            fi = stacks[cur][ssch['frame']]
            if fi not in frame_syms:
                loc = strings[frames[fi][fsch['location']]]
                if hexre.match(loc):
                    addr = int(loc, 16)
                    lib = lib_of(addr)
                    if lib:
                        off = addr - lib['start'] + lib.get('offset', 0)
                        key = f"{lib['debugName']}|{lib['breakpadId']}"
                        ck = f'{key}|{off}'
                        if ck in symcache:
                            frame_syms[fi] = symcache[ck]
                        else:
                            need[key].add(off)
                            frame_syms[fi] = ('PENDING', key, off)
                    else:
                        frame_syms[fi] = f'jit:{loc}'
                else:
                    frame_syms[fi] = loc
            cur = stacks[cur][ssch['prefix']]
    return frame_syms, need

def symbolicate(need):
    keys = list(need.keys())
    if not keys:
        return
    mm = [k.split('|') for k in keys]
    pairs = [(i, off) for i, k in enumerate(keys) for off in sorted(need[k])]
    CHUNK = 8000
    for c in range(0, len(pairs), CHUNK):
        chunk = pairs[c:c + CHUNK]
        req = {'jobs': [{'memoryMap': mm, 'stacks': [chunk]}]}
        r = urllib.request.Request('https://symbolication.services.mozilla.com/symbolicate/v5',
                                   data=json.dumps(req).encode(),
                                   headers={'Content-Type': 'application/json'})
        resp = json.load(urllib.request.urlopen(r, timeout=120))
        for (mi, off), fr in zip(chunk, resp['results'][0]['stacks'][0]):
            fn = fr.get('function') or '?'
            symcache[f'{keys[mi]}|{off}'] = f"{fn} [{mm[mi][0]}]"
        print(f'  symbolicated {min(c+CHUNK, len(pairs))}/{len(pairs)}', file=sys.stderr)

def analyze(proc, delta, th, label):
    ssch_s = th['samples']['schema']
    ssch = th['stackTable']['schema']
    stacks = th['stackTable']['data']
    win_samples = collections.defaultdict(list)
    for row in th['samples']['data']:
        si = row[ssch_s['stack']]
        if si is None:
            continue
        t = row[ssch_s['time']] + delta
        for g, t0, t1 in windows:
            if t0 <= t <= t1:
                win_samples[g].append(si)
                break
    frame_syms, need = collect_requests(proc, th, set(s for v in win_samples.values() for s in v))
    symbolicate(need)
    for fi, v in list(frame_syms.items()):
        if isinstance(v, tuple):
            frame_syms[fi] = symcache.get(f'{v[1]}|{v[2]}', '?unresolved')

    IDLE_PAT = re.compile(r'PollWrapper|epoll_wait|ppoll|__poll|WaitMessage|pthread_cond_|NtWaitFor')
    for g in sorted(win_samples):
        sams = win_samples[g]
        n = reps[g.split(':')[0]] or 1
        leaf = collections.Counter()
        cum = collections.Counter()
        idle = 0
        for si in sams:
            chain = []
            cur = si
            while cur is not None:
                chain.append(stacks[cur][ssch['frame']])
                cur = stacks[cur][ssch['prefix']]
            names = [frame_syms[fi] for fi in chain]
            if any(IDLE_PAT.search(nm) for nm in names[:6]):
                idle += 1
                continue
            leaf[names[0]] += 1
            for nm in set(names):
                cum[nm] += 1
        busy = len(sams) - idle
        print(f'\n=== {label} :: {g} — {len(sams)/n:.0f} ms/op window, {busy/n:.0f} ms/op busy, {idle/n:.0f} idle ===')
        print('  self time:')
        for nm, c in leaf.most_common(top_n):
            print(f'    {c/n:8.1f} ms/op  {nm[:150]}')
        print('  cumulative:')
        shown = 0
        for nm, c in cum.most_common(60):
            if re.search(r'\(root\)|XRE_Init|XREMain|MessageLoop::Run|MessagePump|nsAppShell|nsBaseAppShell|NS_ProcessNextEvent|TaskController|event_loop|RunHandler|::Run\(\)', nm):
                continue
            print(f'    {c/n:8.1f} ms/op  {nm[:150]}')
            shown += 1
            if shown >= top_n:
                break

analyze(ext_proc, ext_delta, ext_th, 'EXT GeckoMain')
analyze(parent[0], parent[1], parent[2], 'PARENT GeckoMain')
json.dump(symcache, open(CACHE, 'w'))
