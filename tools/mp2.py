import asyncio
from playwright.async_api import async_playwright
BASE='http://localhost:8124/index.html?'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'])
        logs=[]
        async def page(q, who):
            ctx = await b.new_context(viewport={'width':420,'height':640}); await ctx.add_init_script("localStorage.setItem('skx-settings', JSON.stringify({quality:'low'}))"); pg = await ctx.new_page(); pg.set_default_timeout(90000)
            pg.on('pageerror', lambda e: logs.append(who+' PAGEERROR '+str(e)))
            await pg.goto(BASE+q, timeout=120000); await pg.wait_for_function('!document.getElementById("loading")', timeout=120000)
            return pg
        # host reaches both relays; guest A different "network" + only relay 2; guest B same network as host
        host = await page('broker=ws://localhost:8888,ws://localhost:8889&netid=home', 'host')
        ga = await page('broker=ws://localhost:8889&netid=elsewhere', 'guestA')
        gb = await page('broker=ws://localhost:8888,ws://localhost:8889&netid=home', 'guestB')
        for pg,n in ((host,'Ian'),(ga,'Amy'),(gb,'Ben')): await pg.fill('#name', n)
        for pg in (host,ga,gb):                      # everyone plays a solo race first (this used to break multiplayer)
            await pg.click('#btn-solo'); await pg.wait_for_timeout(1500)
            await pg.click('#btn-pause'); await pg.click('#btn-leave-yes'); await pg.wait_for_timeout(500)
        print('ids:', [await pg.evaluate('__skx.netId') for pg in (host,ga,gb)])
        for pg in (host,ga,gb): await pg.click('#btn-mp')
        await host.wait_for_function('!document.getElementById("btn-host").disabled', timeout=20000)
        print('host status:', await host.inner_text('#lobby-status'))
        await host.click('#btn-host')
        code = (await host.inner_text('#host-code-n')).strip()
        print('code:', code)
        await gb.wait_for_selector('.room button', timeout=15000)
        print('guestB sees list:', (await gb.inner_text('#room-list')).replace('\n',' | '))
        await gb.click('.room button')
        await ga.wait_for_function('!document.getElementById("btn-host").disabled', timeout=20000)
        print('guestA list:', (await ga.inner_text('#room-list')).replace('\n',' | '))
        await ga.fill('#code', code.lower()); await ga.click('#btn-code')
        await host.wait_for_timeout(3000)
        await host.screenshot(path='/home/claude/shots/lobby_host.png')
        await ga.screenshot(path='/home/claude/shots/lobby_guest.png')
        print('host players:', (await host.inner_text('#lobby-players')).replace('\n',' | '))
        print('guestA sees:', await ga.inner_text('#lobby-title'), '|', (await ga.inner_text('#lobby-players')).replace('\n',' | '))
        # bad code
        gc = await page('broker=ws://localhost:8888&netid=x', 'guestC'); await gc.click('#btn-mp')
        await gc.wait_for_function('!document.getElementById("btn-host").disabled', timeout=20000)
        await gc.fill('#code','ZZZZ'); await gc.click('#btn-code'); await gc.wait_for_timeout(11500)
        print('bad code toast:', await gc.inner_text('#toast'))
        await host.click('#btn-start')
        await ga.wait_for_function('window.__skx.race', timeout=10000); await gb.wait_for_function('window.__skx.race', timeout=10000)
        await host.wait_for_timeout(7000)
        for n,pg in (('host',host),('guestA',ga),('guestB',gb)):
            print(n, await pg.evaluate("JSON.stringify(__skx.race.racers.map(r=>[r.name, r.local?'me':(r.remote?'remote':'sim'), +r.s.toFixed(1)]))"))
        print('\n'.join(logs))
        await b.close()
asyncio.run(main())
