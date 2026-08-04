#!/usr/bin/env python3
"""For frames matching a regex, show immediate callers and the self-time
breakdown of the subtree beneath them, within op windows.

Usage: callers.py profile.json <window-group-substr> <frame-regex>
"""
import json, sys, re, collections, os

path, group_filter, frame_re = sys.argv[1], sys.argv[2], re.compile(sys.argv[3])
CACHE = os.path.join(os.path.dirname(path), 'symcache.json')
try:
    symcache = json.load(open(CACHE))
except Exception:
    symcache = {}

root = json.load(open(path))

def walk(n, out):
    out.append(n)
    for p in n.get('processes', []):
        walk(p, out)
    return out

procs = walk(root, [])
ext = None
for proc in procs:
    for th in proc.get('threads', []):
        if th.get('name') == 'GeckoMain':
            hits = sum(1 for s in th['stringTable'] if 'moz-extension://' in s)
            if hits > 50 and (ext is None or hits > ext[2]):
                ext = (proc, th, hits)
proc, th, _ = ext
delta = proc['meta']['startTime'] - root['meta']['startTime']

msch = th['markers']['schema']
marks = []
for row in th['markers']['data']:
    data = row[msch['data']] if len(row) > msch['data'] else None
    if isinstance(data, dict) and data.get('type') == 'UserTiming':
        marks.append((data.get('name', ''), row[msch['startTime']] + delta))
starts = {n[:-6]: t for n, t in marks if n.endswith('-start')}
ends = {n[:-4]: t for n, t in marks if n.endswith('-end')}
spans = [(t0, ends[op]) for op, t0 in starts.items() if op in ends and group_filter in op]
n_reps = len(spans)

strings = th['stringTable']
fsch = th['frameTable']['schema']
ssch = th['stackTable']['schema']
frames = th['frameTable']['data']
stacks = th['stackTable']['data']
libs = proc.get('libs', [])

def name_of(fi):
    loc = strings[frames[fi][fsch['location']]]
    if re.match(r'^0x[0-9a-f]+$', loc):
        addr = int(loc, 16)
        for lib in libs:
            if lib['start'] <= addr < lib['end']:
                off = addr - lib['start'] + lib.get('offset', 0)
                return symcache.get(f"{lib['debugName']}|{lib['breakpadId']}|{off}", loc)
        return 'jit:' + loc
    return loc

name_cache = {}
def nm(fi):
    if fi not in name_cache:
        name_cache[fi] = name_of(fi)
    return name_cache[fi]

callers = collections.Counter()   # immediate caller of first matching frame
subtree_self = collections.Counter()  # leaf attribution below matching frame
total = 0
match_samples = 0

ssch_s = th['samples']['schema']
for row in th['samples']['data']:
    si = row[ssch_s['stack']]
    if si is None:
        continue
    t = row[ssch_s['time']] + delta
    if not any(t0 <= t <= t1 for t0, t1 in spans):
        continue
    total += 1
    chain = []  # leaf -> root
    cur = si
    while cur is not None:
        chain.append(stacks[cur][ssch['frame']])
        cur = stacks[cur][ssch['prefix']]
    # find deepest-to-shallowest; use the SHALLOWEST matching frame (closest to root)
    match_idx = None
    for idx in range(len(chain) - 1, -1, -1):
        if frame_re.search(nm(chain[idx])):
            match_idx = idx
            break
    if match_idx is None:
        continue
    match_samples += 1
    caller = nm(chain[match_idx + 1]) if match_idx + 1 < len(chain) else '(root)'
    callers[caller] += 1
    subtree_self[nm(chain[0])] += 1

print(f'{n_reps} windows [{group_filter}], {total} samples total; '
      f'{match_samples} samples ({match_samples/n_reps:.1f} ms/op) under /{frame_re.pattern}/')
print('\nimmediate callers:')
for nme, c in callers.most_common(15):
    print(f'  {c/n_reps:8.1f} ms/op  {nme[:140]}')
print('\nself time within subtree:')
for nme, c in subtree_self.most_common(25):
    print(f'  {c/n_reps:8.1f} ms/op  {nme[:140]}')
