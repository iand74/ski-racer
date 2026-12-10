import { Course, FINISH_S } from '../js/course.js';
import { Racer } from '../js/racer.js';
const C = new Course();
console.log('length', C.length, 'drop', (C.y[0]-C.y[Math.round(FINISH_S/0.5)]).toFixed(1));
const rs = [0,1,2,3].map(i => new Racer(C, { id:'c'+i, name:'c'+i, lane:i, lanes:6, cpu:true, skill:0.62+i*0.1 }));
const dt = 1/120; let t = -1;
const stats = rs.map(()=>({air:0, maxAir:0, crashes:0, walls:0, maxV:0, airs:[]}));
let logT = 0;
while (t < 200 && !rs.every(r => r.finished)) {
  const go = t >= 0;
  if (go && !rs[0].started) rs.forEach(r => r.startBoost = 1);
  rs.forEach((r,i) => {
    r.think(dt, rs, t); r.step(dt, rs, go);
    const S = stats[i];
    if (r.air) { S.air += dt; } 
    for (const e of r.events) { if (e==='crash') S.crashes++; if (e==='wall') S.walls++; if (e==='takeoff') S.airs.push([r.s.toFixed(0), r.v.toFixed(1)]); if (e==='land'||e==='landHard') S.maxAir=Math.max(S.maxAir,r.airTime); if (e==='finish') r.finishTime=t; }
    S.maxV = Math.max(S.maxV, r.v);
  });
  if (t >= logT) { logT += 10; console.log('t', t.toFixed(0), rs.map(r => `${r.s.toFixed(0)}m ${(r.v*3.6).toFixed(0)}kmh d${r.d.toFixed(1)}`).join(' | ')); }
  t += dt;
}
rs.forEach((r,i) => console.log(r.id, 'finish', r.finishTime?.toFixed(2), 'maxV', (stats[i].maxV*3.6).toFixed(0), 'crashes', stats[i].crashes, 'walls', stats[i].walls, 'airtime', stats[i].air.toFixed(1), 'maxAir', stats[i].maxAir.toFixed(2), 'takeoffs', stats[i].airs.length, JSON.stringify(stats[i].airs.slice(0,14))));
