// SDF description of the Madrid portal + the woman, and the capture shader that
// ray-marches it from several orthographic views into point clouds
// (position / normal / albedo / AO / baked sun shadow / skin weights).

export const NSEG = 120;

const COMMON = /* glsl */ `
#define PI 3.14159265
float hash13(vec3 p3){ p3=fract(p3*.1031); p3+=dot(p3,p3.zyx+31.32); return fract((p3.x+p3.y)*p3.z); }
float hash12(vec2 p){ vec3 p3=fract(vec3(p.xyx)*.1031); p3+=dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
float vnoise(vec3 p){ vec3 i=floor(p); vec3 f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(mix(hash13(i),hash13(i+vec3(1,0,0)),f.x),mix(hash13(i+vec3(0,1,0)),hash13(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash13(i+vec3(0,0,1)),hash13(i+vec3(1,0,1)),f.x),mix(hash13(i+vec3(0,1,1)),hash13(i+vec3(1,1,1)),f.x),f.y),f.z); }
float fbm(vec3 p){ float a=.5,s=0.; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=p*2.03+vec3(1.7,9.2,3.1); a*=.5; } return s/.9375; }

float sdBox(vec3 p, vec3 b){ vec3 q=abs(p)-b; return length(max(q,0.))+min(max(q.x,max(q.y,q.z)),0.); }
float sdBox2(vec2 p, vec2 b){ vec2 q=abs(p)-b; return length(max(q,0.))+min(max(q.x,q.y),0.); }
float sdBB(vec3 p, vec3 lo, vec3 hi){ return sdBox(p-(lo+hi)*.5,(hi-lo)*.5); }
float sdRBB(vec3 p, vec3 lo, vec3 hi, float r){ return sdBox(p-(lo+hi)*.5,(hi-lo)*.5-r)-r; }
float sdRoundBox2(vec2 p, vec2 b, vec4 r){ r.xy=(p.x>0.)?r.xy:r.zw; r.x=(p.y>0.)?r.x:r.y; vec2 q=abs(p)-b+r.x; return min(max(q.x,q.y),0.)+length(max(q,0.))-r.x; }
float sdCap(vec3 p, vec3 a, vec3 b, float r){ vec3 pa=p-a, ba=b-a; float h=clamp(dot(pa,ba)/dot(ba,ba),0.,1.); return length(pa-ba*h)-r; }
float sdTaper(vec3 p, vec3 a, vec3 b, float ra, float rb){ vec3 pa=p-a, ba=b-a; float h=clamp(dot(pa,ba)/dot(ba,ba),0.,1.); return length(pa-ba*h)-mix(ra,rb,h); }
float sdRoundCone(vec3 p, vec3 a, vec3 b, float r1, float r2){
  vec3 ba=b-a; float l2=dot(ba,ba); float rr=r1-r2; float a2=l2-rr*rr; float il2=1./l2;
  vec3 pa=p-a; float y=dot(pa,ba); float z=y-l2; vec3 xv=pa*l2-ba*y; float x2=dot(xv,xv);
  float y2=y*y*l2; float z2=z*z*l2; float k=sign(rr)*rr*rr*x2;
  if(sign(z)*a2*z2>k) return sqrt(x2+z2)*il2-r2;
  if(sign(y)*a2*y2<k) return sqrt(x2+y2)*il2-r1;
  return (sqrt(x2*a2*il2)+y*rr)*il2-r1; }
float sdEll(vec3 p, vec3 r){ float k0=length(p/r); float k1=length(p/(r*r)); return k0*(k0-1.)/max(k1,1e-6); }
float sdSeg2(vec2 p, vec2 a, vec2 b){ vec2 pa=p-a, ba=b-a; float h=clamp(dot(pa,ba)/dot(ba,ba),0.,1.); return length(pa-ba*h); }
float sdArc(vec2 p, vec2 c, float r, float a0, float a1){
  vec2 q=p-c; float a=atan(q.y,q.x); float am=a0+mod(a-a0,2.*PI);
  if(am<=a1) return abs(length(q)-r);
  return min(length(q-r*vec2(cos(a0),sin(a0))), length(q-r*vec2(cos(a1),sin(a1)))); }
float smin(float a, float b, float k){ float h=max(k-abs(a-b),0.)/k; return min(a,b)-h*h*k*.25; }
vec2 opU(vec2 a, vec2 b){ return b.x<a.x?b:a; }

#define M_STUCCO 1.
#define M_WHITE 2.
#define M_MARBLE 3.
#define M_GRANITE 4.
#define M_PLINTH 5.
#define M_DOOR 6.
#define M_BRASS 7.
#define M_GLASS 8.
#define M_IRON 9.
#define M_LOUVER 10.
#define M_ROLL 11.
#define M_SIGN 12.
#define M_DARKMETAL 13.
#define M_PAVE 14.
#define M_CURB 15.
#define M_ASPHALT 16.
#define M_BARK 17.
#define M_STAKE 18.
#define M_RUBBER 19.
#define M_AWNING 20.
#define M_SECTION 21.
#define M_SOIL 22.
#define M_WFRAME 23.
#define M_WGLASS 24.
#define M_METAL 25.
#define M_EXT 26.
#define M_CABLE 27.
#define M_FRENCH 28.
#define M_SKIN 30.
#define M_HAIR 31.
#define M_JACKET 32.
#define M_TOP 33.
#define M_SKIRT 34.
#define M_BOOT 35.
#define M_CIG 36.
#define M_FACE 39.
#define M_LAMP 41.
#define M_GOLD 42.
#define M_VELVET 43.
#define M_SILVER 44.
#define M_BAG 45.
`;

