import sys, asyncio
from playwright.async_api import async_playwright
SHOTS = sys.argv[1:]  # list of "name:js-to-run-before:wait_frames"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--autoplay-policy=no-user-gesture-required'])
        w,h = 1280,720
        pg = await b.new_page(viewport={'width': w, 'height': h})
        logs=[]
        pg.on('console', lambda m: logs.append(m.type+': '+m.text) if m.type in ('error','warning') and 'GL Driver' not in m.text else None)
        pg.on('pageerror', lambda e: logs.append('PAGEERROR: '+str(e)))
        await pg.goto('http://localhost:8123/index.html')
        await pg.wait_for_function('!document.getElementById("loading")', timeout=120000)
        for spec in SHOTS:
            name, js, wait = spec.split('|')
            if js: await pg.evaluate(js)
            await pg.wait_for_timeout(int(wait))
            await pg.screenshot(path=f'/home/claude/shots/{name}.png')
            print('shot', name)
        print('\n'.join(l[:300] for l in logs[:20]))
        await b.close()
asyncio.run(main())
