'use strict';
/* T.Y. Photo Suite 2026 - iPad web edition. Runs fully on-device. No account, no subscription. */
const $ = s => document.querySelector(s);
const BANDS = ['Red','Orange','Yellow','Green','Aqua','Blue','Purple','Magenta'];
const BAND_COL = ['#e5483e','#ee8a2e','#e8d33a','#4cb85a','#3bc3c3','#3f7be8','#8a5ce0','#d84fb8'];
const ident = () => [[0,0],[255,255]];
const DEF = () => ({exposure:0,contrast:0,highlights:0,shadows:0,whites:0,blacks:0,temp:0,tint:0,vibrance:0,saturation:0,
  clarity:0,dehaze:0,vignette:0,grain:0,grainSize:25,grainRough:50,
  shH:0,shS:0,hiH:0,hiS:0,bal:0,midH:0,midS:0,glH:0,glS:0,
  hue:Array(8).fill(0),sat:Array(8).fill(0),lum:Array(8).fill(0),
  curves:{m:ident(),r:ident(),g:ident(),b:ident()},lut:null,lutAmt:100,sharp:0,sharpR:1});
const clone = o => JSON.parse(JSON.stringify(o));

/* ---------- preset parsing (Lightroom XMP / lrtemplate) ---------- */
const NUM_MAP = {Exposure2012:'exposure',Contrast2012:'contrast',Highlights2012:'highlights',Shadows2012:'shadows',Whites2012:'whites',Blacks2012:'blacks',
  Vibrance:'vibrance',Saturation:'saturation',Clarity2012:'clarity',Dehaze:'dehaze',PostCropVignetteAmount:'vignette',IncrementalTemperature:'temp',IncrementalTint:'tint',
  GrainAmount:'grain',GrainSize:'grainSize',GrainFrequency:'grainRough',
  SplitToningShadowHue:'shH',SplitToningShadowSaturation:'shS',SplitToningHighlightHue:'hiH',SplitToningHighlightSaturation:'hiS',SplitToningBalance:'bal',
  ColorGradeMidtoneHue:'midH',ColorGradeMidtoneSat:'midS',ColorGradeGlobalHue:'glH',ColorGradeGlobalSat:'glS'};