// ------------------------------------------------------------------ facade
const FACADE = /* glsl */ `
uniform vec4 uSegA[${NSEG}];
uniform vec4 uSegB[${NSEG}];
uniform int uSegN;
uniform vec3 uTreeLo, uTreeHi;

const float WLX=-1.74, WRX=1.75, WHW=0.70, WY0=5.97, WY1=8.35, WAR=0.62;
float winD(vec2 q){
  float b=sdBox2(q-vec2(0.,(WY0+WY1)*.5), vec2(WHW,(WY1-WY0)*.5));
  vec2 e=(q-vec2(0.,WY1))/vec2(WHW,WAR); float el=(length(e)-1.)*min(WHW,WAR);
  return min(b, el); }
float winNear(float x, float y){ return min(winD(vec2(x-WLX,y)), winD(vec2(x-WRX,y))); }

float pierEdge(float x){
  if(x>-2.17&&x<-1.47) return min(x+2.17,-1.47-x);
  if(x>1.47&&x<2.1) return min(x-1.47,2.1-x);
  if(x>3.55&&x<3.98) return min(x-3.55,3.98-x);
  return -1.; }
// convex "pillow" rustication profile, finite slope at the joint
float pillow(float dj, float r, float D){ float t=clamp(dj/r,0.,1.); return -D*(1.-sin(t*PI*.5)); }
const float GJ[5]=float[5](1.97,2.63,3.30,3.98,4.66);
const float UJ[5]=float[5](6.45,7.27,8.08,8.88,9.62);
float relief(float x, float y){
  if(y<4.95){
    float pe=pierEdge(x); if(pe<0.) return 0.;
    if(y<1.97) return 0.014;
    float dj=pe; for(int i=0;i<5;i++) dj=min(dj,abs(y-GJ[i])); dj=min(dj,4.94-y);
    return pillow(dj,0.065,0.05);
  }
  if(y>5.98 && y<10.12){
    float w=winNear(x,y); if(w<0.) return 0.;
    if(w<0.145) return 0.024*smoothstep(0.,0.03,w)*smoothstep(0.145,0.12,w)+0.0;
    float dj=w-0.145; for(int i=0;i<5;i++) dj=min(dj,abs(y-UJ[i])); dj=min(dj,10.12-y);
    return pillow(dj,0.08,0.055);
  }
  return 0.; }

float slot2(vec2 q, float cx, float hw){
  float b=sdBox2(q-vec2(cx,(1.05+3.3-hw)*.5), vec2(hw,(3.3-hw-1.05)*.5));
  return min(b, length(q-vec2(cx,3.3-hw))-hw); }
const float SLOTX[6]=float[6](-0.84,-0.52,0.0,0.26,0.52,0.78);
const float SLOTW[6]=float[6](0.11,0.11,0.088,0.088,0.088,0.088);
float doorGlass2(vec2 q){
  float tg=sdRoundBox2(q-vec2(0.,4.07), vec2(1.0,0.43), vec4(0.1,0.,0.1,0.));
  float sl=1e5; for(int i=0;i<6;i++) sl=min(sl,slot2(q,SLOTX[i],SLOTW[i]));
  return min(tg,sl); }

vec2 door(vec3 p){
  float bb=sdBB(p,vec3(-1.12,0.,-0.42),vec3(1.12,4.58,-0.16)); if(bb>0.03) return vec2(bb,M_DOOR);
  float slab=sdBB(p,vec3(-1.1,0.06,-0.40),vec3(1.1,4.55,-0.25));
  float g2=doorGlass2(p.xy);
  slab=max(slab,-max(g2,-(p.z+0.29)));
  float kp=min(sdBox2(p.xy-vec2(-0.62,0.52),vec2(0.40,0.27)), sdBox2(p.xy-vec2(0.47,0.52),vec2(0.49,0.27)));
  slab=max(slab,-max(kp,-(p.z+0.265)));
  slab=max(slab,-max(max(abs(p.x+0.14)-0.005,p.y-3.47),-(p.z+0.272)));
  slab=min(slab, sdBB(p,vec3(-1.1,3.47,-0.4),vec3(1.1,3.63,-0.235)));
  vec2 r=vec2(slab, (g2<0.002&&p.z<-0.284)?M_GLASS:M_DOOR);
  float br=1e5, bars=1e5;
  for(int i=0;i<6;i++){
    float cx=SLOTX[i];
    bars=min(bars, sdCap(p,vec3(cx,1.05,-0.276),vec3(cx,3.28,-0.276),0.011));
    float off=(i==1||i==3||i==5)?0.35:0.;
    for(int k=0;k<3;k++){ vec3 c=p-vec3(cx,1.45+0.7*float(k)+off,-0.276); vec2 d=abs(vec2(length(c.xz),c.y))-vec2(0.021,0.016); br=min(br,min(max(d.x,d.y),0.)+length(max(d,0.))); }
  }
  vec3 rc=p-vec3(0.,4.12,-0.287);
  br=min(br, length(vec2(length(rc.xy)-0.16,rc.z))-0.011);
  for(int i=0;i<7;i++){ float sx=-1.0+0.32*float(i); br=min(br, length(p-vec3(sx,3.55,-0.232))-0.014); }
  br=min(br, length(p-vec3(-0.95,4.47,-0.25))-0.014); br=min(br, length(p-vec3(0.95,4.47,-0.25))-0.014);
  br=min(br, sdCap(p,vec3(-0.24,1.95,-0.195),vec3(-0.24,2.55,-0.195),0.013));
  br=min(br, length(p-vec3(-0.24,1.95,-0.195))-0.022); br=min(br, length(p-vec3(-0.24,2.55,-0.195))-0.022);
  br=min(br, sdCap(p,vec3(-0.24,2.02,-0.195),vec3(-0.24,2.02,-0.25),0.008)); br=min(br, sdCap(p,vec3(-0.24,2.48,-0.195),vec3(-0.24,2.48,-0.25),0.008));
  float kf=min(abs(sdBox2(p.xy-vec2(-0.62,0.52),vec2(0.33,0.2)))-0.009, abs(sdBox2(p.xy-vec2(0.47,0.52),vec2(0.42,0.2)))-0.009);
  br=min(br, max(kf, abs(p.z+0.262)-0.006));
  r=opU(r, vec2(bars,M_IRON));
  return opU(r, vec2(br,M_BRASS)); }

float friezeRelief(float x, float y){
  float h=0.;
  if(y>5.47) h-=0.012*smoothstep(0.35,0.6,abs(fract(x/0.055)-0.5)*2.);
  float ax=abs(x+0.03);
  float ph=(ax-0.2)/0.69;
  float yc=5.34-0.12*sin(PI*fract(ph));
  float g=smoothstep(0.085,0.0,abs(y-yc))*step(0.18,ax)*step(ax,1.58);
  float drop=smoothstep(0.05,0.,abs(fract(ph+0.5)-0.5)*0.69)*smoothstep(5.08,5.2,y)*step(y,5.36)*step(0.3,ax)*step(ax,1.58);
  float roses=vnoise(vec3(x*30.,y*30.,1.3));
  h+=max(g,drop*0.8)*(0.022+0.032*roses);
  float c=length(vec2(x+0.03,y-5.27)/vec2(0.15,0.24));
  h=max(h, 0.065*max(1.-c*c,0.)+0.012*vnoise(vec3(x*40.,y*40.,4.))*step(c,1.));
  return h; }

float ancon(vec3 q){
  float t=smoothstep(4.82,5.55,q.y);
  float zf=0.1+0.08*t;
  float body=max(max(abs(q.x)-0.13,q.z-zf),max(-q.z-0.05,max(4.84-q.y,q.y-5.6)));
  body=max(body,-max(abs(abs(q.x)-0.06)-0.012, -(q.z-zf+0.012)));
  float tip=sdEll(q-vec3(0.,4.84,0.08),vec3(0.07,0.1,0.06));
  float face=sdEll(q-vec3(0.,5.28,zf),vec3(0.07,0.11,0.045));
  float vol=length(vec2(length(vec2(q.y-5.5,q.z-0.16))-0.05,abs(q.x)-0.09))-0.03;
  float d=smin(body,tip,0.04); d=smin(d,face,0.02); d=smin(d,vol,0.02);
  return d-0.008*vnoise(q*35.); }

vec2 entab(vec3 p){
  float bb=sdBB(p,vec3(-2.25,4.6,-0.06),vec3(2.2,5.85,0.36)); if(bb>0.05) return vec2(bb,M_WHITE);
  float fr=max(sdBB(p,vec3(-1.66,4.93,-0.1),vec3(1.6,5.6,0.32)), p.z-(0.1+friezeRelief(p.x,p.y)));
  vec3 q=p; q.x-=(p.x<0.)?-1.81:1.75;
  float d=min(fr, ancon(q));
  d=min(d, sdRBB(p,vec3(-2.04,5.6,-0.05),vec3(1.99,5.66,0.17),0.01));
  d=min(d, sdRBB(p,vec3(-2.08,5.655,-0.05),vec3(2.03,5.725,0.21),0.025));
  d=min(d, sdRBB(p,vec3(-2.12,5.72,-0.05),vec3(2.07,5.78,0.235),0.012));
  return vec2(d,M_WHITE); }

float ironD(vec2 uv){
  float u=abs(uv.x), v=uv.y; float d=1e5;
  d=min(d, sdBox2(vec2(u,v-1.245),vec2(1.13,0.02)));
  d=min(d, sdBox2(vec2(u,v-1.085),vec2(1.08,0.009)));
  d=min(d, sdBox2(vec2(u,v-0.04),vec2(1.11,0.014)));
  d=min(d, sdBox2(vec2(u,v-0.13),vec2(1.08,0.008)));
  if(u<0.84){ float cu=(floor(u/0.14)+0.5)*0.14; d=min(d, abs(length(vec2(u-cu,v-1.165))-0.048)-0.007); }
  for(int k=0;k<2;k++){
    float pu=(k==0)?1.085:0.86;
    d=min(d, sdBox2(vec2(u-pu,v-0.6),vec2(0.008,0.6)));
    if(v>0.15&&v<1.07){ float vv=mod(v-0.15,0.092)-0.046; d=min(d,(length(vec2((u-pu)/0.026,vv/0.042))-1.)*0.026); }
  }
  if(u>0.86&&u<1.085){ d=min(d, abs(length(vec2(u-0.9725,v-0.6))-0.07)-0.007); d=min(d, sdBox2(vec2(u-0.9725,v-0.6),vec2(0.006,0.45))); }
  vec2 c=vec2(uv.x,v-0.62); float rr=length(c);
  d=min(d, abs(rr-0.155)-0.009);
  d=min(d, rr-0.04);
  float sec=PI/4.; float an=mod(atan(c.y,c.x)+sec*.5,sec)-sec*.5; vec2 pc=rr*vec2(cos(an),sin(an));
  d=min(d,(length((pc-vec2(0.098,0.))/vec2(0.04,0.022))-1.)*0.022);
  // S scrolls
  d=min(d, sdArc(vec2(u,v),vec2(0.43,0.80),0.25,-0.3,3.3)-0.009);
  d=min(d, abs(length(vec2(u,v)-vec2(0.36,0.83))-0.09)-0.008);
  d=min(d, sdArc(vec2(u,v),vec2(0.6,0.38),0.2,1.4,5.6)-0.009);
  d=min(d, abs(length(vec2(u,v)-vec2(0.66,0.42))-0.08)-0.008);
  d=min(d, sdSeg2(vec2(u,v),vec2(0.66,0.58),vec2(0.68,0.79))-0.009);
  // swag garland
  if(u<0.62 && v<0.62){ float sw=abs(length(vec2(u,v)-vec2(0.,1.15))-0.85); float bead=0.014+0.01*abs(sin(atan(v-1.15,u)*60.)); d=min(d, sw-bead); }
  d=min(d, (length(vec2(u-0.6,v-0.47)/vec2(0.03,0.07))-1.)*0.03);
  return d; }

vec2 balcony(vec3 p, float wc){
  vec3 q=p-vec3(wc,0.,0.);
  float bb=sdBB(q,vec3(-1.22,5.84,-0.05),vec3(1.22,7.3,0.42)); if(bb>0.05) return vec2(bb,M_IRON);
  float slab=sdRBB(q,vec3(-1.17,5.86,-0.05),vec3(1.17,5.99,0.37),0.018);
  vec2 r=vec2(slab,M_WHITE);
  if(q.y>5.98){
    float d2=ironD(vec2(q.x,q.y-5.99));
    float dz=abs(q.z-0.31)-0.008;
    vec2 w=vec2(d2,dz);
    float d3=length(max(w,0.))+min(max(w.x,w.y),0.)-0.005;
    r=opU(r,vec2(d3,M_IRON));
  } else r=opU(r, vec2(max(q.y-5.98, bb), M_IRON));
  return r; }

float corbel(vec3 p, float cx){
  vec3 q=p-vec3(cx,0.,0.);
  float bb=sdBB(q,vec3(-0.34,7.35,-0.05),vec3(0.34,10.14,0.53)); if(bb>0.05) return bb;
  float t=clamp((q.y-8.45)/1.5,0.,1.);
  float zf=0.13+0.3*t*t; float hw=0.16+0.03*t;
  float body=max(max(abs(q.x)-hw,q.z-zf),max(-q.z-0.05,max(8.45-q.y,q.y-10.0)));
  body=max(body,-max(abs(abs(q.x)-hw*0.5)-0.014,-(q.z-zf+0.015)));
  body-=0.022*(fbm(q*vec3(18.,9.,18.))-0.4)*smoothstep(0.03,0.,abs(q.z-zf));
  float abac=sdRBB(q,vec3(-0.26,9.98,-0.05),vec3(0.26,10.13,0.5),0.015);
  float vol=length(vec2(length(vec2(q.y-8.62,q.z-0.12))-0.085,abs(q.x)-0.12))-0.045;
  float vol2=length(vec2(length(vec2(q.y-9.78,q.z-0.36))-0.06,abs(q.x)-0.13))-0.035;
  float pend=sdEll(q-vec3(0.,8.3,0.1),vec3(0.13,0.1,0.075));
  pend=smin(pend,sdEll(q-vec3(0.,7.96,0.085),vec3(0.11,0.2,0.075)),0.04);
  pend=smin(pend,sdEll(q-vec3(0.,7.6,0.065),vec3(0.065,0.13,0.055)),0.04);
  float wing=length(vec2(length(vec2(abs(q.x)-0.21,q.y-8.18))-0.06,q.z-0.05))-0.028;
  pend=smin(pend,wing,0.03);
  pend-=0.024*(fbm(q*24.)-0.45);
  float d=smin(body,min(vol,vol2),0.03);
  d=min(d,abac); d=smin(d,pend,0.04);
  return d; }

float smallCon(vec3 p, float cx){
  vec3 q=p-vec3(cx,0.,0.);
  float bb=sdBB(q,vec3(-0.2,9.2,-0.05),vec3(0.2,10.13,0.25)); if(bb>0.05) return bb;
  float body=max(max(abs(q.x)-0.12,q.z-(0.06+0.12*clamp((q.y-9.4)/0.6,0.,1.))),max(-q.z-0.05,max(9.4-q.y,q.y-10.12)));
  float ros=sdEll(q-vec3(0.,9.58,0.12),vec3(0.075,0.075,0.045));
  float drp=sdEll(q-vec3(0.,9.33,0.06),vec3(0.05,0.1,0.045));
  float d=smin(body,ros,0.02); d=smin(d,drp,0.03);
  return d-0.015*(fbm(q*26.)-0.45); }

float cable(vec3 p, float x0, float x1, float y0, float y1, float sag, float z, float r){
  float t=clamp((p.x-x0)/(x1-x0),0.,1.);
  float y=mix(y0,y1,t)-sag*4.*t*(1.-t);
  float dx=max(max(x0-p.x,p.x-x1),0.);
  return length(vec3(dx,p.y-y,p.z-z))-r; }

float tree(vec3 p){
  float bb=sdBB(p,uTreeLo,uTreeHi); if(bb>0.05) return bb;
  float d=1e5;
  for(int i=0;i<${NSEG};i++){ if(i>=uSegN) break; d=min(d, sdTaper(p,uSegA[i].xyz,uSegB[i].xyz,uSegA[i].w,uSegB[i].w)); }
  return d; }

vec2 mapF(vec3 p){
  // --- ground
  float sw=sdBB(p,vec3(-4.3,-0.9,-0.7),vec3(4.4,0.,3.25));
  sw=max(sw,-sdBB(p,vec3(2.05,-0.05,1.8),vec3(3.05,0.5,2.8)));
  vec2 r=vec2(sw,M_PAVE);
  r=opU(r,vec2(sdBB(p,vec3(2.05,-0.9,1.8),vec3(3.05,-0.045,2.8)),M_SOIL));
  r=opU(r,vec2(sdRBB(p,vec3(-4.3,-0.9,3.25),vec3(4.4,0.005,3.47),0.02),M_CURB));
  r=opU(r,vec2(sdBB(p,vec3(-4.3,-0.9,3.47),vec3(4.4,-0.13,4.3)),M_ASPHALT));
  if(p.y>11.0) return r;
  // --- wall with openings
  float wall=max(sdBB(p,vec3(-4.3,0.,-0.7),vec3(4.4,10.13,0.3)), p.z-relief(p.x,p.y));
  float o1=sdBB(p-vec3(0.,0.,0.005*sin(p.y*84.)),vec3(-4.6,-0.1,-0.12),vec3(-2.17,3.58,1.));
  float o2=max(sdRoundBox2(p.xy-vec2(0.,2.3),vec2(1.1,2.25),vec4(0.17,0.,0.17,0.)),-p.z-0.42);
  float lv=p.y>3.4?0.012*abs(fract((p.y-3.4)/0.065)-0.5)*2.:0.;
  float o3=sdBB(p-vec3(0.,0.,lv),vec3(2.1,-0.1,-0.1),vec3(3.55,5.05,1.));
  float o4=sdBB(p,vec3(3.98,-0.1,-0.1),vec3(4.6,5.05,1.));
  float o5=max(winD(vec2(p.x-WLX,p.y)),-p.z-0.2);
  float lv2=0.01*abs(fract(p.y/0.05)-0.5)*2.;
  float o6=max(winD(vec2(p.x-WRX,p.y)),-p.z-0.1+lv2);
  wall=max(wall,-min(min(min(o1,o2),min(o3,o4)),min(o5,o6)));
  r=opU(r,vec2(wall,M_STUCCO));
  // plinth caps on piers
  float pc=min(min(sdRBB(p,vec3(-2.17,1.92,-0.05),vec3(-1.47,1.99,0.04),0.015), sdRBB(p,vec3(1.47,1.92,-0.05),vec3(2.1,1.99,0.04),0.015)), sdRBB(p,vec3(3.55,1.92,-0.05),vec3(3.98,1.99,0.04),0.015));
  r=opU(r,vec2(pc,M_WHITE));
  // --- marble architrave + granite
  if(abs(p.x)<1.6 && p.y<5.1){
    float d2=sdRoundBox2(p.xy-vec2(0.,2.3),vec2(1.1,2.25),vec4(0.17,0.,0.17,0.));
    float hf=mix(0.05,0.088,smoothstep(0.07,0.095,d2))-0.012*smoothstep(0.33,0.37,d2);
    float fr=max(max(sdBB(p,vec3(-1.47,1.78,-0.1),vec3(1.47,4.93,0.2)),p.z-hf),-d2);
    r=opU(r,vec2(fr,M_MARBLE));
    vec3 qa=vec3(abs(p.x),p.y,p.z);
    float gr=sdRBB(qa,vec3(1.1,0.,-0.05),vec3(1.5,1.79,0.105),0.012);
    gr=min(gr, sdBB(p,vec3(-1.1,0.,-0.42),vec3(1.1,0.06,0.1)));
    r=opU(r,vec2(gr,M_GRANITE));
  }
  r=opU(r,door(p));
  r=opU(r,entab(p));
  // --- floor band + balconies + top
  r=opU(r,vec2(sdBB(p,vec3(-4.3,5.78,-0.05),vec3(4.4,5.9,0.06)),M_STUCCO));
  r=opU(r,vec2(sdRBB(p,vec3(-4.3,5.89,-0.05),vec3(4.4,5.975,0.095),0.012),M_WHITE));
  r=opU(r,balcony(p,WLX)); r=opU(r,balcony(p,WRX));
  if(p.y>7.2){
    float c=min(min(corbel(p,-0.02),corbel(p,3.6)),corbel(p,-4.24));
    c=min(c,min(smallCon(p,-1.83),smallCon(p,1.72)));
    r=opU(r,vec2(c,M_WHITE));
    float ts=min(sdRBB(p,vec3(-4.3,10.12,-0.7),vec3(4.4,10.35,0.64),0.025), sdRBB(p,vec3(-4.3,10.04,-0.05),vec3(4.4,10.15,0.52),0.02));
    r=opU(r,vec2(ts,M_WHITE));
  }
  // --- left window: folded shutters in the reveal
  if(p.y>5.9 && p.y<9.0){
    float sh=min(sdBB(p,vec3(WLX-0.7,5.98,-0.2),vec3(WLX-0.54,8.3,-0.04)), sdBB(p,vec3(WLX+0.54,5.98,-0.2),vec3(WLX+0.7,8.3,-0.04)));
    r=opU(r,vec2(sh,M_LOUVER));
  }
  // --- shop fronts
  if(p.y<5.3 && p.x<-2.1){
    float sg=sdRBB(p,vec3(-4.3,3.62,-0.05),vec3(-2.22,5.05,0.055),0.008);
    sg=max(sg,-sdBB(p,vec3(-4.35,3.68,0.04),vec3(-2.28,4.99,0.1)));
    r=opU(r,vec2(sg,M_SIGN));
    float hs=min(sdBB(p,vec3(-4.3,3.48,-0.13),vec3(-2.17,3.58,-0.06)), sdBB(p,vec3(-2.25,0.,-0.13),vec3(-2.17,3.5,-0.07)));
    r=opU(r,vec2(hs,M_METAL));
  }
  if(p.x>2.0){
    r=opU(r,vec2(sdBB(p,vec3(2.1,3.3,-0.1),vec3(3.55,3.4,-0.07)),M_DARKMETAL));
    r=opU(r,vec2(sdCap(p,vec3(2.16,0.,0.05),vec3(2.16,5.62,0.05),0.033),M_METAL));
    r=opU(r,vec2(sdBB(p,vec3(3.67,4.5,-0.02),vec3(3.85,4.74,0.014)),M_EXT));
    // awning
    if(p.y>4.9 && p.y<5.8){
      float roll=sdCap(p,vec3(2.0,5.62,0.09),vec3(4.4,5.62,0.09),0.07);
      float can=max(sdSeg2(p.yz,vec2(5.58,0.06),vec2(5.22,0.62))-0.01, max(2.0-p.x,p.x-4.4));
      float yb=5.08+0.035*abs(sin(p.x*PI/0.15));
      float val=max(abs(p.z-0.625)-0.008, max(max(yb-p.y,p.y-5.24),max(2.0-p.x,p.x-4.4)));
      r=opU(r,vec2(min(roll,min(can,val)),M_AWNING));
    }
  }
  // --- wall lantern on an iron bracket
  if(p.x>-3.25&&p.x<-2.65&&p.y>4.75&&p.y<5.95&&p.z<0.75){
    vec3 q=p-vec3(-2.95,0.,0.52);
    float lw=mix(0.085,0.125,clamp((q.y-4.93)/0.34,0.,1.));
    float body=max(sdBox2(q.xz,vec2(lw)),abs(q.y-5.1)-0.17);
    float cap=max(sdBox2(q.xz,vec2(mix(0.15,0.02,clamp((q.y-5.27)/0.14,0.,1.)))),max(5.27-q.y,q.y-5.41));
    float bse=max(sdBox2(q.xz,vec2(mix(0.02,0.095,clamp((q.y-4.84)/0.09,0.,1.)))),max(4.84-q.y,q.y-4.935));
    r=opU(r,vec2(body,M_LAMP));
    float ir=min(min(cap,bse),length(q-vec3(0.,5.44,0.))-0.022);
    ir=min(ir,sdCap(p,vec3(-2.95,5.58,0.),vec3(-2.95,5.58,0.52),0.016));
    ir=min(ir,sdCap(p,vec3(-2.95,5.58,0.52),vec3(-2.95,5.44,0.52),0.01));
    ir=min(ir,length(vec2(sdArc(vec2(p.z,p.y),vec2(0.,5.58),0.3,-PI*0.5,0.)-0.0,p.x+2.95))-0.009);
    ir=min(ir,length(vec2(abs(length(vec2(p.z-0.16,p.y-5.43))-0.05),p.x+2.95))-0.007);
    ir=min(ir,sdRBB(p,vec3(-3.03,5.18,-0.02),vec3(-2.87,5.66,0.025),0.01));
    r=opU(r,vec2(ir,M_IRON));
  }
  // --- cables
  if(p.y>4.8 && p.y<6.0){
    float cb=cable(p,-4.3,-2.25,5.66,5.64,0.05,0.07,0.013);
    cb=min(cb,cable(p,-2.25,1.0,5.66,5.69,0.07,0.26,0.015));
    cb=min(cb,cable(p,-4.3,-2.25,5.7,5.68,0.03,0.09,0.01));
    cb=min(cb,cable(p,1.0,4.4,5.69,5.86,0.05,0.12,0.014));
    cb=min(cb,cable(p,-2.25,1.0,5.72,5.74,0.04,0.28,0.011));
    cb=min(cb,sdCap(p,vec3(-2.25,5.0,0.07),vec3(-2.25,5.64,0.07),0.012));
    cb=min(cb,sdRBB(p,vec3(-2.36,4.88,-0.02),vec3(-2.14,5.06,0.1),0.01));
    r=opU(r,vec2(cb,M_CABLE));
  }
  // --- tree + stakes
  r=opU(r,vec2(tree(p),M_BARK));
  if(p.x>1.9 && p.x<3.2 && p.z>1.9 && p.z<2.7 && p.y<3.2){
    float st=min(sdRBB(p,vec3(2.11,-0.05,2.265),vec3(2.18,3.0,2.335),0.008), sdRBB(p,vec3(2.92,-0.05,2.265),vec3(2.99,3.0,2.335),0.008));
    r=opU(r,vec2(st,M_STAKE));
    float tie=min(sdBB(p,vec3(2.15,2.56,2.288),vec3(2.95,2.6,2.312)), sdBB(p,vec3(2.15,0.38,2.288),vec3(2.95,0.42,2.312)));
    r=opU(r,vec2(tie,M_RUBBER));
  }
  return r; }
`;

