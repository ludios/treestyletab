#!/usr/bin/env python3
"""Top cumulative frames for busy samples in windows, EXCLUDING stacks that
match an exclusion regex. Shows what's left after known-hot paths.

Usage: residual.py profile.json <group> <exclude-regex>
"""
import json, sys, re, collections, os

path, group_filter, excl = sys.argv[1], sys.argv[2], re.compile(sys.argv[3])
CACHE = os.path.join(os.path.dirname(path), 'symcache.json')
symcache = json.load(open(CACHE))

root = json.load(open(path))
def walk(n, out):
    out.append(n)
    for p in n.get('processes', []): walk(p, out)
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
n = len(spans)

strings = th['stringTable']
fsch = th['frameTable']['schema']
ssch = th['stackTable']['schema']
frames = th['frameTable']['data']
stacks = th['stackTable']['data']
libs = proc.get('libs', [])
IDLE = re.compile(r'PollWrapper|epoll_wait|ppoll')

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

cache = {}
def nm(fi):
    if fi not in cache: cache[fi] = name_of(fi)
    return cache[fi]

cum = collections.Counter()
leaf = collections.Counter()
kept = 0
ssch_s = th['samples']['schema']
for row in th['samples']['data']:
    si = row[ssch_s['stack']]
    if si is None: continue
    t = row[ssch_s['time']] + delta
    if not any(t0 <= t <= t1 for t0, t1 in spans): continue
    chain = []
    cur = si
    while cur is not None:
        chain.append(stacks[cur][ssch['frame']])
        cur = stacks[cur][ssch['prefix']]
    names = [nm(fi) for fi in chain]
    if any(IDLE.search(x) for x in names[:6]): continue
    if any(excl.search(x) for x in names): continue
    kept += 1
    leaf[names[0]] += 1
    for x in set(names): cum[x] += 1

print(f'{n} windows [{group_filter}]; residual busy: {kept/n:.1f} ms/op after excluding /{excl.pattern}/')
print('\ncumulative:')
shown = 0
for x, c in cum.most_common(80):
    if re.search(r'\(root\)|XRE_Init|_start|^main |main \[|MessageLoop|MessagePump|nsAppShell|nsBaseAppShell|NS_ProcessNextEvent|TaskController|RunHandler|jit:0x7ffd|^\? \[libc', x):
        continue
    print(f'  {c/n:8.1f} ms/op  {x[:145]}')
    shown += 1
    if shown >= 35: break
print('\nleaf:')
for x, c in leaf.most_common(20):
    print(f'  {c/n:8.1f} ms/op  {x[:145]}')
