import assert from 'node:assert/strict';
import {runnerImport} from 'vite';
const {PlaybackEngine}= (await runnerImport('./src/engine/PlaybackEngine.ts',{configFile:false})).module;
const notes=[0,0,0.1,0.2,0.3,0.4,0.55].map((time,i)=>({time,pad:i%5,foot:'L',type:i===1?'hold':'tap',...(i===1?{endTime:.35}:{})}));
const chart={title:'test',bpm:120,mode:'single',notes};
let now=0;
const hits=[];
globalThis.AudioContext=class{
 state='running';sampleRate=48000;
 get currentTime(){return now}
 createBuffer(ch,n){const data=new Float32Array(n);return {getChannelData:()=>data}}
 createBufferSource(){return {playbackRate:{},connect(){},disconnect(){},start(t){if(this.buffer.getChannelData)hits.push({t,source:this})},stop(){this.stopped=true}}}
};
const p=new PlaybackEngine(chart);
p.setHitSound(true);
await p.play();p.pause();
assert(hits.length>0 && hits.every(h=>h.source.stopped));hits.length=0;
p.setAudio({duration:2});
p.setLoopPoint('a',.1);p.setLoopPoint('b',.4);p.toggleLoop();
p.seek(.1);await p.play();
for(let i=0;i<100;i++){now=i*.01;p.tick()}
const expect=(t,i)=>assert(Math.abs(t-i)<1e-6,t+' vs '+i);
hits.forEach(({t},i)=>expect(t,i*.1));
assert.equal(hits.length,12);
p.setHitSound(false);assert(hits.every(h=>h.source.stopped));hits.length=0;
now=1.3;p.tick();assert.equal(hits.length,0);
p.pause();p.toggleLoop();p.seek(0);p.setRate(.5);p.setHitSound(true);await p.play();
now=1.38;p.tick();assert.equal(hits.length,2);expect(hits[0].t,1.3);expect(hits[1].t,1.5);
p.seek(.3);assert(hits.slice(0,2).every(h=>h.source.stopped));
p.setChart({...chart,notes:[]},true);assert(hits.every(h=>h.source.stopped));
p.pause();hits.length=0;p.setChart(chart);p.setRate(1);await p.play();
for(let i=1;i<=60;i++){now=1.38+i/100;p.tick()}
assert.equal(hits.length,6);expect(hits[5].t,1.93);
console.log('Hit sound timing checks passed');