// ------------------------------------------------------------------ woman (local frame: facing +z, her right = -x, wall at z=-0.17)
const WOMAN = /* glsl */ `
uniform mat4 uWInv;
uniform vec3 uWLo, uWHi;
uniform mat3 uHR;
const vec3 HIP_R=vec3(-0.085,0.93,-0.04), HIP_L=vec3(0.085,0.93,-0.05);
const vec3 KNE_R=vec3(-0.13,0.63,0.28), KNE_L=vec3(0.09,0.52,-0.005);
const vec3 ANK_R=vec3(-0.12,0.42,-0.07), ANK_L=vec3(0.088,0.125,-0.055);
const vec3 BAL_R=vec3(-0.12,0.29,-0.135), BAL_L=vec3(0.088,0.03,0.075);
const vec3 TOE_R=vec3(-0.12,0.225,-0.15), TOE_L=vec3(0.088,0.018,0.135);
const vec3 HEB_R=vec3(-0.12,0.455,-0.115), HEB_L=vec3(0.088,0.09,-0.085);
const vec3 STI_R=vec3(-0.12,0.47,-0.168), STI_L=vec3(0.088,0.0,-0.09);
const vec3 SHO_R=vec3(-0.165,1.42,-0.11), SHO_L=vec3(0.165,1.42,-0.12);
const vec3 ELB_R=vec3(-0.13,1.17,0.06), ELB_L=vec3(0.19,1.16,-0.03);
const vec3 WRI_R=vec3(-0.185,1.40,0.19), WRI_L=vec3(-0.01,1.12,0.10);
const vec3 HEAD=vec3(0.0,1.615,-0.055);
const vec3 CIG_G=vec3(-0.198,1.476,0.226); // grip point between index and middle finger
const vec3 CIG_D=vec3(-0.7467,-0.5177,0.4177);
const vec3 CIG_F=vec3(-0.1816,1.4874,0.2168); // filter end, sticks out on the palm side
const vec3 KR=WRI_R+vec3(-0.004,0.055,0.022);
const vec3 FI0=KR+vec3(-0.009,0.003,0.004), FI1=CIG_G+vec3(-0.004,0.009,0.002), FI2=FI1+vec3(-0.006,0.02,0.012);
const vec3 FM0=KR+vec3(0.0,-0.002,0.008), FM1=CIG_G+vec3(0.004,-0.007,0.004), FM2=FM1+vec3(-0.004,0.016,0.018);
const vec3 FR0=KR+vec3(0.008,-0.008,0.006), FR1=KR+vec3(0.014,-0.016,0.026), FR2=KR+vec3(0.012,-0.03,0.016);
const vec3 TH0=WRI_R+vec3(0.012,0.022,0.018), TH1=CIG_G+vec3(0.008,-0.006,0.006);
const vec3 KL=WRI_L+vec3(-0.06,0.012,-0.008);

vec2 legD(vec3 q, vec3 H, vec3 K, vec3 A, vec3 B, vec3 T, vec3 HB, vec3 ST, float bootLen){
  float thigh=sdRoundCone(q,H,K,0.079,0.05);
  vec3 C=mix(K,A,0.33);
  float shin=min(sdRoundCone(q,K,C,0.05,0.052),sdRoundCone(q,C,A,0.052,0.031));
  float foot=min(sdRoundCone(q,A,B,0.032,0.025),sdRoundCone(q,B,T,0.025,0.011));
  float heelb=sdRoundCone(q,A,HB,0.03,0.018);
  float heel=sdRoundCone(q,HB,ST,0.012,0.0045);
  float lower=smin(smin(shin,foot,0.03),heelb,0.02);
  float leg=smin(thigh,lower,0.02);
  float s=dot(q-K,normalize(H-K));
  float sa=dot(q-A,normalize(K-A));
  float boot=max(leg-0.0075-0.0016*sin(sa*150.+6.*vnoise(q*60.))*smoothstep(0.09,0.02,abs(sa-0.05)),s-bootLen);
  boot-=0.003*smoothstep(0.012,0.,abs(s-bootLen+0.012));
  boot=min(boot,heel);
  return vec2(min(leg,boot), boot<=leg+1e-4?M_BOOT:M_SKIN); }

// parts: x rest, y head, z right upper arm, w right forearm/hand/cigarette
vec2 womanL(vec3 q, out vec4 parts, int part){
  vec2 lr=legD(q,HIP_R,KNE_R,ANK_R,BAL_R,TOE_R,HEB_R,STI_R,0.1);
  vec2 ll=legD(q,HIP_L,KNE_L,ANK_L,BAL_L,TOE_L,HEB_L,STI_L,0.12);
  vec2 legs=opU(lr,ll);
  float pel=sdEll(q-vec3(0.,0.95,-0.065),vec3(0.138,0.105,0.095));
  float wai=sdEll(q-vec3(0.,1.09,-0.07),vec3(0.108,0.09,0.076));
  float rib=sdEll(q-vec3(0.,1.28,-0.085),vec3(0.126,0.15,0.088));
  float bst=min(sdEll(q-vec3(-0.056,1.272,-0.02),vec3(0.053,0.051,0.042)),sdEll(q-vec3(0.056,1.272,-0.024),vec3(0.053,0.051,0.042)));
  float shl=sdCap(q,SHO_R+vec3(0.03,-0.01,0.),SHO_L+vec3(-0.03,-0.01,0.),0.047);
  float nek=sdCap(q,vec3(0.,1.42,-0.1),vec3(0.,1.57,-0.07),0.036);
  float torso=smin(pel,wai,0.07); torso=smin(torso,rib,0.07); torso=smin(torso,bst,0.03); torso=smin(torso,shl,0.06); torso=smin(torso,nek,0.03);
  float body=smin(torso,legs.x,0.035);
  vec2 r=vec2(body, legs.x<torso-0.004 ? legs.y : ((q.y>0.97&&q.y<1.375-0.25*max(q.z+0.02,0.))?M_TOP:M_SKIN));
  // arms (jacket sleeves), with leather creases at the elbows
  float uaR=sdRoundCone(q,SHO_R,ELB_R,0.05,0.041);
  float faR=sdRoundCone(q,ELB_R,WRI_R,0.041,0.032);
  float uaL=sdRoundCone(q,SHO_L,ELB_L,0.05,0.041);
  float faL=sdRoundCone(q,ELB_L,WRI_L,0.041,0.032);
  float crR=0.0028*sin(dot(q-ELB_R,normalize(WRI_R-SHO_R))*260.)*smoothstep(0.08,0.,length(q-ELB_R));
  float crL=0.0028*sin(dot(q-ELB_L,normalize(WRI_L-SHO_L))*260.)*smoothstep(0.08,0.,length(q-ELB_L));
  uaR+=crR; faR+=crR; uaL+=crL; faL+=crL;
  // cropped moto jacket: open front, wide lapels, epaulettes, belted hem
  float jt=smin(smin(rib,shl,0.06),wai,0.05)-0.02;
  float jbase=jt;
  jt=max(jt,1.06-q.y); jt=max(jt,q.y-1.5);
  float w=0.03+0.06*smoothstep(1.12,1.43,q.y);
  float wedge=max(abs(q.x)-w,-(q.z+0.02+0.07*smoothstep(1.28,1.46,q.y)));
  jt=max(jt,-wedge);
  vec3 qa=vec3(abs(q.x),q.y,q.z);
  float lap=sdTaper(qa,vec3(0.05,1.465,-0.035),vec3(0.105,1.25,0.04),0.013,0.009);
  lap=smin(lap,sdTaper(qa,vec3(0.06,1.47,-0.05),vec3(0.13,1.405,-0.02),0.014,0.01),0.012);
  float epa=sdCap(qa,vec3(0.13,1.475,-0.105),vec3(0.06,1.49,-0.1),0.0065);
  float belt=max(max(jbase-0.006,abs(q.y-1.07)-0.011),-max(abs(q.x)-0.03,-(q.z+0.02)));
  // the smoking arm is kept separate so it can be scanned on its own (no surface hidden in the rest pose)
  float jacket=smin(jt,min(uaL,faL),0.025);
  jacket=min(jacket,min(lap,epa)); jacket=min(jacket,belt);
  r=opU(r,vec2(jacket,M_JACKET));
  vec2 rB=vec2(min(uaR,faR),M_JACKET);
  float hw_=min(length(qa-vec3(0.1,1.255,0.052))-0.0048, length(qa-vec3(0.128,1.41,-0.012))-0.0045);
  hw_=min(hw_, sdRBB(q,vec3(0.1,1.055,0.03),vec3(0.135,1.085,0.07),0.004));
  hw_=min(hw_, length(qa-vec3(0.07,1.487,-0.098))-0.0045);
  r=opU(r,vec2(hw_,M_SILVER));
  // flared A-line mini: elliptical cone waist->hem, draped over the raised right thigh, waistband
  float ty=clamp((1.035-q.y)/0.29,0.,1.);
  vec2 sr=vec2(0.15+0.058*ty,0.116+0.042*ty);
  float sk=(length((q.xz-vec2(0.,-0.065))/sr)-1.)*min(sr.x,sr.y);
  sk-=0.003*smoothstep(1.0,1.012,q.y);
  sk=max(sk,max(0.745-q.y,q.y-1.035));
  vec3 td=normalize(KNE_R-HIP_R);
  float drape=sdRoundCone(q,HIP_R+vec3(0.,0.03,-0.01),HIP_R+td*0.2,0.1,0.083);
  drape=max(drape,dot(q-HIP_R,td)-0.19);
  sk=smin(sk,drape,0.03);
  r=opU(r,vec2(sk,M_SKIRT));
  // hands: two fingers pinch the cigarette, ring+pinky curled, thumb under; left hand cups the elbow
  float hR=sdRoundCone(q,WRI_R,KR,0.021,0.018);
  hR=smin(hR,min(sdTaper(q,FI0,FI1,0.0085,0.0078),sdTaper(q,FI1,FI2,0.0078,0.0066)),0.008);
  hR=smin(hR,min(sdTaper(q,FM0,FM1,0.0088,0.008),sdTaper(q,FM1,FM2,0.008,0.0068)),0.008);
  hR=smin(hR,min(sdTaper(q,FR0,FR1,0.0085,0.0075),sdTaper(q,FR1,FR2,0.0075,0.0065)),0.008);
  hR=smin(hR,sdTaper(q,TH0,TH1,0.009,0.0072),0.009);
  float hL=sdRoundCone(q,WRI_L,KL,0.021,0.018);
  for(int k=0;k<4;k++){ vec3 dz=vec3(0.,0.,0.011*(float(k)-1.5)); vec3 a=KL+dz, b=KL+vec3(-0.03,0.01,0.)+dz*1.1, c=KL+vec3(-0.044,0.033,0.)+dz;
    hL=smin(hL,min(sdTaper(q,a,b,0.0085,0.0078),sdTaper(q,b,c,0.0078,0.0066)),0.007); }
  hL=smin(hL,sdTaper(q,WRI_L+vec3(-0.02,0.018,0.02),KL+vec3(-0.022,0.028,0.026),0.0095,0.0075),0.008);
  r=opU(r,vec2(hL,M_SKIN));
  rB=opU(rB,vec2(hR,M_SKIN));
  float cig=sdCap(q,CIG_F,CIG_F+CIG_D*0.085,0.0042);
  rB=opU(rB,vec2(cig,M_CIG));
  // crossbody bag on a gold chain
  float strap=min(min(sdCap(q,vec3(-0.11,1.482,-0.085),vec3(-0.072,1.4,0.012),0.0034),sdCap(q,vec3(-0.072,1.4,0.012),vec3(-0.01,1.3,0.04),0.0034)),
                  min(sdCap(q,vec3(-0.01,1.3,0.04),vec3(0.09,1.17,0.05),0.0034),sdCap(q,vec3(0.09,1.17,0.05),vec3(0.19,1.035,0.04),0.0034)));
  r=opU(r,vec2(strap,M_BAG));
  float bag=sdRBB(q,vec3(0.172,0.9,-0.05),vec3(0.222,1.035,0.12),0.014);
  float flap=sdRBB(q,vec3(0.214,0.965,-0.052),vec3(0.228,1.04,0.122),0.006);
  r=opU(r,vec2(min(bag,flap),M_BAG));
  r=opU(r,vec2(sdRBB(q,vec3(0.224,0.975,0.025),vec3(0.232,0.995,0.045),0.003),M_GOLD));
  // choker
  float chk=length(vec2(length(q.xz-vec2(0.,-0.084))-0.037,q.y-1.515))-0.0055;
  r=opU(r,vec2(chk,M_VELVET));
  // head (head frame)
  vec3 hq=transpose(uHR)*(q-HEAD);
  float skull=sdEll(hq-vec3(0.,0.012,-0.01),vec3(0.07,0.084,0.086));
  float face=sdEll(hq-vec3(0.,-0.028,0.022),vec3(0.055,0.064,0.064));
  float jaw=sdEll(hq-vec3(0.,-0.064,0.032),vec3(0.032,0.024,0.04));
  float nose=sdCap(hq,vec3(0.,0.004,0.077),vec3(0.,-0.021,0.092),0.0092);
  float lips=min(sdEll(hq-vec3(0.,-0.0485,0.0765),vec3(0.016,0.0048,0.01)),sdEll(hq-vec3(0.,-0.0565,0.0745),vec3(0.015,0.0058,0.011)));
  float brow=sdEll(vec3(abs(hq.x),hq.y,hq.z)-vec3(0.03,0.03,0.064),vec3(0.026,0.008,0.012));
  float cheek=sdEll(vec3(abs(hq.x),hq.y,hq.z)-vec3(0.034,-0.018,0.058),vec3(0.022,0.016,0.016));
  float ear=sdEll(vec3(abs(hq.x),hq.y,hq.z)-vec3(0.068,-0.008,-0.002),vec3(0.01,0.024,0.014));
  float sock=sdEll(vec3(abs(hq.x),hq.y,hq.z)-vec3(0.028,0.012,0.074),vec3(0.015,0.008,0.008));
  float head=smin(skull,face,0.03); head=smin(head,jaw,0.03); head=smin(head,nose,0.01); head=smin(head,lips,0.004);
  head=smin(head,brow,0.012); head=smin(head,cheek,0.015); head=smin(head,ear,0.006);
  head=max(head,-sock+0.0015);
  r=opU(r,vec2(head,M_FACE));
  vec3 hqa=vec3(abs(hq.x),hq.y,hq.z);
  float hoop=length(vec2(length(hqa.yz-vec2(-0.05,-0.002))-0.016,hqa.x-0.071))-0.0024;
  r=opU(r,vec2(hoop,M_GOLD));
  float cap=max(sdEll(hq-vec3(0.,0.022,-0.014),vec3(0.079,0.094,0.096)),-sdEll(hq-vec3(0.,-0.05,0.07),vec3(0.073,0.1,0.07)));
  float cur=sdRBB(hq,vec3(-0.098,-0.28,-0.1),vec3(0.098,0.0,-0.025),0.045);
  float wv=0.006*sin(hq.y*45.+hq.x*20.);
  float lk=min(sdTaper(hq,vec3(0.062,-0.01,0.012),vec3(0.088,-0.25,0.035),0.028,0.02),sdTaper(hq,vec3(-0.062,-0.01,0.012),vec3(-0.098,-0.23,0.05),0.03,0.02))+wv;
  // curtain bangs from a centre part
  float bang=min(sdTaper(hqa,vec3(0.008,0.088,0.062),vec3(0.046,0.045,0.083),0.012,0.009),sdTaper(hqa,vec3(0.046,0.045,0.083),vec3(0.066,-0.012,0.066),0.009,0.006));
  float hair=smin(cap,cur+wv,0.03); hair=smin(hair,lk,0.025); hair=smin(hair,bang,0.012);
  hair-=0.004*vnoise(vec3(hq.x*180.,hq.y*12.,hq.z*180.))+0.0009*vnoise(vec3(hq.x*320.,hq.y*14.,hq.z*320.));
  hair=max(hair,-max(abs(hq.x)-0.0025,-(hq.y-0.07))*1.);
  r=opU(r,vec2(hair,M_HAIR));
  float rest=min(min(min(body,sk),hL),min(jt,min(uaL,faL)));
  rest=min(rest,min(min(lap,epa),min(belt,hw_))); rest=min(rest,min(min(strap,bag),min(flap,chk)));
  parts=vec4(rest, min(min(head,hair),hoop), uaR, min(min(faR,hR),cig));
  return part==1 ? r : (part==2 ? rB : opU(r,rB)); }

uniform int uWPart;
vec2 mapWP(vec3 p, int part){
  float bb=sdBB(p,uWLo,uWHi); if(bb>0.05) return vec2(bb,0.);
  vec3 q=(uWInv*vec4(p,1.)).xyz; vec4 pr;
  return womanL(q,pr,part); }
vec2 mapW(vec3 p){ return mapWP(p,0); }
`;

