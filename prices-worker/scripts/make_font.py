#!/usr/bin/env python3
"""Генерирует растровый шрифт (глифы) для отрисовки PNG в Cloudflare Worker
(в Workers нет Canvas API, поэтому текст рисуется вручную по битовым глифам).

Результат: src/fontdata.js — base64-атлас regular/bold + набор символов.
"""
import base64, json, os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), "src", "fontdata.js")
REG = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"

CHARS = (
    "0123456789"
    "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ"
    "абвгдеёжзийклмнопрстуфхцчшщъыьэюя"
    " .,:-–—()%/₽▲▼№+·«»★✓"
)

def atlas(font_path, size):
    font = ImageFont.truetype(font_path, size)
    buf = bytearray()
    for ch in CHARS:
        adv = int(round(font.getlength(ch)))
        img = Image.new("L", (size * 3, size * 3), 0)
        d = ImageDraw.Draw(img)
        base = size  # базовая линия внутри полотна
        d.text((size, base), ch, font=font, fill=255, anchor="ls")
        bbox = img.getbbox()
        if bbox is None:
            buf += bytes([min(255, adv), 0, 0, 0])
            continue
        crop = img.crop(bbox)
        w, h = crop.size
        top = bbox[1] - base  # смещение верха глифа относительно базовой линии
        buf += bytes([min(255, adv), top + 128, w, h])
        buf += crop.tobytes()
    return base64.b64encode(bytes(buf)).decode(), adv

def main():
    reg, _ = atlas(REG, 15)
    bold, _ = atlas(BOLD, 19)
    data = {"chars": CHARS, "regular": reg, "bold": bold}
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("/** Растровый шрифт для PNG-рендера в Worker. Сгенерировано scripts/make_font.py. */\n")
        f.write("export const FONT = ")
        f.write(json.dumps(data, ensure_ascii=False))
        f.write(";\n")
    print("written", OUT, os.path.getsize(OUT), "bytes")

if __name__ == "__main__":
    main()
