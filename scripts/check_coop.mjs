import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runnerImport } from 'vite';
import { Vector3 } from 'three';

const load = async path => (await runnerImport('./src/' + path + '.ts', { configFile: false })).module;
const { CoopMotion, playerChart } = await load('character/CoopMotion');
const { MotionController, defaultTuning } = await load('character/MotionController');
const { ProceduralCharacter } = await load('character/ProceduralCharacter');
const { demoChart } = await load('engine/demo');
const { PAD_TOP, E5_PAD_TOP, landingOutline } = await load('scene/layout');
const { readSm, readSsc, convertSsc } = await load('engine/parseSsc');
const { parseChart } = await load('engine/parseChart');

// Pass a local SM/SSC or edited Co-op JSON as an optional argument. Never bundle a user's song.
const source = process.argv[2];
const input = source ? readFileSync(source,'utf8') : `#TITLE:Pass;#BPMS:0=120;
#NOTES:pump-routine:COOP:Standard:8:0,0,0,0,0:
0010000000
0001000000
0000001000
0000000200
,
0000000300
&
0000000100
0000010000
0000100000
0020000000
,
0030000000
;`;
function readRoutine() {
  if (/\.json$/i.test(source ?? '')) return parseChart(JSON.parse(input),source).chart;
  const song = (/\.ssc$/i.test(source ?? '') ? readSsc : readSm)(input, source ?? 'pass.sm');
  const selection = song.difficulties.find(d => d.routine);
  assert(selection, 'Missing pump-routine difficulty');
  return convertSsc(song,selection).chart;
}
const routine = readRoutine();
const bundled = source ? undefined : parseChart(
  JSON.parse(readFileSync(new URL('../src/assets/yc2-coop.json', import.meta.url), 'utf8')), 'yc2-coop.json').chart;
if (bundled) assert(bundled.routine && bundled.notes.length === 990);
const routineFps = Number(process.env.COOP_FPS ?? 120);
assert(Number.isFinite(routineFps) && routineFps >= 30);
assert(routine.routine, 'Missing Co-op player assignments');
const restored = parseChart(JSON.parse(JSON.stringify(routine)), 'test.json').chart;
assert.deepEqual(restored.notes,routine.notes);
for (const p of [0,1]) {
  const part = playerChart(routine,p);
  assert.equal(part.mode,'double');
  assert(part.notes.length && part.notes.every(n => n.player === p+1));
  if (!source) assert.deepEqual(part.notes.map(n => n.pad),p ? [7,5,4,2] : [2,3,6,7]);
}

let seed = 0x6c2a;
function stress(test) {
  const notes = [];
  for (let i = 0; i < 80; i++) for (let p = 0; p < 2; p++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const time = i * [0.09, 0.14, 0.24][test % 3];
    const foot = ((i + p) % 2) ? 'L' : 'R';
    const pad = [0, 1, 2, 3, 4][test < 3 ? 3 + i % 2 : seed % 5];
    const add = (key, foot, hold = false) => notes.push({
      time, pad: p ? 9 - key : key, foot,
      ...(hold ? { type: 'hold', endTime: time + 0.88 } : { type: 'tap' }),
    });
    if (test === 4) {
      if (i % 8 === 0) add(3, p ? 'L' : 'R', true);
      add(i % 2 ? 0 : 4, p ? 'R' : 'L');
    } else if (test === 5) {
      add(2, foot);
      add(i % 2 ? 3 : 4, foot);
    } else add(pad, foot);
  }
  return { title: 'stress-' + test, bpm: 180, mode: 'double', notes };
}

// Distance between capsules on opposing rigs, using the solved world-space bones.
const u = new Vector3(), v = new Vector3(), w = new Vector3();
const clamp = n => Math.min(1, Math.max(0, n));
function clearance([a,b,r], [c,d,s]) {
  if (Math.min(c.x,d.x) - Math.max(a.x,b.x) > r + s + 0.1) return 0.1;
  u.subVectors(b,a); v.subVectors(d,c); w.subVectors(a,c);
  const aa = u.lengthSq(), bb = v.lengthSq(), ab = u.dot(v), aw = u.dot(w), bw = v.dot(w);
  const det = aa * bb - ab * ab;
  const first = det > 1e-10 ? clamp((ab * bw - bb * aw) / det) : 0;
  const t = bb ? clamp((ab * first + bw) / bb) : 0;
  const k = aa ? clamp((ab * t - aw) / aa) : 0;
  return w.addScaledVector(u,k).addScaledVector(v,-t).length() - r - s;
}

