import sys, asyncio
from playwright.async_api import async_playwright
async def main():
    url, out = sys.argv[1], sys.argv[2]
    w, h = (int(x) for x in (sys.argv[3] if len(sys.argv) > 3 else '1280x720').split('x'))
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
        pg = await b.new_page(viewport={'width': w, 'height': h})
        logs = []; errs = []
        pg.on('console', lambda m: logs.append(m.type + ': ' + m.text))
        pg.on('pageerror', lambda e: (pg.evaluate('window.ERR=1'), logs.append('PAGEERROR: ' + str(e)), errs.append(1)))
        await pg.goto(url)
        try: await pg.wait_for_function('window.DONE === true || window.ERR', timeout=180000)
        except Exception as e: logs.append('TIMEOUT ' + str(e)[:100])
        await pg.screenshot(path=out)
        print('\n'.join(l[:300] for l in logs[:30]))
        await b.close()
asyncio.run(main())
