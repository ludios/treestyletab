#!/usr/bin/env python3
"""Print the most common full stacks (by sample count) within op windows,
symbolicating native frames via symbolication.services.mozilla.com."""
import json, sys, re, collections, urllib.request

path = sys.argv[1]
group_filter = sys.argv[2] if len(sys.argv) > 2 else 'create'
top_stacks = int(sys.argv[3]) if len(sys.argv) > 3 else 12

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
strings = th['stringTable']

msch = th['markers']['schema']
marks = []
for row in th['markers']['data']:
    data = row[msch['data']] if len(row) > msch['data'] else None
    if isinstance(data, dict) and data.get('type') == 'UserTiming':
        marks.append((data.get('name', ''), row[msch['startTime']] + delta))
starts = {n[:-6]: t for n, t in marks if n.endswith('-start')}
ends = {n[:-4]: t for n, t in marks if n.endswith('-end')}
spans = []
for op, t0 in starts.items():
    if op in ends and group_filter in op:
        spans.append((t0, ends[op]))
print(f'{len(spans)} windows matching "{group_filter}"', file=sys.stderr)

fsch = th['frameTable']['schema']
ssch = th['stackTable']['schema']
frames = th['frameTable']['data']
stacks = th['stackTable']['data']
loc_of_frame = [strings[f[fsch['location']]] for f in frames]

ssch_s = th['samples']['schema']
counter = collections.Counter()
for row in th['samples']['data']:
    si, t = row[ssch_s['stack']], row[ssch_s['time']] + delta
    if si is None:
        continue
    if any(t0 <= t <= t1 for t0, t1 in spans):
        counter[si] += 1

# resolve libs for hex frames
libs = proc.get('libs', [])
def lib_of(addr):
    for lib in libs:
        if lib['start'] <= addr < lib['end']:
            return lib, addr - lib['start'] + lib.get('offset', 0)
    return None, None

hexre = re.compile(r'^0x[0-9a-f]+$')
need = {}  # (debugName, breakpadId) -> set of offsets
frame_addr = {}
for si, _ in counter.most_common(top_stacks):
    cur = si
    while cur is not None:
        fi = stacks[cur][ssch['frame']]
        loc = loc_of_frame[fi]
        if hexre.match(loc):
            lib, off = lib_of(int(loc, 16))
            if lib:
                key = (lib['debugName'], lib['breakpadId'])
                need.setdefault(key, set()).add(off)
                frame_addr[fi] = (key, off)
        cur = stacks[cur][ssch['prefix']]

memory_map = list(need.keys())
mm_index = {k: i for i, k in enumerate(memory_map)}
all_pairs = [(mm_index[k], off) for k, offs in need.items() for off in offs]
symtab = {}
if all_pairs:
    req = {
        'jobs': [{
            'memoryMap': [[dn, bid] for dn, bid in memory_map],
            'stacks': [all_pairs],
        }]
    }
    r = urllib.request.Request('https://symbolication.services.mozilla.com/symbolicate/v5',
                               data=json.dumps(req).encode(),
                               headers={'Content-Type': 'application/json'})
    resp = json.load(urllib.request.urlopen(r, timeout=60))
    for pair, frameinfo in zip(all_pairs, resp['results'][0]['stacks'][0]):
        symtab[(memory_map[pair[0]], pair[1])] = frameinfo.get('function', '?')

def frame_name(fi):
    loc = loc_of_frame[fi]
    if fi in frame_addr:
        key, off = frame_addr[fi]
        sym = symtab.get((key, off))
        if sym:
            return f'{sym} [{key[0]}]'
    return loc

total = sum(counter.values())
shown = 0
for si, c in counter.most_common(top_stacks):
    shown += c
    print(f'\n--- stack: {c} samples ({100*c/total:.1f}% of {total}) ---')
    chain = []
    cur = si
    while cur is not None:
        chain.append(stacks[cur][ssch['frame']])
        cur = stacks[cur][ssch['prefix']]
    # print root->leaf
    names = [frame_name(fi) for fi in reversed(chain)]
    # collapse consecutive dupes
    out = []
    for n in names:
        if not out or out[-1] != n:
            out.append(n)
    for n in out[-40:]:
        print('   ', n[:160])
print(f'\n[covered {100*shown/total:.1f}% of window samples]', file=sys.stderr)
