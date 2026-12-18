import asyncio
from playwright.async_api import async_playwright
# freeze the game and pose the local skier in chosen states, viewed from a fixed camera beside/behind
JS = """async ([psi, lean, absorb, plant, view]) => {
  const S = window.__skx, THREE = await import('three');
  if (!S.race) { document.getElementById('btn-solo').click(); await new Promise(r => setTimeout(r, 400)); }
  S.renderer.setAnimationLoop(null);
  const R = S.race, me = R.local, C = S.course;
  R.racers.forEach(r => { if (r !== me) { r.s = 5; } });
  Object.assign(me, { s: 300, d: 0, psi, lean, absorb, plant, air: false, crash: 0, tuck: 0, crouch: 0.3, land: 0, v: 15 });
  me.y = C.surfaceY(300, 0); me.input.steer = psi / 0.55;
  const m = S.models.get(me.id); m._placed = false;
  for (const r of R.racers) S.placeModel(r, S.models.get(r.id), 1, 0.016);
  const p = m.root.position.clone(), f = C.forward(300), rt = C.right(300);
  const cam = S.camera;
  if (view === 'back') cam.position.copy(p).addScaledVector(f, -4.2).add(new THREE.Vector3(0, 1.6, 0));
  else cam.position.copy(p).addScaledVector(rt, 3.6).addScaledVector(f, 0.6).add(new THREE.Vector3(0, 1.0, 0));
  cam.lookAt(p.clone().add(new THREE.Vector3(0, 0.75, 0)));
  S.world.update(0.016, 1, p, cam);
  S.renderer.render(S.scene, cam);
  return true;
}"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader','--enable-unsafe-swiftshader'])
        pg = await b.new_page(viewport={'width':420,'height':420})
        await pg.goto('http://localhost:8124/index.html'); await pg.wait_for_function('!document.getElementById("loading")', timeout=120000)
        shots = [('p_straight',[0,0,0,0,'back']),('p_carveR',[0.5,0.6,0,0,'back']),('p_carveL',[-0.5,-0.6,0,0.8,'back']),
                 ('p_compress',[0,0,0.9,0,'side']),('p_extend',[0,0,-0.6,0,'side']),('p_neutral_side',[0,0,0,0,'side'])]
        for name, args in shots:
            await pg.evaluate(JS, args)
            await pg.screenshot(path=f'shots/{name}.png')
        await b.close()
asyncio.run(main())