function parseXMP(text, fname){
  const s = DEF(); let found = 0;
  const attrs = {};
  for (const m of text.matchAll(/crs:(\w+)\s*=\s*"([^"]*)"/g)) attrs[m[1]] = m[2];
  for (const m of text.matchAll(/(?:^|[\s,{])(\w+)\s*=\s*(-?\d+(?:\.\d+)?)\s*,/g)) if(!(m[1] in attrs)) attrs[m[1]] = m[2]; // lrtemplate
  for (const k in NUM_MAP){ if(k in attrs && !isNaN(+attrs[k])){ s[NUM_MAP[k]] = +attrs[k]; found++; } }
  if('Texture' in attrs && !isNaN(+attrs.Texture) && +attrs.Texture!==0){ s.clarity=Math.max(-100,Math.min(100,s.clarity+(+attrs.Texture)*0.6)); found++; } // approximation: no Texture tool
  BANDS.forEach((b,i)=>{
    if('HueAdjustment'+b in attrs){s.hue[i]=+attrs['HueAdjustment'+b];found++}
    if('SaturationAdjustment'+b in attrs){s.sat[i]=+attrs['SaturationAdjustment'+b];found++}
    if('LuminanceAdjustment'+b in attrs){s.lum[i]=+attrs['LuminanceAdjustment'+b];found++}
  });
  const cv = {ToneCurvePV2012:'m',ToneCurvePV2012Red:'r',ToneCurvePV2012Green:'g',ToneCurvePV2012Blue:'b'};
  for (const tag in cv){
    const m = text.match(new RegExp('<crs:'+tag+'>([\\s\\S]*?)</crs:'+tag+'>'));
    if(m){ const pts=[...m[1].matchAll(/<rdf:li>\s*(\d+)\s*,\s*(\d+)\s*<\/rdf:li>/g)].map(x=>[+x[1],+x[2]]);
      if(pts.length>=2){ s.curves[cv[tag]]=pts; found++; } }
  }
  let name = (text.match(/<crs:Name>[\s\S]*?<rdf:li[^>]*>([^<]*)<\/rdf:li>/)||[])[1];
  const group = (text.match(/<crs:Group>[\s\S]*?<rdf:li[^>]*>([^<]*)<\/rdf:li>/)||[])[1];
  if(!name){ const m=text.match(/internalName\s*=\s*"([^"]*)"/); name = m?m[1]:(fname||'Preset').replace(/\.(xmp|lrtemplate)$/i,''); }
  if(!found) return null;
  return {id:'u'+Math.random().toString(36).slice(2,9),name:name.trim(),group:(group||'Imported').trim(),settings:s};
}
function parseCube(text, name){
  let size=0; const vals=[]; let title=name;
  for(const line of text.split(/\r?\n/)){
    const l=line.trim(); if(!l||l[0]==='#') continue;
    if(l.startsWith('LUT_3D_SIZE')) size=parseInt(l.split(/\s+/)[1]);
    else if(l.startsWith('TITLE')) title=l.replace(/^TITLE\s+/,'').replace(/"/g,'')||name;
    else if(/^-?[\d.]/.test(l)){ const p=l.split(/\s+/).map(Number); if(p.length>=3) vals.push(p[0],p[1],p[2]); }
  }
  if(!size || vals.length!==size*size*size*3) return null;
  const data=new Uint8Array(size*size*size*4);
  for(let i=0;i<size**3;i++){ for(let c=0;c<3;c++) data[i*4+c]=Math.max(0,Math.min(255,Math.round(vals[i*3+c]*255))); data[i*4+3]=255; }
  return {name:name.replace(/\.cube$/i,''),size,data:Array.from(data)};
}

/* ---------- tiny zip reader (deflate via DecompressionStream) ---------- */
async function readZip(buf){
  const dv=new DataView(buf), u8=new Uint8Array(buf); let e=u8.length-22;
  while(e>=0 && dv.getUint32(e,true)!==0x06054b50) e--;
  if(e<0) throw new Error('not a zip');
  const n=dv.getUint16(e+10,true); let p=dv.getUint32(e+16,true); const out=[];
  for(let i=0;i<n;i++){
    if(dv.getUint32(p,true)!==0x02014b50) break;
    const method=dv.getUint16(p+10,true), csize=dv.getUint32(p+20,true), nl=dv.getUint16(p+28,true), el=dv.getUint16(p+30,true), cl=dv.getUint16(p+32,true), off=dv.getUint32(p+42,true);
    const name=new TextDecoder().decode(u8.subarray(p+46,p+46+nl)); p+=46+nl+el+cl;
    if(name.endsWith('/')||name.includes('__MACOSX')||name.split('/').pop().startsWith('._')) continue;
    if(!/\.(xmp|cube|lrtemplate)$/i.test(name)) continue;
    const lnl=dv.getUint16(off+26,true), lel=dv.getUint16(off+28,true), start=off+30+lnl+lel;
    const raw=u8.subarray(start,start+csize); let data;
    if(method===0) data=raw;
    else if(method===8){ const ds=new DecompressionStream('deflate-raw'); const st=new Blob([raw]).stream().pipeThrough(ds); data=new Uint8Array(await new Response(st).arrayBuffer()); }
    else continue;
    out.push({name:name.split('/').pop(),text:new TextDecoder().decode(data)});
  }
  return out;
}

/* ---------- storage ---------- */
const DB = {
  db:null,
  open(){ return new Promise((res,rej)=>{ const r=indexedDB.open('ty-photo-suite',1); r.onupgradeneeded=()=>r.result.createObjectStore('kv'); r.onsuccess=()=>{this.db=r.result;res()}; r.onerror=()=>rej(r.error); }); },
  get(k){ return new Promise(res=>{ try{ const q=this.db.transaction('kv').objectStore('kv').get(k); q.onsuccess=()=>res(q.result); q.onerror=()=>res(undefined);}catch(e){res(undefined)} }); },
  set(k,v){ return new Promise(res=>{ try{ const t=this.db.transaction('kv','readwrite'); t.objectStore('kv').put(v,k); t.oncomplete=()=>res(); t.onerror=()=>res(); }catch(e){res()} }); }
};

const VS = `#version 300 es
out vec2 uv; void main(){ vec2 p=vec2((gl_VertexID<<1)&2, gl_VertexID&2); uv=vec2(p.x,1.0-p.y); gl_Position=vec4(p*2.0-1.0,0,1);} `;
const FS = `#version 300 es
precision highp float; precision highp sampler3D;
in vec2 uv; out vec4 o;
uniform vec4 view; uniform vec2 cvs; uniform float sharp, sharpR;
uniform sampler2D img; uniform sampler2D crv; uniform sampler3D lut;
uniform float exposure,contrast,highlights,shadows,whites,blacks,temp,tint,vibrance,saturation,clarity,dehaze,vignette,grain,grainSize,lutAmt,lutN;
uniform vec4 split; uniform vec4 mg; uniform float bal; uniform float hueB[8],satB[8],lumB[8];
uniform vec2 dim; uniform float useLut, useCurve, rawBase; uniform float bkx[12], bky[12];
float baseC(float x){ x=clamp(x,0.,1.); float r=bky[11]; for(int i=0;i<11;i++){ if(x<=bkx[i+1]){ float t=(x-bkx[i])/max(1e-5,bkx[i+1]-bkx[i]); r=mix(bky[i],bky[i+1],smoothstep(0.,1.,t)*0.35+t*0.65); break; } } return r; }
const vec3 LW=vec3(0.2126,0.7152,0.0722);
vec3 hsv2rgb(vec3 c){ vec3 p=abs(fract(c.xxx+vec3(0.,2./3.,1./3.))*6.-3.); return c.z*mix(vec3(1.),clamp(p-1.,0.,1.),c.y); }
vec3 rgb2hsv(vec3 c){ vec4 K=vec4(0.,-1./3.,2./3.,-1.); vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g)); vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r)); float d=q.x-min(q.w,q.y); float e=1e-10; return vec3(abs(q.z+(q.w-q.y)/(6.*d+e)),d/(q.x+e),q.x); }
float hash(vec2 p){ vec3 p3=fract(vec3(p.xyx)*.1031); p3+=dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
float lum(vec3 c){return dot(c,LW);}
vec3 tint_(vec3 c, float h, float s, float w){ if(s<=0.||w<=0.) return c; vec3 col=hsv2rgb(vec3(h/360.,1.,1.)); col-=lum(col); return c+col*s*0.0035*w; }
void main(){
  vec2 q=(uv-0.5)*view.xy+0.5+view.zw;
  if(q.x<0.||q.x>1.||q.y<0.||q.y>1.){ o=vec4(0.04,0.04,0.04,1.); return; }
  vec3 c=texture(img,q).rgb;
  if(rawBase>0.5){ c=vec3(baseC(c.r),baseC(c.g),baseC(c.b)); float bl=lum(c); c=max(mix(vec3(bl),c,1.0),0.); }
  if(sharp>0.){ vec2 px=view.xy/cvs*sharpR; vec3 b=(texture(img,q+vec2(px.x,0.)).rgb+texture(img,q-vec2(px.x,0.)).rgb+texture(img,q+vec2(0.,px.y)).rgb+texture(img,q-vec2(0.,px.y)).rgb)*0.25; c+=(c-b)*sharp*0.018; c=max(c,0.); }
  // exposure (linear light)
  if(exposure!=0.){ c=pow(c,vec3(2.2))*exp2(exposure); c=pow(clamp(c,0.,8.),vec3(1./2.2)); }
  // white balance
  c.r*=1.+temp*0.0022; c.b*=1.-temp*0.0022; c.g*=1.-tint*0.0016; c.r*=1.+tint*0.0008; c.b*=1.+tint*0.0008;
  float L=lum(c);
  // tone regions
  c+=highlights*0.0030*smoothstep(0.35,1.0,L);
  c+=shadows*0.0030*(1.-smoothstep(0.0,0.65,L));
  c+=whites*0.0022*smoothstep(0.55,1.0,L);
  c+=blacks*0.0022*(1.-smoothstep(0.0,0.4,L));
  // contrast (s-curve)
  if(contrast!=0.){ float k=contrast/100.; vec3 x=clamp(c,0.,1.); vec3 sc=x*x*(3.-2.*x); c=k>0.?mix(c,sc,k*0.9):mix(c,vec3(0.5),-k*0.5); }
  // clarity & dehaze via blurred luma from mip chain
  if(clarity!=0.||dehaze!=0.){
    float lb=lum(textureLod(img,q,6.0).rgb); float l0=lum(c);
    float mid=1.-abs(l0-0.5)*1.6; c+=(l0-lb)*clarity*0.012*clamp(mid,0.,1.);
    if(dehaze!=0.){ float d=dehaze/100.; if(d>0.){ c=(c-0.06*d)*(1.+d*0.3); } else { c=mix(c,vec3(lum(c)*0.85+0.1),-d*0.25); } }
  }
  c=clamp(c,0.,1.);
  // tone curves
  if(useCurve>0.5){ c=vec3(texture(crv,vec2(c.r*255./256.+0.5/256.,0.5)).r, texture(crv,vec2(c.g*255./256.+0.5/256.,0.5)).g, texture(crv,vec2(c.b*255./256.+0.5/256.,0.5)).b); }
  // HSL bands
  {
    vec3 h=rgb2hsv(c);
    float hd=h.x*360.; float dh=0.,ds=0.,dl=0.; float wsum=0.;
    for(int i=0;i<8;i++){
      float ctr=i==0?0.:i==1?30.:i==2?60.:i==3?120.:i==4?180.:i==5?240.:i==6?275.:315.;
      float wid=i==0||i==1||i==2?32.:i==3?60.:i==4?55.:i==5?55.:i==6?45.:50.;
      float d=abs(hd-ctr); d=min(d,360.-d); float w=max(0.,1.-d/wid)*smoothstep(0.02,0.2,h.y);
      dh+=hueB[i]*w; ds+=satB[i]*w; dl+=lumB[i]*w;
    }
    if(dh!=0.||ds!=0.||dl!=0.){ h.x=fract(h.x+dh*0.0012); h.y=clamp(h.y*(1.+ds*0.01),0.,1.); h.z=clamp(h.z*(1.+dl*0.004),0.,1.); c=hsv2rgb(h); }
  }
  // vibrance & saturation
  {
    float l=lum(c); float mx=max(c.r,max(c.g,c.b)), mn=min(c.r,min(c.g,c.b)); float sat=mx-mn;
    float v=vibrance/100.*(1.-sat)*1.0; float s=saturation/100.; c=mix(vec3(l),c,1.+v+s);
  }
  // split toning / color grading
  {
    float l=lum(c); float b=bal/100.;
    float ws=1.-smoothstep(0.,0.55+b*0.3,l); float wh=smoothstep(0.45+b*0.3,1.,l);
    float wm=clamp(1.-abs(l-0.5)*2.,0.,1.);
    c=tint_(c,split.x,split.y,ws); c=tint_(c,split.z,split.w,wh);
    c=tint_(c,mg.x,mg.y,wm); c=tint_(c,mg.z,mg.w,1.);
  }
  c=clamp(c,0.,1.);
  // 3D LUT
  if(useLut>0.5){ vec3 lc=c*(lutN-1.)/lutN+0.5/lutN; c=mix(c,texture(lut,lc).rgb,lutAmt); }
  // vignette
  if(vignette!=0.){ vec2 vq=q-0.5; vq.x*=dim.x/dim.y; float d=clamp(length(vq)*1.25,0.,1.2); float v=smoothstep(0.35,1.0,d); c*=1.+vignette/100.*v*(vignette<0.?0.95:1.2); }
  // grain (scaled to a 2048 reference so preview and export match)
  if(grain>0.){ float ref=2048./max(dim.x,dim.y); vec2 p=floor(q*dim*ref/max(grainSize,1.)*8.); float n=hash(p)+hash(p+17.3)-1.; float l=lum(c); c+=n*grain*0.0016*(0.4+1.0*(1.-abs(l*2.-1.))); }
  o=vec4(clamp(c,0.,1.),1.);
}`;

function monotone(pts){
  pts=pts.slice().sort((a,b)=>a[0]-b[0]); const n=pts.length; const out=new Uint8Array(256);
  const x=pts.map(p=>p[0]), y=pts.map(p=>p[1]); const d=[],m=[];
  for(let i=0;i<n-1;i++) d[i]=(y[i+1]-y[i])/Math.max(1e-6,x[i+1]-x[i]);
  m[0]=d[0]; m[n-1]=d[n-2]; for(let i=1;i<n-1;i++) m[i]=d[i-1]*d[i]<=0?0:(d[i-1]+d[i])/2;
  for(let i=0;i<n-1;i++){ if(d[i]===0){m[i]=0;m[i+1]=0;continue} const a=m[i]/d[i], b=m[i+1]/d[i], s=a*a+b*b; if(s>9){const t=3/Math.sqrt(s); m[i]=t*a*d[i]; m[i+1]=t*b*d[i];} }
  for(let v=0;v<256;v++){
    let r; if(v<=x[0]) r=y[0]; else if(v>=x[n-1]) r=y[n-1]; else { let i=0; while(i<n-2&&v>x[i+1]) i++; const h=x[i+1]-x[i], t=(v-x[i])/h, t2=t*t, t3=t2*t;
      r=(2*t3-3*t2+1)*y[i]+(t3-2*t2+t)*h*m[i]+(-2*t3+3*t2)*y[i+1]+(t3-t2)*h*m[i+1]; }
    out[v]=Math.max(0,Math.min(255,Math.round(r)));
  }
  return out;
}

function monotone(pts){
  pts=pts.slice().sort((a,b)=>a[0]-b[0]); const n=pts.length; const out=new Uint8Array(256);
  const x=pts.map(p=>p[0]), y=pts.map(p=>p[1]); const d=[],m=[];
  for(let i=0;i<n-1;i++) d[i]=(y[i+1]-y[i])/Math.max(1e-6,x[i+1]-x[i]);
  m[0]=d[0]; m[n-1]=d[n-2]; for(let i=1;i<n-1;i++) m[i]=d[i-1]*d[i]<=0?0:(d[i-1]+d[i])/2;
  for(let i=0;i<n-1;i++){ if(d[i]===0){m[i]=0;m[i+1]=0;continue} const a=m[i]/d[i], b=m[i+1]/d[i], s=a*a+b*b; if(s>9){const t=3/Math.sqrt(s); m[i]=t*a*d[i]; m[i+1]=t*b*d[i];} }
  for(let v=0;v<256;v++){
    let r; if(v<=x[0]) r=y[0]; else if(v>=x[n-1]) r=y[n-1]; else { let i=0; while(i<n-2&&v>x[i+1]) i++; const h=x[i+1]-x[i], t=(v-x[i])/h, t2=t*t, t3=t2*t;
      r=(2*t3-3*t2+1)*y[i]+(t3-2*t2+t)*h*m[i]+(-2*t3+3*t2)*y[i+1]+(t3-t2)*h*m[i+1]; }
    out[v]=Math.max(0,Math.min(255,Math.round(r)));
  }
  return out;
}
/* half-float conversion for 16-bit RAW data */
const HALF=(()=>{ const t=new Uint16Array(65536), f=new Float32Array(1), u=new Uint32Array(f.buffer);
  for(let i=0;i<65536;i++){ f[0]=i/65535; const x=u[0]; let e=((x>>23)&0xff)-127+15, m=x&0x7fffff, r;
    if(i===0) r=0; else if(e<=0){ if(e<-10) r=0; else { m=(m|0x800000)>>(1-e); r=(m+0x1000)>>13; } } else if(e>=31) r=0x7c00; else r=(e<<10)+((m+0x1000)>>13);
    t[i]=r; } return t; })();
const ONE_H=HALF[65535];

class Engine {
  constructor(canvas){
    const gl=this.gl=canvas.getContext('webgl2',{preserveDrawingBuffer:true,antialias:false,premultipliedAlpha:false});
    if(!gl) throw new Error('WebGL2 not available');
    this.canvas=canvas; this.hf=!!(gl.getExtension('EXT_color_buffer_float')||gl.getExtension('EXT_color_buffer_half_float')); gl.getExtension('OES_texture_float_linear');
    this.maxTex=gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const mk=(t,src)=>{const s=gl.createShader(t);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));return s};
    const p=this.prog=gl.createProgram(); gl.attachShader(p,mk(gl.VERTEX_SHADER,VS)); gl.attachShader(p,mk(gl.FRAGMENT_SHADER,FS)); gl.linkProgram(p);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    gl.useProgram(p); this.u={}; const n=gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);
    for(let i=0;i<n;i++){const a=gl.getActiveUniform(p,i); const nm=a.name.replace('[0]',''); this.u[nm]=gl.getUniformLocation(p,a.name);}
    this.tex=gl.createTexture(); this.crvTex=gl.createTexture(); this.lutTex=gl.createTexture(); this.lutKey=null; this.curveKey=null;
    gl.uniform1i(this.u.img,0); gl.uniform1i(this.u.crv,1); gl.uniform1i(this.u.lut,2);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,this.crvTex);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.activeTexture(gl.TEXTURE0);
  }
  resize(w,h){ this.canvas.width=w; this.canvas.height=h; }
  /* src: ImageBitmap, or {w,h,half:Uint16Array RGBA half floats} (RAW) */
  setImage(src){
    const gl=this.gl; this.isRawSrc=!!src.half; this.w=src.w||src.width; this.h=src.h||src.height;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,this.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false); gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
    if(src.half) gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,this.w,this.h,0,gl.RGBA,gl.HALF_FLOAT,src.half);
    else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,src);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  }
  render(s,lutObj,view){
    const gl=this.gl,u=this.u; const cw=this.canvas.width, ch=this.canvas.height; gl.viewport(0,0,cw,ch); gl.useProgram(this.prog);
    const f=(k,v)=>gl.uniform1f(u[k],v);
    view=view||[1,1,0,0];
    gl.uniform1f(u.rawBase,this.isRawSrc?1:0); gl.uniform1fv(u.bkx,[0,0.075,0.09,0.11,0.13,0.17,0.25,0.40,0.55,0.65,0.75,1]); gl.uniform1fv(u.bky,[0,0,0.034,0.083,0.15,0.25,0.41,0.65,0.81,0.89,0.93,1]);
    gl.uniform4f(u.view,view[0],view[1],view[2],view[3]); gl.uniform2f(u.cvs,cw,ch); f('sharp',s.sharp||0); f('sharpR',s.sharpR||1);
    ['exposure','contrast','highlights','shadows','whites','blacks','temp','tint','vibrance','saturation','clarity','dehaze','vignette','grain','grainSize'].forEach(k=>f(k,s[k]));
    gl.uniform4f(u.split,s.shH,s.shS,s.hiH,s.hiS); gl.uniform4f(u.mg,s.midH,s.midS,s.glH,s.glS); f('bal',s.bal);
    gl.uniform1fv(u.hueB,s.hue); gl.uniform1fv(u.satB,s.sat); gl.uniform1fv(u.lumB,s.lum); gl.uniform2f(u.dim,this.w,this.h);
    const cs=s.curves, isId=a=>a.length===2&&a[0][0]===0&&a[0][1]===0&&a[1][0]===255&&a[1][1]===255;
    const useC=!(isId(cs.m)&&isId(cs.r)&&isId(cs.g)&&isId(cs.b)); gl.uniform1f(u.useCurve,useC?1:0);
    if(useC){ const key=JSON.stringify(cs); if(key!==this.curveKey){ this.curveKey=key; const M=monotone(cs.m),R=monotone(cs.r),G=monotone(cs.g),B=monotone(cs.b); const d=new Uint8Array(256*4);
      for(let i=0;i<256;i++){ d[i*4]=R[M[i]]; d[i*4+1]=G[M[i]]; d[i*4+2]=B[M[i]]; d[i*4+3]=255; }
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,this.crvTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT,1); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,256,1,0,gl.RGBA,gl.UNSIGNED_BYTE,d); gl.activeTexture(gl.TEXTURE0);} }
    const useL=!!lutObj&&s.lutAmt>0; gl.uniform1f(u.useLut,useL?1:0);
    if(useL){ if(this.lutKey!==lutObj.name+lutObj.size){ this.lutKey=lutObj.name+lutObj.size; gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_3D,this.lutTex);
      gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      ['WRAP_S','WRAP_T','WRAP_R'].forEach(w=>gl.texParameteri(gl.TEXTURE_3D,gl['TEXTURE_'+w],gl.CLAMP_TO_EDGE));
      gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
      gl.texImage3D(gl.TEXTURE_3D,0,gl.RGBA8,lutObj.size,lutObj.size,lutObj.size,0,gl.RGBA,gl.UNSIGNED_BYTE,Uint8Array.from(lutObj.data)); gl.activeTexture(gl.TEXTURE0);}
      f('lutAmt',s.lutAmt/100); f('lutN',lutObj.size); }
    gl.drawArrays(gl.TRIANGLES,0,3);
  }
  dispose(){ try{ this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }catch(e){} }
}

