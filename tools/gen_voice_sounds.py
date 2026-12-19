"""
產生 js/core.js 的 VOICE_SOUND_GROUPS（讀音像數字或動作的常用字）。

需要 pypinyin：pip install pypinyin（只有產生表格時需要，網頁執行不需要）。
用法：python tools/gen_voice_sounds.py
"""
import json
import pathlib
import re

from pypinyin import Style, pinyin

CORE = pathlib.Path(__file__).resolve().parent.parent / 'js' / 'core.js'

# 不收錄的字：已在正式詞表或修飾字中
EXCLUDE = set('零〇一壹幺么二兩两貳贰三參参叁四肆五六七八九十拾叉消第層层號号格平台')


def classify(syllable):
    """帶聲調數字的拼音（例如 shi4）→ 數字或動作，不符合回傳 None"""
    m = re.fullmatch(r'([a-z]+)([1-5]?)', syllable)
    if not m:
        return None
    base, tone = m.group(1), m.group(2)
    if base in ('si', 'shi'):  # 台灣口音 s/sh 不分：二聲歸 10（十），其餘歸 4（四）
        return 10 if tone == '2' else 4
    table = {
        'yi': 1, 'er': 2, 'san': 3, 'shan': 3, 'wu': 5, 'liu': 6, 'qi': 7,
        'ba': 8, 'jiu': 9, 'ling': 0, 'cha': 'x', 'xiao': 'clear',
    }
    return table.get(base)


def big5_common_chars():
    """Big5 常用字（A440–C67E）"""
    for lead in range(0xA4, 0xC7):
        for trail in list(range(0x40, 0x7F)) + list(range(0xA1, 0xFF)):
            code = (lead << 8) | trail
            if code < 0xA440 or code > 0xC67E:
                continue
            try:
                yield bytes([lead, trail]).decode('big5')
            except UnicodeDecodeError:
                pass


def main():
    groups = {}
    for ch in big5_common_chars():
        if ch in EXCLUDE:
            continue
        reading = pinyin(ch, style=Style.TONE3, heteronym=False)[0][0]
        value = classify(reading)
        if value is None:
            continue
        groups.setdefault(str(value), []).append(ch)

    order = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'x', 'clear']
    lines = ['    const VOICE_SOUND_GROUPS = {']
    for key in order:
        if key in groups:
            name = key if key.isdigit() else f"'{key}'"
            lines.append(f"        {name}: {json.dumps(''.join(groups[key]), ensure_ascii=False)},")
    lines[-1] = lines[-1].rstrip(',')
    lines.append('    };')

    src = CORE.read_text(encoding='utf-8')
    new_src = re.sub(r'(// <voice-sounds:begin>\n).*?(\n\s*// <voice-sounds:end>)',
                     lambda m: m.group(1) + '\n'.join(lines) + m.group(2), src, flags=re.S)
    CORE.write_text(new_src, encoding='utf-8', newline='')
    total = sum(len(v) for v in groups.values())
    print(f'已寫入 {total} 個字：' + '、'.join(f'{k}={len(groups[k])}' for k in order if k in groups))


if __name__ == '__main__':
    main()
