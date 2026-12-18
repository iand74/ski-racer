import asyncio, base64, os
from playwright.async_api import async_playwright
JS_SETUP = """async () => {
  const S = window.__skx;
  document.getElementById('btn-solo').click(); await new Promise(r => setTimeout(r, 400));
  S.renderer.setAnimationLoop(null);
  const R = S.race, C = S.course; R.startAt = -1e12; R.clock = () => 0;
  R.racers.forEach((r, i) => { r.started = true; r.cpu = true; r.skill = 0.85; r.s = 246 + i * 4; r.d = [-2, 2, -4, 4][i]; r.y = C.surfaceY(r.s, r.d); r.v = 17; r.vy = 0; });
  // local racer: weave left/right so the carving shows
  R.local.cpu = false; window.__t = 0;
  return true;
}"""
JS_FRAME = """async (n) => {
  const S = window.__skx, R = S.race, me = R.local, dt = 1 / 30;
  for (let k = 0; k < 4; k++) {
    me.input.steer = Math.sin(window.__t * 1.6) * 0.9; me.input.hold = false;
    for (const r of R.racers) { if (r.cpu) r.think(dt / 4, R.racers, window.__t); r.step(dt / 4, R.racers, true); }
    window.__t += dt / 4;
  }
  for (const r of R.racers) S.placeModel(r, S.models.get(r.id), window.__t, dt);
  S.updateCamera(dt, window.__t);
  S.renderer.render(S.scene, S.camera);
  return S.renderer.domElement.toDataURL('image/jpeg', 0.85);
}"""
async def main():
    os.makedirs('frames', exist_ok=True)
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'])
        pg = await b.new_page(viewport={'width':640,'height':360})
        await pg.add_init_script("localStorage.setItem('skx-settings', JSON.stringify({quality:'high'}))")
        await pg.goto('http://localhost:8124/index.html'); await pg.wait_for_function('!document.getElementById("loading")', timeout=120000)
        await pg.evaluate(JS_SETUP)
        for i in range(150):
            d = await pg.evaluate(JS_FRAME, i)
            open(f'frames/f{i:04d}.jpg','wb').write(base64.b64decode(d.split(',')[1]))
        await b.close()
asyncio.run(main())