/* ---------- app state ---------- */
const S = { photos:[], cur:-1, tab:'presets', presets:[], lutsU:[], active:null, clip:null, eng:null, src:null, before:false, raf:0, curveCh:'m',
  open:{light:true,color:false,effects:false,detail:false}, mixer:'hue', zoom:1, cx:.5, cy:.5, cache:new Map(), dpr:Math.min(2,window.devicePixelRatio||1) };
const EDIT_MAX_8 = 6000, EXPORT_MAX_PX = 16000000;
const RAW_RE=/\.(arw|cr2|cr3|crw|nef|nrw|dng|raf|orf|rw2|pef|srw|3fr|erf|kdc|mrw|raw|iiq|x3f)$/i;
const isRaw = f => RAW_RE.test(f.name);
const cv = $('#cv');

function toast(t,ms=2200){ const e=$('#toast'); e.textContent=t; e.style.opacity=1; clearTimeout(toast.t); toast.t=setTimeout(()=>e.style.opacity=0,ms); }
const cur = () => S.photos[S.cur];
const lutByName = n => S.lutsU.find(l=>l.name===n)||null;
function schedule(){ if(S.raf) return; S.raf=requestAnimationFrame(()=>{ S.raf=0; draw(); }); }

/* view: fit + zoom + pan, device-pixel exact */
function sizeCanvas(){
  const st=$('#stage'); const w=Math.max(2,Math.round(st.clientWidth*S.dpr)), h=Math.max(2,Math.round(st.clientHeight*S.dpr));
  if(cv.width!==w||cv.height!==h){ S.eng&&S.eng.resize(w,h); }
}
function viewParams(){
  const e=S.eng, iw=e.w, ih=e.h, cw=cv.width, ch=cv.height; const fit=Math.min(cw/iw,ch/ih);
  const sc=fit*S.zoom; const sx=cw/(iw*sc), sy=ch/(ih*sc);
  const cl=(c,s)=> s>=1?0.5:Math.max(s/2,Math.min(1-s/2,c));
  S.cx=cl(S.cx,sx); S.cy=cl(S.cy,sy);
  return {v:[sx,sy,S.cx-0.5,S.cy-0.5],sc,fit};
}
function draw(){
  const p=cur(); if(!p||!S.eng||!S.src) return; sizeCanvas();
  const s=S.before?Object.assign(DEF(),{sharp:p.s.sharp,sharpR:p.s.sharpR}):p.s; S.eng.render(s,s.lut?lutByName(s.lut):null,viewParams().v);
  const z=$('#zoomv'); if(z) z.textContent=S.zoom<=1.001?'FIT':Math.round(viewParams().sc/S.dpr*100)+'%';
}

