/* Run: node test/core.test.js */
const assert = require('assert');
const C = require('../core.js');
function make(w,h,fn){const d=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const [r,g,b,a]=fn(x,y);const i=(y*w+x)*4;
  d[i]=r;d[i+1]=g;d[i+2]=b;d[i+3]=a;}return d;}

// white background circle, offset 10px -> width ~180
let d=make(300,300,(x,y)=>Math.hypot(x-150,y-150)<80?[220,40,40,255]:[255,255,255,255]);
let r=C.maskFromRGBA(d,300,300,{tolerance:10});
let cut=C.buildCutline(r.mask,300,300,{offsetPx:10,smoothPx:4});
assert(Math.abs(cut.bbox.width-180)<3,'circle width '+cut.bbox.width);
assert(cut.points.length>10 && cut.points.length<120,'point count sane');

// gradient background must not eat the subject
d=make(300,300,(x,y)=>{if(Math.hypot(x-150,y-150)<80)return[240,130,30,255];
  const t=y/300;return[180-70*t,200-60*t,225-50*t,255];});
r=C.maskFromRGBA(d,300,300,{tolerance:10});
cut=C.buildCutline(r.mask,300,300,{offsetPx:10,smoothPx:4});
assert(Math.abs(cut.bbox.width-180)<4,'gradient width '+cut.bbox.width);

// transparent background star
d=make(300,300,(x,y)=>{const ang=Math.atan2(y-150,x-150);
  return Math.hypot(x-150,y-150)<60+35*Math.cos(5*ang)?[30,120,220,255]:[0,0,0,0];});
r=C.maskFromRGBA(d,300,300,{});
assert.strictEqual(r.mode,'alpha');
cut=C.buildCutline(r.mask,300,300,{offsetPx:8,smoothPx:4});
assert(cut.bbox.width>170,'star width '+cut.bbox.width);
assert(C.pointInPolygon([150,150],cut.points),'centre inside');

console.log('all core tests passed');
