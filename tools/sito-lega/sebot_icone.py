"""Le icone di Sebot (notifiche e mail) dai due SVG in src/, con il Chromium di Playwright.

    python3 tools/sito-lega/sebot_icone.py   # scrive docs/icons/sebot-192.png e sebot-badge-96.png

sebot.svg è l'icona a colori; sebot-badge.svg la sagoma bianca su trasparente che Android
mostra nella barra delle notifiche."""
import asyncio
from pathlib import Path
from playwright.async_api import async_playwright

QUI = Path(__file__).resolve().parent
OUT = QUI.parent.parent / 'docs' / 'icons'


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for src, out, size in [('sebot.svg', 'sebot-192.png', 192), ('sebot-badge.svg', 'sebot-badge-96.png', 96)]:
            pg = await b.new_page(viewport={'width': size, 'height': size})
            svg = (QUI / 'src' / src).read_text(encoding='utf-8').replace('<svg ', f'<svg width="{size}" height="{size}" ', 1)
            await pg.set_content(f'<html><body style="margin:0;background:transparent">{svg}</body></html>')
            await pg.screenshot(path=str(OUT / out), omit_background=True)
            print(OUT / out)
        await b.close()

asyncio.run(main())