/* ---------- loading ---------- */
let rawLib=null;
async function rawDecode(file,half,progress){
  const mod=await import('./rawlib.js'); const raw=new mod.default();
  try{
    progress&&progress('Reading RAW...'); const buf=new Uint8Array(await file.arrayBuffer());
    await raw.open(buf,{useCameraWb:true,noAutoBright:true,outputBps:16,outputColor:1,userQual:3,halfSize:half,useCameraMatrix:1,highlight:2});
    progress&&progress('Developing RAW...'); const d=await raw.imageData(); if(!d) throw new Error('decode failed');
    return d;
  } finally { raw.dispose(); }
}
function toHalfRGBA(d){
  const n=d.width*d.height, c=d.colors||3, src=d.data, out=new Uint16Array(n*4);
  if(d.bits===8||src instanceof Uint8Array){ for(let i=0,j=0,k=0;i<n;i++,j+=4,k+=c){ out[j]=HALF[src[k]*257]; out[j+1]=HALF[src[k+1]*257]; out[j+2]=HALF[src[k+2]*257]; out[j+3]=ONE_H; } }
  else for(let i=0,j=0,k=0;i<n;i++,j+=4,k+=c){ out[j]=HALF[src[k]]; out[j+1]=HALF[src[k+1]]; out[j+2]=HALF[src[k+2]]; out[j+3]=ONE_H; }
  return {w:d.width,h:d.height,half:out};
}
async function loadEditSource(p){
  if(S.cache.has(p.id)){ const v=S.cache.get(p.id); S.cache.delete(p.id); S.cache.set(p.id,v); return v; }
  let src;
  if(isRaw(p.file)){
    const d=await rawDecode(p.file,true,m=>toast(m,60000)); src=S.eng.hf?toHalfRGBA(d):await (async()=>{ const c=document.createElement('canvas'); c.width=d.width;c.height=d.height; const id=new ImageData(d.width,d.height); for(let i=0,k=0;i<d.width*d.height;i++,k+=d.colors||3){ id.data[i*4]=d.data[k]>>8; id.data[i*4+1]=d.data[k+1]>>8; id.data[i*4+2]=d.data[k+2]>>8; id.data[i*4+3]=255; } c.getContext('2d').putImageData(id,0,0); return await createImageBitmap(c); })();
    toast('RAW ready',1200);
  } else src=await openBitmap(p.file,Math.min(S.eng.maxTex,EDIT_MAX_8));
  S.cache.set(p.id,src); while(S.cache.size>3){ const k=S.cache.keys().next().value; const o=S.cache.get(k); o.close&&o.close(); S.cache.delete(k); }
  return src;
}
async function openBitmap(file,maxEdge){
  let bmp = await createImageBitmap(file,{imageOrientation:'from-image'});
  const long=Math.max(bmp.width,bmp.height);
  let scale = maxEdge ? Math.min(1,maxEdge/long) : Math.min(1,Math.sqrt(EXPORT_MAX_PX/(bmp.width*bmp.height)));
  if(maxEdge && bmp.width*bmp.height>EXPORT_MAX_PX*1.6) scale=Math.min(scale,Math.sqrt(EXPORT_MAX_PX*1.6/(bmp.width*bmp.height)));
  if(scale<1){ const w=Math.round(bmp.width*scale), h=Math.round(bmp.height*scale); const b2=await createImageBitmap(bmp,{resizeWidth:w,resizeHeight:h,resizeQuality:'high'}); bmp.close?.(); bmp=b2; }
  return bmp;
}
const RAW_THUMB='data:image/svg+xml;utf8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="110" height="74"><rect width="110" height="74" fill="#111"/><text x="55" y="42" fill="#efe8d8" font-family="Arial" font-size="14" font-weight="900" text-anchor="middle" letter-spacing="3">RAW</text></svg>');
async function thumbOf(file){
  if(isRaw(file)) return RAW_THUMB;
  const b=await createImageBitmap(file,{imageOrientation:'from-image'}); const sc=220/Math.max(b.width,b.height);
  const c=document.createElement('canvas'); c.width=Math.max(1,Math.round(b.width*sc)); c.height=Math.max(1,Math.round(b.height*sc));
  c.getContext('2d').drawImage(b,0,0,c.width,c.height); b.close?.(); return c.toDataURL('image/jpeg',0.8);
}
async function addPhotos(files){
  files=[...files].filter(f=>f.type.startsWith('image/')||/\.(jpe?g|png|heic|heif|webp|tiff?)$/i.test(f.name)||isRaw(f));
  if(!files.length){ toast('No supported photos found.',3500); return; }
  let first=S.photos.length;
  for(const f of files){ try{ const s=DEF(); if(isRaw(f)){ s.sharp=40; s.sharpR=1; } S.photos.push({id:Math.random().toString(36).slice(2),file:f,thumb:await thumbOf(f),s,hist:[JSON.stringify(s)],hi:0,fresh:isRaw(f)}); }catch(e){ toast('Could not open '+f.name,3500); } }
  renderStrip(); if(S.photos.length>first) select(first);
}
let selTok=0;
async function select(i){
  const tok=++selTok; S.cur=i; const p=cur(); renderStrip(); $('#empty').style.display='none'; S.zoom=1; S.cx=S.cy=.5;
  let src; try{ src=await loadEditSource(p); }catch(e){ toast('Could not open this photo: '+(e.message||'unsupported'),5000); return; }
  if(tok!==selTok) return; S.src=src; sizeCanvas(); S.eng.setImage(src);
  if(p.fresh){ p.fresh=false; autoTone(p,true); }
  $('#info').textContent=`${p.file.name} · ${src.w||src.width}×${src.h||src.height}${isRaw(p.file)?' RAW':''}`; S.active=p.presetId||null; renderPanel(); draw();
  if(p.thumb===RAW_THUMB){ try{ const c=document.createElement('canvas'); c.width=220;c.height=Math.round(220*(S.eng.h/S.eng.w)); const t=document.createElement('canvas'); t.width=c.width; t.height=c.height; const e2=cv.toDataURL('image/jpeg',0.6); const im=new Image(); im.onload=()=>{ c.getContext('2d').drawImage(im,0,0,c.width,c.height); p.thumb=c.toDataURL('image/jpeg',0.7); renderStrip(); }; im.src=e2; }catch(e){} }
}
function renderStrip(){
  const st=$('#strip'); st.innerHTML='';
  S.photos.forEach((p,i)=>{ const im=new Image(); im.src=p.thumb; if(i===S.cur) im.className='on'; im.onclick=()=>select(i); st.appendChild(im); });
}