const ALBEDO = /* glsl */ `
uniform sampler2D uAtlas;
vec4 atlas(vec4 rect, vec2 uv){ vec2 t=(rect.xy+vec2(uv.x,1.-uv.y)*rect.zw)/2048.; return texture(uAtlas,t); }
const vec4 R_SIGN=vec4(0.,0.,1024.,704.), R_GRAF=vec4(1024.,0.,1024.,1683.), R_DOOR=vec4(0.,704.,512.,815.), R_TRAN=vec4(512.,704.,512.,224.), R_EXT=vec4(512.,940.,128.,170.);

// returns sRGB albedo + gloss
float gEmis=0.;
vec4 albedoF(vec3 p, vec3 n, inout float m){
  gEmis=0.;
  // section faces of the diorama cut
  bool cut = p.x<-4.297 || p.x>4.397 || p.z>4.297;
  if(m==M_STUCCO){
    if(p.x<-4.297||p.x>4.397||p.y>10.128||p.z<-0.69) m=M_SECTION;
    else if(p.z<-0.004){
      if(p.x<-2.17&&p.y<3.58) m=(p.z<-0.095)?M_ROLL:M_METAL;
      else if(abs(p.x)<1.1&&p.y<4.56) m=M_MARBLE;
      else if(p.x>2.1&&p.x<3.55&&p.y<5.05) m=M_DARKMETAL;
      else if(p.x>3.98&&p.y<5.05) m=M_WGLASS;
      else if(winD(vec2(p.x-WLX,p.y))<0.004) m=(p.z<-0.19)?M_FRENCH:M_WFRAME;
      else if(winD(vec2(p.x-WRX,p.y))<0.004) m=(p.z<-0.075)?M_LOUVER:M_WFRAME;
    }
    else if(p.y<1.97 && pierEdge(p.x)>=0.) m=M_PLINTH;
    else if(p.y>5.95 && winNear(p.x,p.y)<0.146) m=M_WHITE;
  }
  if(m<20.5 && m!=M_SECTION && cut && p.y<0.01) m=M_SECTION;
  float n1=fbm(p*vec3(3.,3.,3.)); float n2=vnoise(p*41.); float hs=hash13(floor(p*80.));
  vec3 c=vec3(0.5); float g=0.;
  // grime: streaks below ledges, darker toward the street
  float streak=fbm(vec3(p.x*7.,p.y*0.6,p.z*7.));
  float grime=0.12*smoothstep(0.45,0.85,streak)+0.1*(1.-smoothstep(0.,1.2,p.y));
  if(m==M_STUCCO){ c=vec3(0.93,0.84,0.64)*(0.9+0.12*n1+0.05*n2); c*=1.-grime; c=mix(c,vec3(0.86,0.82,0.74),0.25*smoothstep(0.62,0.8,fbm(p*9.))); }
  else if(m==M_WHITE){ c=vec3(0.93,0.92,0.89)*(0.88+0.1*n1+0.05*n2); c*=1.-grime*0.9; }
  else if(m==M_MARBLE){ float v=abs(sin(p.x*7.+p.y*2.3+fbm(p*4.)*7.)); c=vec3(0.94,0.92,0.9)*(0.93+0.05*n2); c=mix(c,vec3(0.72,0.69,0.7),0.5*smoothstep(0.08,0.0,v)); c=mix(c,vec3(0.9,0.84,0.82),0.3*n1); g=0.35; }
  else if(m==M_GRANITE){ c=vec3(0.55,0.55,0.56)*(0.86+0.26*hs); c=mix(c,vec3(0.3),0.6*step(0.9,hash13(floor(p*120.)+3.))); g=0.15; }
  else if(m==M_PLINTH){ c=vec3(0.48,0.53,0.6)*(0.9+0.12*n1); float chip=fbm(p*vec3(14.,18.,14.)+7.); c=mix(c,vec3(0.62,0.62,0.62),0.45*smoothstep(0.72,0.76,chip)); c*=1.-0.06*smoothstep(0.5,0.9,fbm(p*vec3(3.,12.,3.))); c*=1.-0.15*grime; }
  else if(m==M_DOOR){ c=vec3(0.035,0.04,0.045); g=0.6; }
  else if(m==M_BRASS){ c=vec3(0.86,0.66,0.3)*(0.85+0.2*n2); g=0.85; }
  else if(m==M_GLASS){
    if(p.y>3.62) c=atlas(R_TRAN,vec2((p.x+1.0)/2.0,(p.y-3.64)/0.86)).rgb;
    else c=atlas(R_DOOR,vec2((p.x+1.1)/2.2,(p.y-1.05)/2.25)).rgb;
    g=0.9; gEmis=0.25; }
  else if(m==M_LAMP){ vec3 q=p-vec3(-2.95,0.,0.52); float w=mix(0.085,0.125,clamp((q.y-4.93)/0.34,0.,1.));
    bool fr=(abs(abs(q.x)-w)<0.014&&abs(abs(q.z)-w)<0.014)||abs(q.y-5.1)>0.15||q.y>5.26;
    if(fr){ c=vec3(0.05,0.05,0.055); g=0.3; } else { c=vec3(0.85,0.8,0.68); g=0.7; gEmis=0.5; } }
  else if(m==M_IRON){ c=vec3(0.045,0.045,0.05)*(0.9+0.3*n2); g=0.3; }
  else if(m==M_LOUVER){ c=vec3(0.88,0.79,0.6)*(0.86+0.1*n1); float sl=fract(p.y/0.05); c*=0.82+0.18*smoothstep(0.,0.5,sl); }
  else if(m==M_ROLL){ c=vec3(0.6,0.61,0.6)*(0.85+0.15*n1)*(0.85+0.15*smoothstep(0.,0.5,fract(p.y/0.0748))); vec4 gr=atlas(R_GRAF,vec2((p.x+4.3)/2.13,p.y/3.5)); c=mix(c,gr.rgb,gr.a); c*=1.-0.18*smoothstep(1.2,0.,p.y); g=0.2; }
  else if(m==M_SIGN){ bool fr=p.z<0.03||p.x>-2.28||p.y<3.68||p.y>4.99; if(fr) c=vec3(0.42,0.41,0.39)*(0.85+0.2*n1); else c=atlas(R_SIGN,vec2((p.x+4.3)/2.08,(p.y-3.62)/1.43)).rgb*(0.85+0.2*n1); g=0.15; }
  else if(m==M_DARKMETAL){ c=(p.y>3.35)?vec3(0.13,0.14,0.14):vec3(0.22,0.23,0.24); float pnl=step(abs(p.x-2.82),0.008)+step(abs(fract((p.y)/0.85)-0.5),0.006)*step(p.y,3.3); c*=1.-0.5*min(pnl,1.); c*=0.9+0.2*n1; g=0.3; }
  else if(m==M_PAVE){ vec2 tq=p.xz/0.4; vec2 tf=abs(fract(tq)-0.5); float tl=hash12(floor(tq)); c=vec3(0.62,0.61,0.58)*(0.86+0.1*tl+0.06*n2); c*=1.-0.35*smoothstep(0.47,0.495,max(tf.x,tf.y)); c*=1.-0.15*smoothstep(1.0,0.,p.z); }
  else if(m==M_CURB){ c=vec3(0.7,0.69,0.67)*(0.8+0.3*hs); }
  else if(m==M_ASPHALT){ c=vec3(0.19,0.19,0.2)*(0.8+0.4*hs); if(abs(p.z-4.1)<0.06) c=vec3(0.8,0.78,0.7); }
  else if(m==M_BARK){ c=vec3(0.76,0.75,0.71)*(0.8+0.25*n2); c=mix(c,vec3(0.35,0.33,0.3),smoothstep(0.7,0.85,vnoise(p*vec3(60.,15.,60.)))); }
  else if(m==M_STAKE){ c=vec3(0.8,0.67,0.46)*(0.85+0.15*vnoise(vec3(p.x*90.,p.y*4.,p.z*90.))); }
  else if(m==M_RUBBER||m==M_CABLE){ c=vec3(0.04,0.04,0.045); g=0.25; }
  else if(m==M_AWNING){ float st=step(0.5,fract(p.x/0.24)); c=mix(vec3(0.9,0.84,0.72),vec3(0.76,0.47,0.4),st)*(0.85+0.15*n1); }
  else if(m==M_SECTION){
    if(p.y<0.){ c = p.y>-0.08 ? vec3(0.55,0.54,0.52) : (p.y>-0.3 ? vec3(0.7,0.6,0.45) : vec3(0.32,0.24,0.18)); c*=0.8+0.3*hs; }
    else if(p.z>0.01){ vec2 tq=p.xz/0.25; c=vec3(0.66,0.36,0.26)*(0.85+0.15*hash12(floor(tq))); c*=1.-0.3*smoothstep(0.46,0.5,max(abs(fract(tq.x)-0.5),abs(fract(tq.y)-0.5))); }
    else { vec2 bq=vec2((p.x+p.z)/0.24+0.5*floor(p.y/0.07),p.y/0.07); c=vec3(0.6,0.3,0.22)*(0.8+0.3*hash12(floor(bq))); c=mix(c,vec3(0.75,0.72,0.66),step(0.42,max(abs(fract(bq.x)-0.5)*0.35,abs(fract(bq.y)-0.5)))); }
  }
  else if(m==M_SOIL){ c=vec3(0.26,0.19,0.13)*(0.7+0.6*hs); }
  else if(m==M_WFRAME){ c=vec3(0.9,0.9,0.86)*(0.9+0.1*n1); }
  else if(m==M_WGLASS){ c=mix(vec3(0.06,0.07,0.08),vec3(0.22,0.25,0.3),smoothstep(0.,5.,p.y)*0.6); g=0.8; gEmis=0.18; }
  else if(m==M_FRENCH){ float lx=p.x-WLX; float fu=abs(lx); bool frm=fu<0.022||fu>0.47||abs(fract((p.y-5.97)/0.6)-0.5)>0.46||p.y<6.25||winD(vec2(lx,p.y))>-0.06;
    c=frm?vec3(0.9,0.9,0.86):mix(vec3(0.05,0.06,0.07),vec3(0.28,0.31,0.36),0.4*smoothstep(6.,8.8,p.y)+0.2*n1); g=frm?0.:0.85;
    if(!frm) gEmis=0.25; }
  else if(m==M_METAL){ c=vec3(0.47,0.48,0.49)*(0.85+0.2*n1); g=0.3; }
  else if(m==M_EXT){ vec4 e=atlas(R_EXT,vec2((p.x-3.67)/0.18,(p.y-4.5)/0.24)); c=e.rgb; }
  return vec4(clamp(c,0.,1.),g); }

vec4 albedoW(vec3 q, float m){
  vec3 c=vec3(0.5); float g=0.; float n2=vnoise(q*90.);
  if(m==M_SKIN||m==M_FACE){ c=vec3(0.94,0.74,0.63)*(0.96+0.06*n2); g=0.12;
    // red nails on the fingertips
    float tip=min(min(length(q-FI2),length(q-FM2)),min(length(q-FR2),length(q-TH1)));
    for(int k=0;k<4;k++) tip=min(tip,length(q-(KL+vec3(-0.044,0.033,0.011*(float(k)-1.5)))));
    if(tip<0.0052){ c=vec3(0.55,0.05,0.09); g=0.7; }
    if(m==M_FACE){ vec3 hq=transpose(uHR)*(q-HEAD);
      if(hq.z>0.03){
        float ax=abs(hq.x); float sg=sign(hq.x);
        // smoky lid shadow, then almond eye: sclera, brown iris, pupil, catchlight, winged liner
        vec2 e=vec2(ax-0.028,hq.y-0.011);
        float lid=length(e/vec2(0.02,0.012));
        c=mix(c,vec3(0.5,0.34,0.32),0.55*smoothstep(1.,0.4,lid)*step(-0.002,e.y));
        float hy=0.0058*(1.-pow(clamp(abs(e.x)/0.0125,0.,1.),2.));
        float inside=step(abs(e.x),0.0125)*step(-hy*0.75,e.y)*step(e.y,hy);
        if(inside>0.){
          c=vec3(0.9,0.87,0.84);
          vec2 ir=vec2(ax-0.0275,hq.y-0.0105);
          float rr=length(ir);
          if(rr<0.0052) c=mix(vec3(0.33,0.19,0.1),vec3(0.16,0.09,0.05),smoothstep(0.0052,0.002,rr));
          if(rr<0.0022) c=vec3(0.02);
          if(length(ir-vec2(0.0018*sg*sg,0.0018))<0.001) c=vec3(1.);
          g=0.8;
        }
        float upper=abs(e.y-hy)-0.0011; if(upper<0.&&abs(e.x)<0.0135) c=vec3(0.03,0.02,0.02);
        float wing=sdSeg2(vec2(ax,hq.y),vec2(0.04,0.0125),vec2(0.047,0.018))-0.0009; if(wing<0.) c=vec3(0.03,0.02,0.02);
        float lower=abs(e.y+hy*0.75)-0.0006; if(lower<0.&&abs(e.x)<0.011) c=mix(c,vec3(0.25,0.15,0.13),0.6);
        // brows
        float bx=ax-0.03; float br=abs(hq.y-(0.031-2.2*bx*bx+0.06*bx))-0.0026*(1.-smoothstep(0.,0.02,bx));
        if(br<0.&&ax>0.012&&ax<0.048) c=vec3(0.2,0.12,0.08);
        // nostrils, blush
        if(length(vec2(ax-0.0062,(hq.y+0.025)*1.6))<0.003&&hq.y<-0.018) c=vec3(0.35,0.18,0.15);
        c=mix(c,vec3(0.95,0.56,0.55),0.3*smoothstep(0.026,0.,length(vec2(ax-0.038,hq.y+0.024))));
        // lips: upper with cupid's bow, lower with highlight, parting line
        float bow=0.0018*smoothstep(0.0,0.006,ax)*smoothstep(0.016,0.006,ax);
        float upL=step(hq.y,-0.0455+bow)*step(-0.0517,hq.y)*step(ax,0.0165-0.5*max(-0.0485-hq.y,0.));
        float loL=step(length(vec2(ax/0.0155,(hq.y+0.056)/0.0058)),1.);
        if(upL+loL>0.){ c=vec3(0.56,0.09,0.13)*(loL>0.?1.06:0.9); g=0.55; }
        if(abs(hq.y+0.0517)<0.0007&&ax<0.018) c=vec3(0.25,0.02,0.05);
      } } }
  else if(m==M_HAIR){ vec3 hq=transpose(uHR)*(q-HEAD); float st=vnoise(vec3(hq.x*160.,hq.y*9.,hq.z*160.)); float st2=vnoise(vec3(hq.x*420.,hq.y*20.,hq.z*420.));
    c=mix(vec3(0.11,0.065,0.045),vec3(0.44,0.26,0.15),smoothstep(0.5,0.95,st)*0.85+0.15*st2); g=0.4; }
  else if(m==M_JACKET){
    c=vec3(0.06,0.055,0.06)*(0.8+0.4*vnoise(q*60.)); g=0.55;
    float w=0.03+0.06*smoothstep(1.12,1.43,q.y);
    if(q.z>-0.03&&q.y>1.06&&q.y<1.46&&abs(abs(q.x)-w-0.004)<0.0045) c=mix(vec3(0.55,0.55,0.58),vec3(0.85,0.85,0.88),step(0.5,fract(q.y/0.004)));
    if(abs(abs(q.x)-0.085)<0.0012&&q.z>0.&&q.y<1.4) c*=0.55;
    if(abs(q.y-1.07)<0.011) c*=0.75;
  }
  else if(m==M_TOP){ c=vec3(0.93,0.91,0.87)*(0.95+0.05*n2)*(0.96+0.04*sin(q.x*900.)); }
  else if(m==M_SKIRT){ c=vec3(0.36,0.045,0.075)*(0.9+0.15*n2); g=0.45;
    if(q.y>1.0) c*=0.8; if(abs(q.y-0.756)<0.0015) c*=1.5; if(q.y>1.0&&abs(q.x-0.12)<0.002) c=vec3(0.8,0.62,0.3); }
  else if(m==M_BOOT){ c=vec3(0.03,0.026,0.03); g=0.92; }
  else if(m==M_CIG){ float s=dot(q-CIG_F,CIG_D); c=s<0.022?vec3(0.84,0.57,0.33)*(0.9+0.2*step(0.5,hash13(floor(q*900.)))):(s<0.074?vec3(0.95,0.94,0.9):(s<0.08?vec3(0.5,0.49,0.47):vec3(0.9,0.3,0.08))); }
  else if(m==M_GOLD){ c=vec3(0.9,0.68,0.3)*(0.75+0.35*step(0.5,fract(length(q)*260.))); g=0.9; }
  else if(m==M_SILVER){ c=vec3(0.78,0.78,0.8); g=0.9; }
  else if(m==M_VELVET){ c=vec3(0.02,0.02,0.025); g=0.1; }
  else if(m==M_BAG){ c=vec3(0.05,0.045,0.05)*(0.85+0.3*vnoise(q*200.)); g=0.6; }
  return vec4(c,g); }
`;