function capsules(rig) {
  const head = rig.bones.head.getWorldPosition(new Vector3());
  const chest = rig.bones.chest.getWorldPosition(new Vector3());
  const parts = [[head,head,0.15,'head'], [chest,rig.hipPosition,0.20,'body']];
  for (const key of ['ll','rl','la','ra']) {
    const {root, result:{joint,end}} = rig[key];
    const leg = key.endsWith('l');
    parts.push([root,joint,leg ? 0.086 : 0.079,key+'-upper'],[joint,end,leg ? 0.076 : 0.058,key+'-lower']);
    if (leg) {
      const shoe = rig[key].bones[2];
      parts.push([shoe.localToWorld(new Vector3(0,-0.04,0)),shoe.localToWorld(new Vector3(0,-0.04,-0.107)),0.075,key+'-shoe']);
    }
  }
  return parts;
}

let frames = 0, hits = 0, collisions = 0, worst = 1, where = '', error = 0, landings = 0;
let soloTravel = 0, duoTravel = 0;
const conflicts = {};
const pelvisPeaks = {};
const kneePeaks = {};
const floorTravel = {};
const horizontalPeaks = {};
// Measure uninterrupted travel within 8 mm of the stage. Log the worst
// segment per style, including short slides outside the original report.
function trackShoe(state, point, height, style, time, player, foot) {
  const down = point.y - height < 0.008;
  const travel = down && state.down ? Math.hypot(point.x - state.x, point.z - state.z) : 0;
  if (travel > 0.0002) {
    if (time - state.end > 0.035) {
      state.start = time;
      state.distance = 0;
    }
    state.distance += travel;
    state.end = time;
    if (state.distance > (floorTravel[style]?.distance ?? 0)) {
      floorTravel[style] = { player, foot, start: state.start, end: time, distance: state.distance };
    }
  }
  state.x = point.x;
  state.z = point.z;
  state.down = down;
}
for (const style of ['piu','e5']) {
  const height = style === 'piu' ? PAD_TOP : E5_PAD_TOP;
  // Test every directed pad change, with a short transfer after each hold.
  for (const mode of ['single','double']) for (let a=0;a<5;a++) for (let b=0;b<5;b++) {
    const notes = [0,1].flatMap(p => [
      { time: 1, type: 'hold', endTime: 1.95, pad: p*5+a, foot: 'L' },
      { time: 2, type: 'tap', pad: p*5+b, foot: 'L' },
    ]).filter(n=>mode==='double'||n.pad<5).sort((l,r)=>l.time-r.time);
    const coop = new CoopMotion({mode,notes,bpm:140,title:'precision'},style);
    for (const t of [1,1.5,1.94,2]) {
      const poses = coop.sample(t,1/60,defaultTuning);
      for(const [i,pose] of poses.entries()) {
        const pad = i*5+(t<2?a:b);
        const pos = pose.leftFoot;
        const poly = landingOutline(style,'double',pad,0);
        const sides = poly.map(([x,z],k)=>{
          const [dx,dz]=poly[(k+1)%poly.length];
          return (dx-x)*(pos.z-z)-(dz-z)*(pos.x-x);
        });
        assert(Math.abs(pos.y-height)<1e-6 && (Math.min(...sides)>=-1e-7 || Math.max(...sides)<=1e-7),
          [style,mode,a,b,t,pad,pos.toArray()].join(' '));
        landings++;
      }
    }
  }
  const dancers = [new ProceduralCharacter(), new ProceduralCharacter()];
  const charts = [demoChart('single'), demoChart('double'), ...Array.from({length:12},(_,i)=>stress(i)), routine];
  if (bundled) charts.push(bundled);
  for (const [index, chart] of charts.entries()) {
    const coop = new CoopMotion(chart, style);
    const first = playerChart(chart,0);
    const solo = new MotionController(first, style);
    const fps = chart.routine ? routineFps : index < 2 ? 120 : [30,60,90][index % 3];
    const tuning = { ...defaultTuning, lift: index > 6 && !chart.routine ? 0.24 : 0.11 };
    const previous = [new Vector3(),new Vector3()];
    const lastKnee = new Map();
    const shoes = Array.from({ length: 4 }, () => ({ end: -Infinity }));
    const duration = chart.notes.reduce((end,n)=>Math.max(end,n.endTime ?? n.time),0)+1;
    if (style === 'e5' && !chart.routine) coop.setE5CenterScale([1,0.75,1.3][index % 3]);
    for (let frame = 0; frame <= duration * fps; frame++) {
      const t = frame/fps;
      const poses = coop.sample(t,1/fps,tuning);
      const parts = poses.map((pose,i)=>{
        const dancer = dancers[i];
        dancer.update(pose,1/fps);
        const rig = dancer.rig;
        if (chart.routine && (!bundled || chart === bundled)) {
          trackShoe(shoes[i * 2], pose.leftFoot, height, style, t, i+1, 'L');
          trackShoe(shoes[i * 2+1], pose.rightFoot, height, style, t, i+1, 'R');
          const speed = previous[i].distanceTo(rig.hipPosition) * fps;
          const horizontal = Math.hypot(previous[i].x - rig.hipPosition.x, previous[i].z - rig.hipPosition.z) * fps;
          if (frame && horizontal > (horizontalPeaks[style]?.speed ?? 0)) {
            horizontalPeaks[style] = { speed: horizontal, time: t, player: i + 1 };
          }
          if (frame && speed > (pelvisPeaks[style]?.speed ?? 0)) {
            pelvisPeaks[style] = { speed, time: t, player: i + 1 };
          }
          previous[i].copy(rig.hipPosition);
          for (const leg of [rig.ll, rig.rl]) {
            const knee = leg.result.joint;
            const last = lastKnee.get(leg);
            const step = last ? knee.distanceTo(last) : 0;
            if (step > (kneePeaks[style]?.step ?? 0)) {
              kneePeaks[style] = { step, time: t, player: i + 1 };
            }
            if (last) last.copy(knee);
            else lastKnee.set(leg, knee.clone());
          }
        }
        for (const key of pose.hasRail ? ['ll','rl','la','ra'] : ['ll','rl']) {
          const chain = rig[key];
          error = Math.max(error,chain.result.end.distanceTo(chain.target));
        }
        return capsules(rig);
      });
      frames++;
      for (const a of parts[0]) for (const b of parts[1]) {
        const gap = clearance(a,b);
        assert(Number.isFinite(gap));
        if (gap < 0) {
          collisions++;
          const key = [style,a[3],b[3]].join(' ');
          conflicts[key] = (conflicts[key] ?? 0) + 1;
        }
        if (gap < worst) {
          worst = gap;
          where = [style,chart.title,t.toFixed(3),a[3],b[3]].join(' ');
        }
      }
      if (index < 2) {
        const simple = solo.sample(t,1/fps);
        for (const [i,pose] of [simple,poses[0]].entries()) {
          const pos = pose.leftFoot;
          const travel = Math.hypot(pos.x-previous[i].x,pos.z-previous[i].z);
          if (frame && i) duoTravel+=travel;
          if (frame && !i) soloTravel+=travel;
          previous[i].copy(pos);
        }
      }
    }
    const samples = chart.notes.filter((_,i)=>chart.routine || i%7===0);
    for (const note of samples.reverse()) {
      coop.reset();
      const poses = coop.sample(note.time,1/60,tuning);
      const player = note.player ? note.player-1 : note.pad<5 ? 0 : 1;
      const foot = note.foot==='L'?'leftFoot':'rightFoot';
      const pos = poses[player][foot];
      assert(Number.isFinite(pos.lengthSq()));
      if (chart.routine) {
        const poly = landingOutline(style,'double',note.pad,0);
        const start = pos.clone();
        for (let t=note.time;t<=(note.endTime??note.time);t+=1/60) {
          const point = coop.sample(t,1/60,tuning)[player][foot];
          const sides = poly.map(([x,z],k)=>{
            const [dx,dz]=poly[(k+1)%poly.length];
            return (dx-x)*(point.z-z)-(dz-z)*(point.x-x);
          });
          assert(Math.abs(point.y-height)<1e-6 && (Math.min(...sides)>=-1e-7 || Math.max(...sides)<=1e-7),
            [style,note.player,note.pad,t,point.toArray()].join(' '));
          assert(point.distanceTo(start)<0.001, 'Hold moved at '+t);
        }
      }
      hits++;
    }
  }
}
console.log({routineFps,frames,hits,landings,collisions,worst,where,error,soloTravel,duoTravel,pelvisPeaks,horizontalPeaks,kneePeaks,floorTravel,conflicts});
if (bundled) for (const style of ['piu','e5']) {
  assert((floorTravel[style]?.distance ?? 0) < 0.02, style + ' prolonged floor slide');
  assert(horizontalPeaks[style].speed < 2, style + ' abrupt lateral avoidance');
  assert(pelvisPeaks[style].speed < 2.5, style + ' abrupt pelvis movement');
}
assert.equal(collisions,0);
assert(error < 0.001);
assert(duoTravel > soloTravel);