/* ---------- history ---------- */
function pushHist(){ const p=cur(); if(!p) return; const j=JSON.stringify(p.s); if(p.hist[p.hi]===j) return; p.hist=p.hist.slice(0,p.hi+1); p.hist.push(j); if(p.hist.length>60){p.hist.shift();} p.hi=p.hist.length-1; }
function undo(d){ const p=cur(); if(!p) return; const n=p.hi+d; if(n<0||n>=p.hist.length) return; p.hi=n; p.s=JSON.parse(p.hist[n]); S.active=null; renderPanel(); schedule(); }

/* ---------- auto tone ---------- */
function autoTone(p,quiet){
  const e=S.eng; sizeCanvas(); const keep={sharp:p.s.sharp,sharpR:p.s.sharpR};
  const base=Object.assign(DEF(),keep); const vp=viewParams(); e.render(base,null,vp.v);
  const gl=e.gl, w=cv.width, h=cv.height; const px=new Uint8Array(w*h*4); gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,px);
  const hist=new Uint32Array(256); let n=0; for(let i=0;i<px.length;i+=16){ if(px[i]===10&&px[i+1]===10&&px[i+2]===10) continue; const l=(px[i]*0.2126+px[i+1]*0.7152+px[i+2]*0.0722)|0; hist[l]++; n++; }
  const pct=q=>{ let a=0; for(let i=0;i<256;i++){ a+=hist[i]; if(a>=n*q) return i/255; } return 1; };
  const med=Math.max(0.02,pct(.5)), p02=pct(.02), p98=pct(.98), p995=pct(.995);
  let ex=Math.log2(Math.pow(0.40,2.2)/Math.pow(med,2.2)); ex=Math.max(-1.5,Math.min(2.5,ex*0.85));
  const gain=Math.pow(2,ex/2.2); const hi=Math.min(1,p98*gain);
  Object.assign(p.s,{exposure:+ex.toFixed(2),contrast:p.s.contrast||8,highlights:hi>0.88?-35:-15,shadows:p02*gain<0.1?30:15,whites:p995*gain<0.93?Math.round((0.95-p995*gain)*120):-10,blacks:p02*gain>0.08?-15:-5});
  S.active=null; p.presetId=null; pushHist(); if(!quiet) { renderPanel(); toast('Auto applied'); } draw();
}

