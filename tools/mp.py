import asyncio
from playwright.async_api import async_playwright
URL='http://localhost:8123/index.html?broker=ws://localhost:8888&netid=home1'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
        logs=[]
        pages=[]
        for who in ('host','guest'):
            ctx = await b.new_context(viewport={'width':900,'height':560})
            pg = await ctx.new_page()
            pg.on('console', lambda m, w=who: logs.append(w+' '+m.type+': '+m.text) if m.type in ('error','warning') and 'GL Driver' not in m.text and 'Clock' not in m.text else None)
            pg.on('pageerror', lambda e, w=who: logs.append(w+' PAGEERROR: '+str(e)))
            await pg.goto(URL); pages.append(pg)
        for pg in pages: await pg.wait_for_function('!document.getElementById("loading")', timeout=120000)
        host, guest = pages
        await host.fill('#name','Ian'); await guest.fill('#name','Sam')
        await guest.click('#swatches .sw:nth-child(2)')
        await host.click('#btn-mp'); await guest.click('#btn-mp')
        await host.wait_for_timeout(1500)
        await host.click('#btn-host')
        await guest.wait_for_selector('.room button', timeout=20000)
        await guest.screenshot(path='/home/claude/shots/mp_list.png')
        await guest.click('.room button')
        await host.wait_for_timeout(2500)
        await host.screenshot(path='/home/claude/shots/mp_hostlobby.png')
        await guest.screenshot(path='/home/claude/shots/mp_guestlobby.png')
        await host.click('#btn-start')
        await guest.wait_for_function('window.__skx.race', timeout=10000)
        await host.wait_for_timeout(9000)
        # both players use autopilot so they move
        for pg in pages: await pg.evaluate("__skx.race.local.cpu=true; __skx.race.local.skill=0.8")
        await host.wait_for_timeout(12000)
        await host.screenshot(path='/home/claude/shots/mp_host_race.png')
        await guest.screenshot(path='/home/claude/shots/mp_guest_race.png')
        for n,pg in (('host',host),('guest',guest)):
            info = await pg.evaluate("JSON.stringify(__skx.race.racers.map(r=>[r.name,r.cpu,r.remote,r.local,+r.s.toFixed(1)]))")
            print(n, info)
        print('\n'.join(l[:250] for l in logs[:25]))
        await b.close()
asyncio.run(main())
