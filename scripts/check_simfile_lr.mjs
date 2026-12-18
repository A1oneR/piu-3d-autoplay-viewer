import assert from 'node:assert/strict';
import { runnerImport } from 'vite';

const load = async name => (await runnerImport('./src/engine/' + name + '.ts', { configFile: false })).module;
const { readSm, readSsc, convertSsc } = await load('parseSsc');
const { writeLR, footworkJson } = await load('simfileLR');
const { parseChart } = await load('parseChart');

const header = '#TITLE:LR;#MUSIC:audio.ogg;#BPMS:0=125,2=152;\n';
const single = '#NOTES:pump-single:Test:Medium:8:0,0,0,0,0:\n10100\n02000\n03000\n00001\n;\n';
const sm = header + single.repeat(2)
  + '#NOTES:pump-double:Test:Hard:9:0,0,0,0,0:\n1000000000\n0000000010\n;\n'
  + '#NOTES:pump-routine:Pair:Hard:9:0,0,0,0,0:\n1000000000\n0000100000\n&\n0000000001\n0000010000\n;\n';
const ssc = header + '#NOTEDATA:;#STEPSTYPE:pump-single;#METER:8;#NOTES:\n10100\n02000\n03000\n00001\n;\n';
const convert = file => file.difficulties.map(d => convertSsc(file,d).chart);
const normalized = notes => notes.map(({ time, pad, foot, player, type, endTime }) => [time,pad,foot,player,type,endTime]);
for (const [source,read,name] of [[sm,readSm,'demo.sm'],[ssc,readSsc,'demo.ssc']]) {
  const charts = convert(read(source,name));
  if (read === readSm) {
    assert.equal(charts.length,4);
    assert.notEqual(charts[0].sourceVariant,charts[1].sourceVariant);
    assert.equal(charts[3].routine,true);
    charts[0].pairedFeet = 'LR'.repeat(charts[0].notes.length);
  }
  charts.forEach((c,i) => c.notes.forEach(n => { n.foot = i%2 ? 'L' : 'R'; }));
  const text = writeLR(source,charts);
  assert(text.startsWith(source));
  const restored = convert(read(text,name));
  assert.equal(restored.length,charts.length);
  assert.equal(writeLR(text,restored),text);
  restored.forEach((chart,i) => {
    assert.deepEqual(normalized(chart.notes),normalized(charts[i].notes));
    assert.deepEqual(chart.timing,charts[i].timing);
    assert.equal(chart.pairedFeet,charts[i].pairedFeet);
    assert(chart.notes.every(n => n.footLocked));
    const json = parseChart(JSON.parse(footworkJson(chart,'piu')), 'test.json').chart;
    assert.deepEqual(normalized(json.notes),normalized(chart.notes));
  });
  assert.throws(() => convert(read(text.replace('10100','00101'),name)),/LR/);
}
console.log('SM and SSC LR roundtrip OK');