/* ---------- panel ---------- */
const TABS=[['presets','PRESETS'],['edit','EDIT'],['profile','PROFILE']];
function renderTabs(){ const t=$('#tabs'); t.innerHTML=''; TABS.forEach(([k,l])=>{ const d=document.createElement('div'); d.textContent=l; if(S.tab===k) d.className='on'; d.onclick=()=>{S.tab=k;renderTabs();renderPanel();}; t.appendChild(d); }); }
function slider(label,key,min,max,step,opts={}){
  const p=cur(); const arr=opts.idx!==undefined; const get=()=>arr?p.s[key][opts.idx]:p.s[key]; const def=opts.def||0;
  const row=document.createElement('div'); row.className='row';
  const fmt=v=>step<1?(+v).toFixed(2):Math.round(v);
  row.innerHTML=`<div class="t"><span>${opts.dot?`<i class="dot" style="background:${opts.dot}"></i>`:''}${label}</span><span>${fmt(get())}</span></div>`;
  const r=document.createElement('input'); r.type='range'; r.min=min; r.max=max; r.step=step; r.value=get();
  const val=row.querySelector('.t span:last-child');
  r.oninput=()=>{ const v=+r.value; if(arr) p.s[key][opts.idx]=v; else p.s[key]=v; val.textContent=fmt(v); S.active=null; p.presetId=null; schedule(); };
  r.onchange=pushHist;
  row.querySelector('.t span').onclick=()=>{ r.value=def; r.oninput(); pushHist(); };
  row.appendChild(r); return row;
}
function h4(t){ const e=document.createElement('h4'); e.textContent=t; return e; }
function btn(t,fn,cls=''){ const b=document.createElement('button'); b.textContent=t; b.className=cls; b.onclick=fn; return b; }
function section(key,title,build){
  const wrap=document.createElement('div'); wrap.className='sec'; const hd=document.createElement('div'); hd.className='sech'; hd.innerHTML=`<span>${title}</span><span>${S.open[key]?'−':'+'}</span>`;
  hd.onclick=()=>{ S.open[key]=!S.open[key]; renderPanel(); }; wrap.append(hd);
  if(S.open[key]){ const c=document.createElement('div'); c.className='secb'; build(c); wrap.append(c); } return wrap;
}

function renderPanel(){
  const b=$('#body'); const keep=b.scrollTop; b.innerHTML=''; const p=cur();
  if(S.tab==='presets'){
    if(p){ const hs=document.createElement('div'); hs.className='hs';
      hs.append(btn('Copy',()=>{S.clip=clone(p.s);toast('Settings copied')},'dim'),
        btn('Paste',()=>{ if(!S.clip) return toast('Nothing copied yet'); p.s=clone(S.clip); pushHist(); renderPanel(); schedule(); },'dim'),
        btn('Sync all',()=>{ S.photos.forEach(q=>{q.s=clone(p.s)}); toast('Applied to all '+S.photos.length+' photos'); },'dim'),
        btn('Reset',()=>{ const k={sharp:p.s.sharp,sharpR:p.s.sharpR}; p.s=Object.assign(DEF(),k); S.active=null; p.presetId=null; pushHist(); renderPanel(); schedule(); },'dim'),
        btn('Save as preset',saveCurrent,'dim')); b.appendChild(hs); }
    const groups={}; S.presets.forEach(x=>(groups[x.group]=groups[x.group]||[]).push(x));
    Object.keys(groups).forEach(g=>{ b.appendChild(h4(g.toUpperCase()));
      groups[g].forEach(x=>{ const d=document.createElement('div'); d.className='pre'+(S.active===x.id?' on':''); d.innerHTML=`<span>${x.name.replace(/^TY (Cine Photo )?/,'')}</span><i>${x.user?'MINE':''}</i>`;
        d.onclick=()=>applyPreset(x); b.appendChild(d); }); });
    if(!S.presets.length){ const d=document.createElement('div'); d.style.cssText='color:#777;padding:20px 0;font-size:12px'; d.textContent='No presets yet. Tap IMPORT PRESETS and pick .xmp, .cube or a .zip of them.'; b.appendChild(d); }
    b.scrollTop=keep; return;
  }
  if(!p){ const d=document.createElement('div'); d.style.cssText='color:#777;padding:30px 0;font-size:12px'; d.textContent='Open a photo first.'; b.appendChild(d); return; }
  if(S.tab==='edit'){
    const top=document.createElement('div'); top.className='hs'; top.append(btn('Auto',()=>autoTone(p),'solid'),btn('Profile: '+(p.s.lut||'None')+'  ›',()=>{S.tab='profile';renderTabs();renderPanel();},'dim')); b.append(top);
    b.append(section('light','LIGHT',c=>{ c.append(slider('Exposure','exposure',-5,5,0.05),slider('Contrast','contrast',-100,100,1),slider('Highlights','highlights',-100,100,1),slider('Shadows','shadows',-100,100,1),slider('Whites','whites',-100,100,1),slider('Blacks','blacks',-100,100,1)); c.append(h4('TONE CURVE')); renderCurve(c); }));
    b.append(section('color','COLOR',c=>{ c.append(slider('Temp','temp',-100,100,1),slider('Tint','tint',-100,100,1),slider('Vibrance','vibrance',-100,100,1),slider('Saturation','saturation',-100,100,1));
      c.append(h4('MIXER')); const hs=document.createElement('div'); hs.className='hs'; [['hue','HUE'],['sat','SAT'],['lum','LUM']].forEach(([k,l])=>{ const x=btn(l,()=>{S.mixer=k;renderPanel();},'dim'); if(S.mixer===k) x.classList.add('on'); hs.append(x); }); c.append(hs);
      BANDS.forEach((n,i)=>c.append(slider(n,S.mixer,-100,100,1,{idx:i,dot:BAND_COL[i]})));
      c.append(h4('COLOR GRADING · SHADOWS'),slider('Hue','shH',0,360,1),slider('Saturation','shS',0,100,1),h4('MIDTONES'),slider('Hue','midH',0,360,1),slider('Saturation','midS',0,100,1),h4('HIGHLIGHTS'),slider('Hue','hiH',0,360,1),slider('Saturation','hiS',0,100,1),h4('GLOBAL'),slider('Hue','glH',0,360,1),slider('Saturation','glS',0,100,1),slider('Balance','bal',-100,100,1)); }));
    b.append(section('effects','EFFECTS',c=>{ c.append(slider('Clarity','clarity',-100,100,1),slider('Dehaze','dehaze',-100,100,1),slider('Vignette','vignette',-100,100,1),slider('Grain','grain',0,100,1),slider('Grain size','grainSize',5,100,1,{def:25})); }));
    b.append(section('detail','DETAIL',c=>{ c.append(slider('Sharpening','sharp',0,150,1,{def:isRaw(p.file)?40:0}),slider('Sharpen radius','sharpR',0.5,3,0.1,{def:1})); }));
  } else if(S.tab==='profile'){
    b.append(h4('PROFILES / LUTs (.cube)'));
    const none=document.createElement('div'); none.className='pre'+(!p.s.lut?' on':''); none.innerHTML='<span>None</span>'; none.onclick=()=>{p.s.lut=null;pushHist();renderPanel();schedule();}; b.append(none);
    S.lutsU.forEach(l=>{ const d=document.createElement('div'); d.className='pre'+(p.s.lut===l.name?' on':''); d.innerHTML=`<span>${l.name}</span><i>${l.size}³</i>`; d.onclick=()=>{p.s.lut=l.name;pushHist();renderPanel();schedule();}; b.append(d); });
    if(!S.lutsU.length){ const d=document.createElement('div'); d.style.cssText='color:#777;padding:14px 0;font-size:12px'; d.textContent='Import .cube files with IMPORT PRESETS. They are saved in the app.'; b.append(d); }
    b.append(slider('Amount','lutAmt',0,100,1,{def:100}));
  }
  b.scrollTop=keep;
}

