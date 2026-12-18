import assert from 'node:assert/strict';
import { runnerImport } from 'vite';

const load = async name => (await runnerImport('./src/' + name + '.ts', { configFile: false })).module;
const { MotionController } = await load('character/MotionController');
const { ProceduralCharacter } = await load('character/ProceduralCharacter');
const { demoChart } = await load('engine/demo');
const { E5_PAD_TOP } = await load('scene/layout');

for (const mode of ['single', 'double']) for (const fps of [30, 60, 120]) {
  const chart = demoChart(mode);
  const motion = new MotionController(chart, 'e5');
  const dancer = new ProceduralCharacter();
  const rig = dancer.rig;
  let sum = 0, count = 0, error = 0, distance = 0, steps = 0, maxSpeed = 0, lean = 0;
  const last = rig.hipPosition.clone();
  const head = last.clone();
  for (let frame = 0; frame < fps * (chart.notes.at(-1).time + 1); frame++) {
    const pose = motion.sample(frame / fps, 1 / fps);
    dancer.update(pose, 1 / fps);
    const hip = rig.hipPosition;
    rig.bones.head.getWorldPosition(head);
    if (frame) maxSpeed = Math.max(maxSpeed, Math.hypot(hip.x - last.x, hip.z - last.z) * fps);
    last.copy(hip);
    for (const leg of [rig.ll, rig.rl]) {
      const { joint, end } = leg.result;
      error = Math.max(error, end.distanceTo(leg.target));
      const foot = leg === rig.ll ? pose.leftFoot : pose.rightFoot;
      const other = leg === rig.ll ? pose.rightFoot : pose.leftFoot;
      if (foot.y > E5_PAD_TOP + 0.005) continue;
      sum += joint.clone().sub(leg.root).angleTo(end.clone().sub(joint)) * 180 / Math.PI;
      count++;
      if (other.y < E5_PAD_TOP + 0.035) continue;
      const dx = foot.x - hip.x, dz = foot.z - hip.z;
      distance += Math.hypot(dx, dz);
      lean += (head.x - hip.x) * dx + (head.z - hip.z) * dz;
      steps++;
    }
  }
  const flex = sum / count;
  console.log({ mode, fps, flex, supportDistance: distance / steps, maxSpeed, error });
  assert(flex > 12 && flex < (mode === 'single' ? 30 : 35), 'Unexpected stance flexion');
  assert(distance / steps < (mode === 'single' ? 0.155 : 0.19), 'Hip too far from support');
  assert(lean > 0, 'Torso consistently leans away from support');
  assert(maxSpeed < 3.2 && error < 0.001, 'Abrupt transfer or missed contact');
}
