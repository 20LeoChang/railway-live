"""Subset the station board fonts to the characters the boards can show.

Usage: python3 tools/build_pids_font.py
Needs fonttools, brotli and these installed fonts: Noto Sans CJK (Bold, Medium), Roboto
(variable), GNU Unifont. Run again after adding stations or board text.
"""
import json
import pathlib
import subprocess

from fontTools import subset
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTCollection, TTFont
from fontTools.varLib.instancer import instantiateVariableFont

BETA = pathlib.Path(__file__).resolve().parent.parent / 'public' / 'tra-beta'
text = ''.join(s['name'] for s in json.loads((BETA / 'network.json').read_text(encoding='utf-8'))['stations'].values())
text += ''.join((BETA / f).read_text(encoding='utf-8') for f in ('pids.mjs', 'pids-looks.mjs', 'vehicles.mjs', 'ui-beta2.mjs'))
chars = {ord(c) for c in text if ord(c) > 126} | set(range(32, 127)) | {ord('台')}


def installed(name):
    files = subprocess.run(['fc-list', ':', 'file'], capture_output=True, text=True, check=True).stdout
    return next(line.rstrip(': ') for line in files.splitlines() if line.rstrip(': ').endswith('/' + name))


def noto(weight):
    fonts = TTCollection(installed(f'NotoSansCJK-{weight}.ttc')).fonts
    return next(f for f in fonts if f['name'].getDebugName(1).startswith('Noto Sans CJK TC'))


def save(font, name, unicodes):
    options = subset.Options(flavor='woff2', layout_features=['kern', 'tnum'], hinting=False)
    tool = subset.Subsetter(options)
    tool.populate(unicodes=unicodes)
    tool.subset(font)
    out = BETA / 'vendor' / name
    subset.save_font(font, str(out), options)
    print(name, out.stat().st_size, 'bytes', len(font.getBestCmap()), 'characters')


def condense(path, factor, figures):
    """The lettering on the flaps is narrower than any Noto width, and its figures are as tall
    as the characters beside them."""
    font = TTFont(path)
    glyphs, metrics = font.getGlyphSet(), font['hmtx']
    top = font['CFF '].cff.topDictIndex[0]
    drawn = {}
    box = top.CharStrings[font.getBestCmap()[ord('區')]].calcBounds(glyphs)
    sources, scale = figures.getGlyphSet(), (box[3] - box[1]) / figures['OS/2'].sCapHeight
    tall = {font.getBestCmap()[ord(c)]: figures.getBestCmap()[ord(c)] for c in '0123456789'}
    for name in font.getGlyphOrder():
        if name in tall:
            width = round(sources[tall[name]].width * scale * .92)
            pen = T2CharStringPen(width, sources)
            sources[tall[name]].draw(TransformPen(pen, (scale * .92, 0, 0, scale, 0, box[1])))
        else:
            width = round(metrics[name][0] * factor)
            pen = T2CharStringPen(width, glyphs)
            glyphs[name].draw(TransformPen(pen, (factor, 0, 0, 1, 0, 0)))
        private = top.FDArray[top.FDSelect[font.getGlyphID(name)]].Private if hasattr(top, 'FDArray') else top.Private
        drawn[name] = (pen.getCharString(private=private, globalSubrs=top.GlobalSubrs), width)
    for name, (outline, width) in drawn.items():
        # Widths are stored relative to the private dictionary's nominal width.
        outline.private.defaultWidthX = outline.private.nominalWidthX = 0
        top.CharStrings[name] = outline
        metrics[name] = (width, round(metrics[name][1] * factor))
    font.flavor = 'woff2'
    font.save(path)
    print(pathlib.Path(path).name, 'condensed', pathlib.Path(path).stat().st_size, 'bytes')


save(noto('Bold'), 'pids-font.woff2', chars)
save(noto('Medium'), 'pids-flap.woff2', chars)
figures = instantiateVariableFont(TTFont(installed('Roboto[wdth,wght].ttf')), {'wdth': 75, 'wght': 500})
condense(str(BETA / 'vendor' / 'pids-flap.woff2'), .86, figures)
save(figures, 'pids-flap-digits.woff2', set(range(32, 127)))
save(TTFont(installed('unifont.otf')), 'pids-led.woff2', chars)
