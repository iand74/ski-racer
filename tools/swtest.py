import asyncio, json
from playwright.async_api import async_playwright
U='http://localhost:8124/index.html'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'])
        ctx = await b.new_context(viewport={'width':800,'height':500}); pg = await ctx.new_page()
        ready = '!document.getElementById("loading")'
        await pg.goto(U); await pg.wait_for_function(ready, timeout=120000)
        await pg.wait_for_function('navigator.serviceWorker.controller', timeout=20000)
        print('1st load  :', await pg.inner_text('#version'), '| SW controlling:', await pg.evaluate('!!navigator.serviceWorker.controller'))
        # "deploy" a new version
        open('../version.json','w').write('{ "version": "9.9.9-test", "date": "x" }')
        await pg.reload(); await pg.wait_for_function(ready, timeout=120000); await pg.wait_for_timeout(800)
        print('after deploy:', await pg.inner_text('#version'), '| toast:', await pg.inner_text('#toast'))
        await ctx.set_offline(True)
        await pg.reload(); await pg.wait_for_function(ready, timeout=120000); await pg.wait_for_timeout(500)
        print('offline   : loaded OK, menu visible:', await pg.is_visible('#btn-solo'))
        await b.close()
asyncio.run(main())
