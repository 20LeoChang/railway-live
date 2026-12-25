#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
python3 - <<'PY'
import zipfile
from pathlib import Path
for p in Path('data/inputs').glob('*.zip'):
 zipfile.ZipFile(p).extractall(Path('data/unpacked')/p.stem)
PY
python3 tools/build_routes.py data/inputs
/usr/bin/python3 tools/fallback_geometry.py data/inputs
python3 tools/enrich-data.py
python3 tools/build_branches.py data/inputs
python3 - <<'PY'
import json
d=json.load(open('public/tra-beta/network.json'))
json.dump({'stations':{k:1 for k in d['stations']},'edges':[{k:e[k] for k in ['a','b','line','length']} for e in d['edges']]},open('src/tra-topology.json','w'),separators=(',',':'))
PY
