"""Subset Noto Sans TC Bold to the characters the station board can show.

Usage: python3 tools/build_pids_font.py /path/to/NotoSansCJK-Bold.ttc
Needs fonttools and brotli. Run again after adding stations or board text.
"""
import json
import pathlib
import sys

from fontTools import subset
from fontTools.ttLib import TTCollection

BETA = pathlib.Path(__file__).resolve().parent.parent / 'public' / 'tra-beta'
text = ''.join(s['name'] for s in json.loads((BETA / 'network.json').read_text(encoding='utf-8'))['stations'].values())
text += ''.join((BETA / f).read_text(encoding='utf-8') for f in ('pids.mjs', 'pids-looks.mjs', 'vehicles.mjs', 'ui-beta2.mjs'))
chars = {ord(c) for c in text if ord(c) > 126} | set(range(32, 127)) | {ord('台')}

font = next(f for f in TTCollection(sys.argv[1]).fonts if f['name'].getDebugName(1).startswith('Noto Sans CJK TC'))
options = subset.Options(flavor='woff2', layout_features=['kern', 'tnum'], hinting=False)
tool = subset.Subsetter(options)
tool.populate(unicodes=chars)
tool.subset(font)
out = BETA / 'vendor' / 'pids-font.woff2'
subset.save_font(font, str(out), options)
print(out.name, out.stat().st_size, 'bytes', len(chars), 'characters')
