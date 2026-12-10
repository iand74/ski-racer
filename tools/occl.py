import asyncio, sys
from playwright.async_api import async_playwright
JS = """async () => {
  const S = window.__skx, THREE = await import('three');
  document.getElementById('btn-solo').click();
  await new Promise(r => setTimeout(r, 300));
  const R = S.race; R.startAt = -1e12; R.clock = () => 0;   // freeze the real loop's race clock
  const me = R.local; me.cpu = true; me.skill = 0.8;
  const meshes = [S.world.trackMesh, S.world.terrainMesh];
  const ray = new THREE.Raycaster(); const dt = 1/30; let t = 0, hidden = 0, frames = 0; const where = [];
  for (const r of R.racers) { r.started = true; r.v = 2; }
  while (!me.finished && t < 120) {
    for (let k = 0; k < 4; k++) for (const r of R.racers) { if (r.cpu) r.think(dt/4, R.racers, t); r.step(dt/4, R.racers, true); }
    for (const r of R.racers) S.placeModel(r, S.models.get(r.id), t, dt);
    S.updateCamera(dt, t);
    S.camera.updateMatrixWorld();
    const m = S.models.get(me.id).root; m.updateMatrixWorld(true);
    for (const h of [0.5, 1.2]) {
      const target = m.localToWorld(new THREE.Vector3(0, h, 0));
      const dir = target.clone().sub(S.camera.position); const dist = dir.length();
      ray.set(S.camera.position, dir.normalize()); ray.far = dist - 0.3;
      const hit = ray.intersectObjects(meshes, false);
      if (hit.length && h === 1.2) { hidden++; if (where.length < 15) where.push(me.s.toFixed(0)); }
    }
    frames++; t += dt;
  }
  return {frames, hidden, where, finish: me.s.toFixed(0)};
}"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'])
        pg = await b.new_page(viewport={'width':640,'height':400})
        await pg.goto(sys.argv[1]); await pg.wait_for_function('!document.getElementById("loading")', timeout=120000)
        print(await pg.evaluate(JS))
        await b.close()
asyncio.run(main())
