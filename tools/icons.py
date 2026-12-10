import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome')
        for size, name, mask in [(512,'icon-512',0),(192,'icon-192',0),(180,'icon-180',1),(32,'icon-32',0),(512,'icon-maskable-512',1)]:
            pg = await b.new_page(viewport={'width': size, 'height': size})
            svg = open('/home/claude/skicross/icons/icon.svg').read()
            if mask: svg = svg.replace('rx="112"','rx="0"')
            await pg.set_content(f'<html><body style="margin:0;background:transparent">{svg.replace("<svg ", f"<svg width={size} height={size} ")}</body></html>')
            await pg.screenshot(path=f'/home/claude/skicross/icons/{name}.png', omit_background=True)
        await b.close()
asyncio.run(main())