export const CAPTURE_VERT = /* glsl */ `
out vec2 vUv;
void main(){ gl_Position=vec4(position.xy,0.,1.); }
`;

export const CAPTURE_FRAG = /* glsl */ `
precision highp float;
precision highp int;
${COMMON}
${FACADE}
${WOMAN}
${ALBEDO}
uniform vec3 uOrigin, uRight, uUp, uFwd, uSun;
uniform vec2 uHalf, uRes;
uniform float uFar;
uniform int uMode;
layout(location=0) out vec4 o0;
layout(location=1) out vec4 o1;
layout(location=2) out vec4 o2;
layout(location=3) out vec4 o3;

vec2 mapHit(vec3 p){ return uMode==0 ? mapF(p) : mapWP(p,uWPart); }
float mapAll(vec3 p){ return min(mapF(p).x, mapW(p).x); }
vec3 calcNormal(vec3 p){
  const vec2 k=vec2(1.,-1.); const float e=0.0015;
  return normalize(k.xyy*mapHit(p+k.xyy*e).x+k.yyx*mapHit(p+k.yyx*e).x+k.yxy*mapHit(p+k.yxy*e).x+k.xxx*mapHit(p+k.xxx*e).x); }
float softShadow(vec3 ro, vec3 rd){
  float res=1., t=0.02;
  for(int i=0;i<120;i++){ float h=mapAll(ro+rd*t); res=min(res,10.*h/t); if(res<0.002) return 0.; t+=clamp(h*0.8,0.006,0.25); if(t>16.) break; }
  return clamp(res,0.,1.); }
float calcAO(vec3 p, vec3 n){
  float o=0., w=1.;
  for(int i=0;i<6;i++){ float h=0.012+0.07*float(i*i)/4.; float d=mapAll(p+n*h); o+=(h-d)*w; w*=0.72; }
  return clamp(1.-1.6*o,0.,1.); }

void main(){
  vec2 uv=gl_FragCoord.xy/uRes*2.-1.;
  vec3 ro=uOrigin+uRight*uv.x*uHalf.x+uUp*uv.y*uHalf.y-uFwd*uFar;
  float t=0.; bool hit=false; vec2 h;
  for(int i=0;i<420;i++){ h=mapHit(ro+uFwd*t); if(abs(h.x)<0.0007){ hit=true; break; } t+=max(h.x*0.72,0.0004); if(t>uFar*2.) break; }
  if(!hit){ o0=vec4(0.); o1=vec4(0.); o2=vec4(0.); o3=vec4(0.); return; }
  vec3 p=ro+uFwd*t;
  vec3 n=calcNormal(p);
  if(dot(n,uFwd)>0.) n=-n;
  float m=h.y; vec4 alb; vec3 bone=vec3(0.); float emis=0.;
  if(uMode==0){ alb=albedoF(p,n,m); emis=gEmis;
    float bk=(m==M_STUCCO)?0.2:(m==M_PLINTH)?0.08:((m==M_WHITE||m==M_GRANITE||m==M_PAVE||m==M_CURB||m==M_SECTION)?0.14:0.);
    if(bk>0.){ vec3 bp=p*70.; n=normalize(n+bk*(vec3(vnoise(bp),vnoise(bp+17.3),vnoise(bp+31.7))-0.5)*2.); } }
  else {
    vec3 q=(uWInv*vec4(p,1.)).xyz; vec4 pr; vec2 hw=womanL(q,pr,uWPart); m=hw.y;
    alb=albedoW(q,m);
    if(m==M_CIG && dot(q-CIG_F,CIG_D)>0.08) emis=1.;
    float mn=min(min(pr.x,pr.y),min(pr.z,pr.w));
    if(uWPart==2){
      float s=dot(q-ELB_R,normalize(WRI_R-ELB_R)); float wf=smoothstep(-0.035,0.035,s);
      if(pr.w<=mn+1e-4 && m==M_CIG) wf=1.;
      float sw=dot(q-WRI_R,normalize(WRI_R-ELB_R)); float wh=(m==M_CIG)?1.:smoothstep(-0.016,0.008,sw);
      if(wh>0.001) bone=vec3(3.,4.,wh);
      else if(wf>0.001) bone=vec3(2.,3.,wf);
      else { float s2=dot(q-SHO_R,normalize(ELB_R-SHO_R)); bone=vec3(0.,2.,smoothstep(-0.03,0.06,s2)); }
    } else if(pr.y<=mn+1e-4){ bone=vec3(0.,1.,smoothstep(1.36,1.5,q.y)); }
    else if(q.y>1.46 && abs(q.x)<0.06){ bone=vec3(0.,1.,smoothstep(1.47,1.57,q.y)); }
  }
  float ao=calcAO(p,n);
  float sh=1.;
  o0=vec4(p,1.+alb.a);
  o1=vec4(n,ao);
  o2=vec4(alb.rgb,sh);
  o3=vec4(emis,bone);
}
`;