/* ---------- curve editor ---------- */
function renderCurve(b){
  const p=cur(); const hs=document.createElement('div'); hs.className='hs';
  [['m','RGB'],['r','R'],['g','G'],['b','B']].forEach(([k,l])=>{ const x=btn(l,()=>{S.curveCh=k;renderPanel();},'dim'); if(S.curveCh===k) x.classList.add('on'); hs.append(x); });
  hs.append(btn('Reset',()=>{p.s.curves[S.curveCh]=ident();pushHist();renderPanel();schedule();},'dim')); b.append(hs);
  const c=document.createElement('canvas'); c.id='curve'; const sz=Math.min(310,$('#body').clientWidth-60)||280; c.width=c.height=sz*2; c.style.width=c.style.height=sz+'px'; b.append(c);
  const hint=document.createElement('div'); hint.style.cssText='color:#666;font-size:11px;margin-top:8px;line-height:1.5'; hint.textContent='Drag to bend. Tap empty space to add a point. Double-tap a point to remove it.'; b.append(hint);
  const ctx=c.getContext('2d'), W=c.width, col={m:'#efe8d8',r:'#e5483e',g:'#4cb85a',b:'#3f7be8'}[S.curveCh];
  const pts=()=>p.s.curves[S.curveCh];
  const X=v=>v/255*(W-24)+12, Y=v=>W-12-v/255*(W-24);
  const paint=()=>{ ctx.fillStyle='#0b0b0b'; ctx.fillRect(0,0,W,W); ctx.strokeStyle='#222'; ctx.lineWidth=1; for(let i=1;i<4;i++){ctx.beginPath();ctx.moveTo(X(i*64),Y(0));ctx.lineTo(X(i*64),Y(255));ctx.moveTo(X(0),Y(i*64));ctx.lineTo(X(255),Y(i*64));ctx.stroke();}
    ctx.strokeStyle='#333';ctx.beginPath();ctx.moveTo(X(0),Y(0));ctx.lineTo(X(255),Y(255));ctx.stroke();
    const t=monotone(pts()); ctx.strokeStyle=col; ctx.lineWidth=3; ctx.beginPath(); for(let i=0;i<256;i++){ i?ctx.lineTo(X(i),Y(t[i])):ctx.moveTo(X(i),Y(t[i])); } ctx.stroke();
    ctx.fillStyle=col; pts().forEach(q=>{ctx.beginPath();ctx.arc(X(q[0]),Y(q[1]),11,0,7);ctx.fill();}); };
  paint(); let drag=-1, lastTap=0, lastIdx=-1;
  const pos=e=>{ const r=c.getBoundingClientRect(); const k=W/r.width; return [Math.max(0,Math.min(255,((e.clientX-r.left)*k-12)/(W-24)*255)), Math.max(0,Math.min(255,(W-12-(e.clientY-r.top)*k)/(W-24)*255))]; };
  c.onpointerdown=e=>{ c.setPointerCapture(e.pointerId); const [x,y]=pos(e); const a=pts(); let best=-1,bd=1e9; a.forEach((q,i)=>{const d=Math.hypot(q[0]-x,q[1]-y); if(d<bd){bd=d;best=i;}});
    const now=Date.now();
    if(bd<22){ if(best===lastIdx && now-lastTap<350 && best>0 && best<a.length-1){ a.splice(best,1); drag=-1; paint(); schedule(); pushHist(); lastIdx=-1; return; } drag=best; lastIdx=best; lastTap=now; }
    else { a.push([Math.round(x),Math.round(y)]); a.sort((m,n)=>m[0]-n[0]); drag=a.findIndex(q=>q[0]===Math.round(x)&&q[1]===Math.round(y)); lastIdx=drag; lastTap=now; paint(); schedule(); } };
  c.onpointermove=e=>{ if(drag<0) return; const a=pts(); let [x,y]=pos(e); const lo=drag>0?a[drag-1][0]+1:0, hi=drag<a.length-1?a[drag+1][0]-1:255;
    if(drag===0) x=Math.min(x,hi); else if(drag===a.length-1) x=Math.max(x,lo); else x=Math.max(lo,Math.min(hi,x)); a[drag]=[Math.round(x),Math.round(y)]; S.active=null; p.presetId=null; paint(); schedule(); };
  c.onpointerup=c.onpointercancel=()=>{ if(drag>=0) pushHist(); drag=-1; };
}

/* ---------- presets ---------- */
function applyPreset(x){
  const p=cur(); if(!p){ toast('Open a photo first'); return; }
  const d=DEF(), skip=['lut','lutAmt','sharp','sharpR'];
  const keys=Object.keys(d).filter(k=>!skip.includes(k)&&JSON.stringify(x.settings[k])!==JSON.stringify(d[k]));
  (p.presetKeys||[]).forEach(k=>{ p.s[k]=clone(d[k]); });          // clear what the previous preset set
  keys.forEach(k=>{ p.s[k]=clone(x.settings[k]); });               // set only what this preset sets, keep your exposure/tone work
  if(x.settings.lut){ p.s.lut=x.settings.lut; p.s.lutAmt=x.settings.lutAmt; }
  p.presetKeys=keys; S.active=x.id; p.presetId=x.id; pushHist(); renderPanel(); schedule();
}
async function saveCurrent(){
  const p=cur(); const name=prompt('Name this preset'); if(!name) return;
  const x={id:'u'+Date.now(),name,group:'My Presets',user:true,settings:clone(p.s)}; S.presets.push(x); await persist(); renderPanel(); toast('Saved: '+name);
}
async function persist(){ await DB.set('presets',S.presets.filter(x=>x.user)); await DB.set('luts',S.lutsU); }
async function importFiles(files){
  let np=0,nl=0,bad=0; const items=[];
  for(const f of files){
    if(/\.zip$/i.test(f.name)||f.type==='application/zip'){ try{ (await readZip(await f.arrayBuffer())).forEach(e=>items.push(e)); }catch(e){ bad++; } }
    else if(/\.(xmp|cube|lrtemplate)$/i.test(f.name)) items.push({name:f.name,text:await f.text()});
    else bad++;
  }
  for(const it of items){
    if(/\.cube$/i.test(it.name)){ const l=parseCube(it.text,it.name); if(l){ S.lutsU=S.lutsU.filter(x=>x.name!==l.name); S.lutsU.push(l); nl++; } else bad++; }
    else { const x=parseXMP(it.text,it.name); if(x){ x.user=true; S.presets=S.presets.filter(q=>!(q.user&&q.name===x.name&&q.group===x.group)); S.presets.push(x); np++; } else bad++; }
  }
  await persist(); renderPanel();
  toast(`Imported ${np} presets, ${nl} LUTs`+(bad?` · ${bad} skipped`:''),3500);
}

/* ---------- export ---------- */
function exportDialog(){
  if(!S.photos.length) return toast('Open a photo first');
  const m=document.createElement('div'); m.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.88);z-index:7;display:flex;align-items:center;justify-content:center';
  m.innerHTML=`<div style="background:#000;border:1px solid #efe8d8;padding:22px;width:min(380px,90vw)"><div style="font-weight:900;letter-spacing:.2em;font-size:13px;margin-bottom:14px">EXPORT</div>
  <div class="row"><div class="t"><span>Quality</span><span id="qv">95</span></div><input id="q" type="range" min="60" max="100" value="95"></div>
  <div class="row"><div class="t"><span>Long edge (px)</span><span id="lv">Max</span></div><input id="l" type="range" min="1000" max="8000" step="500" value="8000"></div>
  <div class="hs" style="margin-top:14px"><button id="xCur" class="solid">This photo</button><button id="xAll" class="dim">All (${S.photos.length})</button><button id="xCancel" class="dim">Cancel</button></div><div id="xs" style="color:#888;font-size:11px;margin-top:10px;min-height:16px"></div></div>`;
  document.body.append(m);
  const q=m.querySelector('#q'),l=m.querySelector('#l'); q.oninput=()=>m.querySelector('#qv').textContent=q.value; l.oninput=()=>m.querySelector('#lv').textContent=l.value==8000?'Max':l.value;
  m.querySelector('#xCancel').onclick=()=>m.remove();
  const go=async list=>{ const xs=m.querySelector('#xs'); const files=[];
    for(let i=0;i<list.length;i++){ xs.textContent=`Rendering ${i+1} of ${list.length}...`; try{ files.push(await renderExport(list[i],+q.value/100,l.value==8000?0:+l.value)); }catch(e){ xs.textContent='Failed: '+(e.message||e); return; } }
    xs.innerHTML=''; const done=btn(`Save / Share (${files.length})`,async()=>{ try{ if(navigator.canShare&&navigator.canShare({files})) await navigator.share({files}); else throw 0; }catch(e){ if(e&&e.name==='AbortError') return; files.forEach(f=>{const a=document.createElement('a');a.href=URL.createObjectURL(f);a.download=f.name;a.click();}); } },'solid'); xs.append(done); };
  m.querySelector('#xCur').onclick=()=>go([cur()]); m.querySelector('#xAll').onclick=()=>go(S.photos.slice());
}
async function renderExport(p,quality,maxEdge){
  const c=document.createElement('canvas'); const eng=new Engine(c); let src;
  try{
    if(isRaw(p.file)){ let d=await rawDecode(p.file,false); if(d.width*d.height>40e6){ d=await rawDecode(p.file,true); } src=eng.hf?toHalfRGBA(d):null; if(!src) throw new Error('This device cannot export RAW at full quality (no float textures)'); d=null; }
    else src=await openBitmap(p.file,0);
    const w=src.w||src.width, h=src.h||src.height; let sc=Math.min(1,Math.sqrt(EXPORT_MAX_PX/(w*h))); if(maxEdge) sc=Math.min(sc,maxEdge/Math.max(w,h));
    eng.setImage(src); eng.resize(Math.max(1,Math.round(w*sc)),Math.max(1,Math.round(h*sc))); eng.render(p.s,p.s.lut?lutByName(p.s.lut):null,[1,1,0,0]);
    const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',quality)); if(!blob) throw new Error('image too large for this device, lower the long edge');
    return new File([blob],p.file.name.replace(/\.\w+$/,'')+'-TY.jpg',{type:'image/jpeg'}); }
  finally{ eng.dispose(); src&&src.close&&src.close(); }
}

/* ---------- gestures: pan, pinch, double-tap zoom ---------- */
function gestures(){
  const ptrs=new Map(); let last=null, lastTap=0, moved=false;
  const zoomTo=(z,fx,fy)=>{ if(!S.src) return; const vp=viewParams(); const maxZ=Math.max(1,4*S.dpr/vp.fit); z=Math.max(1,Math.min(maxZ,z)); S.zoom=z; if(z===1){S.cx=S.cy=.5;} draw(); };
  cv.addEventListener('pointerdown',e=>{ cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId,[e.clientX,e.clientY]); moved=false; last=null; });
  cv.addEventListener('pointermove',e=>{ if(!ptrs.has(e.pointerId)||!S.src) return; const prev=ptrs.get(e.pointerId); const cur_=[e.clientX,e.clientY]; ptrs.set(e.pointerId,cur_);
    const vp=viewParams();
    if(ptrs.size===2){ const [a,b]=[...ptrs.values()]; const d=Math.hypot(a[0]-b[0],a[1]-b[1]); if(last&&last.d){ zoomTo(S.zoom*d/last.d); } last={d}; moved=true; }
    else if(ptrs.size===1 && S.zoom>1){ const dx=(cur_[0]-prev[0])*S.dpr, dy=(cur_[1]-prev[1])*S.dpr; if(Math.abs(dx)+Math.abs(dy)>0) moved=true; S.cx-=dx/(S.eng.w*vp.sc); S.cy-=dy/(S.eng.h*vp.sc); draw(); }
  });
  const up=e=>{ const had=ptrs.has(e.pointerId); ptrs.delete(e.pointerId); if(!had) return; if(ptrs.size===0 && !moved && S.src){ const now=Date.now(); if(now-lastTap<320){ const vp=viewParams(); if(S.zoom>1.01) zoomTo(1); else { const r=cv.getBoundingClientRect(); const fx=(e.clientX-r.left)/r.width, fy=(e.clientY-r.top)/r.height; const z=1/vp.fit/ (1) ; const sx0=vp.v[0], sy0=vp.v[1]; S.cx=Math.max(0,Math.min(1,0.5+(fx-0.5)*sx0+vp.v[2])); S.cy=Math.max(0,Math.min(1,0.5+(fy-0.5)*sy0+vp.v[3])); zoomTo(z); } lastTap=0; } else lastTap=now; } last=null; };
  cv.addEventListener('pointerup',up); cv.addEventListener('pointercancel',up);
  $('#zoomv').onclick=()=>{ if(S.zoom>1.01) zoomTo(1); else if(S.src){ const vp=viewParams(); zoomTo(1/vp.fit); } };
}

/* ---------- boot ---------- */
async function boot(){
  try{ S.eng=new Engine(cv); }catch(e){ toast('This browser does not support WebGL2: '+e.message,8000); }
  await DB.open();
  try{ const base=await (await fetch('presets.json')).json(); S.presets=base.map(b=>parseXMP(b.xmp,b.file)).filter(Boolean).map((x,i)=>{x.id='b'+i;x.user=false;return x}); }catch(e){}
  const up=await DB.get('presets'); if(up) S.presets.push(...up); S.lutsU=(await DB.get('luts'))||[];
  renderTabs(); renderPanel(); gestures();
  $('#fPhotos').onchange=e=>{ addPhotos(e.target.files); e.target.value=''; };
  $('#fPresets').onchange=e=>{ importFiles([...e.target.files]); e.target.value=''; };
  $('#bExport').onclick=exportDialog; $('#bUndo').onclick=()=>undo(-1); $('#bRedo').onclick=()=>undo(1);
  const ba=$('#ba'); const on=e=>{e.preventDefault();S.before=true;draw();}, off=()=>{S.before=false;draw();};
  ba.addEventListener('pointerdown',on); ba.addEventListener('pointerup',off); ba.addEventListener('pointerleave',off); ba.addEventListener('pointercancel',off);
  document.addEventListener('contextmenu',e=>e.preventDefault());
  new ResizeObserver(()=>{ sizeCanvas(); draw(); }).observe($('#stage')); sizeCanvas();
  if('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(()=>{});
  setTimeout(()=>{ const s=$('#splash'); s.style.opacity=0; setTimeout(()=>s.remove(),500); },1400);
  window.__TY={S,parseXMP,parseCube,addPhotos,select,applyPreset,autoTone,rawDecode};
}
boot();
