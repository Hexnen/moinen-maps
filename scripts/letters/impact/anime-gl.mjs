/* LETR impact frames: the hand-drawn critical (ANIME, 1.9.43) on the graphics card. One small WebGL2 canvas of our own, never Foundry's:
   the board is only READ (its last rendered picture is copied into a texture right after it renders), so nothing of the scene, its shaders
   or its state is touched and removing the canvas is the whole undo.

   NO FREEZE. The first build was one big shader that took 3-7 s to compile. Here it is four small ones, compiled by the driver in the
   background (KHR_parallel_shader_compile: asked for in an idle moment after the scene is up, then only polled, never waited for), each
   drawn once at 8 px so that its first real drawing is not its first. Until all of it is ready, on a seat without WebGL2, after a lost
   context or a failed compile, `ready()` is false and the player shows the drawings' older 2D twins, on the same ticks.

   A blow's ink (the brush strokes, the slash, the crack) does not move, so it is laid down ONCE per blow into small textures ("fields"),
   one a frame before it is due; the drawings themselves only put ink, figures and light together. The noise is integer-hashed: the same
   strokes on every seat whatever its card. */
import { FIELDS, areaKind, lookOf, phaseOf, poseAt, reachOf } from "./anime.mjs";
import { cutFigureG, inkMapG, SIDE, SIDE_MAX } from "./cutout.mjs";
import { runSteps } from "./draw.mjs";

const MARGIN = 0.05;         // the fields reach past the view by this share (the frame's shove and turn never show their edge)
const MAX_PIX = 2.2e6, FREE_MS = 20000, MAX_BOX = 8;
const VS = `#version 300 es
void main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0,1);}`;
const HEAD = `#version 300 es
precision highp float;precision highp int;
out vec4 O;
uniform vec2 uRes,uView,uC,uD;uniform float uK,uFlip,uReach,uBall;uniform int uSeed;
const float PI=3.14159265;
float hs(uvec2 v){v=v*uvec2(1597334677u,3812015801u);uint n=(v.x^v.y^uint(uSeed)*2654435769u)*1597334677u;n^=n>>15;n*=2246822519u;n^=n>>13;return float(n>>8)/16777216.;}
float h1(float n){return hs(uvec2(uint(int(round(n*100.))),77u));}
float h2(ivec2 p){return hs(uvec2(uint(p.x),uint(p.y)));}
float vn(vec2 p){ivec2 i=ivec2(floor(p));vec2 f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h2(i),h2(i+ivec2(1,0)),f.x),mix(h2(i+ivec2(0,1)),h2(i+ivec2(1,1)),f.x),f.y);}
float fb(vec2 p){return vn(p)*.5+vn(p*2.03+7.)*.27+vn(p*4.1+3.)*.15+vn(p*8.3)*.08;}
float lum(vec3 c){return dot(c,vec3(.299,.587,.114));}
vec2 frag(){vec2 f=gl_FragCoord.xy;if(uFlip>.5)f.y=uRes.y-f.y;return f*uView/uRes;}
`;
/* the ink of one drawing: r = the brush, g = where a thrown shadow has run dry (1 = solid) */
const FS_INK = HEAD + `
uniform int uMode;uniform float uDraw;uniform vec4 uS0[2];uniform vec2 uS1[2];
float strokes(vec2 q,float N,float r0,float r1,float wd,float id,float dens){
  float r=length(q),a=atan(q.y,q.x);a+=(vn(vec2(r*.0022,id*9.))-.5)*.05;
  float x=(a/(2.*PI)+.5)*N,ci=floor(x),m=0.;
  for(int k=-1;k<=1;k++){float c=mod(ci+float(k),N),s=c+id*61.7;
    float mid=ci+float(k)+.5+(h1(s+.3)-.5)*.8,off=(x-mid)/N*2.*PI*r,L=r-mix(r0,r1,pow(h1(s+.7),1.3));
    float w=wd*(.25+1.6*pow(h1(s+.9),2.2))*(1.-exp(-max(L,0.)/170.))*(1.+L*.0016),sg=off<0.?-1.:1.;
    float e=(vn(vec2(L*.006,s*3.1+sg*2.))-.5)*w*.55+(vn(vec2(L*.05,s*5.+sg*3.))-.5)*min(w*.22,3.);
    float d=w+e-abs(off),dry=fb(vec2(off/max(w,1.)*5.+s*13.,L*.0042+s));
    float b=smoothstep(-.8,.8,d)*smoothstep(.0,.03,dry-mix(.12,.40,smoothstep(.25,1.,abs(off)/max(w,1.)))*smoothstep(60.,500.,L));
    m=max(m,h1(s)>dens||L<0.?0.:b);}
  return m;}
vec2 ink(vec2 p){
  vec2 q=(p-uC)/uK,n=vec2(-uD.y,uD.x);float r=length(q),k=0.,g=1.,x=dot(q,n),y=dot(q,uD);
  for(int i=0;i<2;i++)if(uS0[i].x>0.)k=max(k,strokes(q,uS0[i].x,uS0[i].y,uS0[i].z,uS0[i].w,uS1[i].x,uS1[i].y));
  if(uMode==1){                                           // black, one crack of light across the blow, needles of light out of it
    y+=x*x*.00009*(h1(5.)>.5?1.:-1.)+x*(h1(6.)-.5)*.16;
    float w=2.2*max(0.,1.-abs(x)/760.)+30.*pow(max(0.,1.-abs(x)/430.),3.);w*=.82+.36*vn(vec2(x*.03,sign(y)*3.));k=smoothstep(-.7,.7,w-abs(y));
    float N=44.,a=atan(q.y,q.x)/(2.*PI)*N,ci=floor(a),u=abs(fract(a)-.5)*2.,len=90.+420.*pow(h1(ci+200.),3.);
    k=max(k,step(.45,h1(ci+260.))*step(r,len)*smoothstep(-.05,.05,(1.-r/len)*min(.5,26./max(r,1.))-u));}
  if(uMode==2||uMode==4)g=smoothstep(.0,.05,fb(vec2(atan(x,abs(y))*46.,r*.0035+uDraw*5.))-mix(.0,.62,smoothstep(150.,950.,r)));
  if(uMode==3){                                           // a slash of white through both of them, dry on its way out
    float w=(y>0.?96.+y*.30:96.-y*.06);w*=.84+.32*fb(vec2(y*.006,2.+sign(x)*3.));
    float e=(vn(vec2(y*.0045,9.+sign(x)*5.))-.5)*70.-46.*smoothstep(.45,.75,vn(vec2(y*.0036,abs(x)*.16+sign(x)*40.)))-(vn(vec2(y*.02,abs(x)*.35))-.5)*9.;
    float yy=x/w,b=smoothstep(-.8,.8,w+e-abs(x))*smoothstep(.0,.03,fb(vec2(yy*17.+3.,y*.0028))-mix(.02,.47,smoothstep(120.,760.,abs(y)))*(.45+.55*abs(yy)));
    k=max(k,b);g=smoothstep(.0,.04,fb(vec2(yy*15.,y*.004+4.))-mix(.05,.66,smoothstep(90.,560.,y)))*step(0.,y);}
  if(uMode==5){                                           // waves round the figure: each one a circle drawn in one go of the brush, full where it starts, dry where it runs out
    vec2 e=q/max(r,1.);float w=r+((fb(e*1.3+uDraw*7.+3.)-.5)*170.+(vn(e*3.1+uDraw*3.)-.5)*34.)*smoothstep(60.,420.,r);
    float s=4.7*log(1.+max(w,0.)/125.)+uDraw*.5,ci=floor(s);
    for(int j=-1;j<=1;j++){float id=ci+float(j),px=(125.+max(w,0.))/4.7,c=(s-id-.5-(h1(id*3.+uDraw*9.+2.)-.5)*.3)*px;
      float u=fract(atan(q.y,q.x)/(2.*PI)+h1(id*7.+41.+uDraw*5.)),dir=h1(id+3.)>.5?u:1.-u;
      float wd=px*(.16+.22*h1(id+31.+uDraw*9.))*smoothstep(0.,.035,dir)*(1.15-.75*smoothstep(.15,.95,dir))*smoothstep(1.,.93,dir)*(.8+.4*vn(vec2(dir*9.,id*5.)));
      float ed=wd+(vn(vec2(dir*r*.09,id*3.+sign(c)))-.5)*min(wd*.35,5.)-abs(c),dry=fb(vec2(c/max(px*.16,1.)*3.4+id*7.,dir*(5.+id*1.6)));
      k=max(k,step(3.,id)*smoothstep(-.8,.8,ed)*smoothstep(.0,.05,dry-mix(.10,.66,smoothstep(.2,1.,dir))*(.55+.45*smoothstep(.1,1.,abs(c)/max(wd,1.)))));}
    }
  if(uMode==6){                                           // one thin line through everything, a few hairs thrown along it
    float L=abs(y),w=mix(19.,3.,smoothstep(0.,1000.,L))*(.75+.5*vn(vec2(y*.012,4.)));k=smoothstep(-.7,.7,w-abs(x+(vn(vec2(y*.004,8.))-.5)*5.));
    for(int i=0;i<2;i++){float g0=i==0?17.:43.,ci=floor(x/g0),m=0.;
      for(int j=-1;j<=1;j++){float c=ci+float(j),s=c*3.7+float(i)*91.,o=x-(c+.5+(h1(s)-.5)*.7)*g0,a0=(h1(s+.3)-.5)*1500.,ln=120.+520.*h1(s+.6);
        float t=(y-a0)/ln,b=(1.-t*t)*(i==0?2.4:6.)*(.35+h1(s+.9));m=max(m,step(h1(s+.2),.7*exp(-abs(x)/(i==0?210.:460.)))*smoothstep(-.5,.7,b-abs(o)));}
      k=max(k,m);}}
  if(uMode==7){                                           // the first light of a blast: rays out of the ball, a few broad, many thin, none alike
    float b=uBall/uK;
    for(int j=0;j<2;j++){float N=j==0?26.:118.,a=atan(q.y,q.x)/(2.*PI)*N,ci=floor(a);
      for(int i=-1;i<=1;i++){float s=mod(ci+float(i),N)+float(j)*300.,c=ci+float(i)+.5+(h1(s+.1)-.5)*.7,L=b*(1.2+(j==0?2.6:3.4)*pow(h1(s+.4),j==0?1.6:2.6));
        float off=abs(a-c)/N*2.*PI*r,w=(j==0?b*.17:b*.045)*(.4+1.1*h1(s+.8))*pow(max(0.,1.-r/L),.7);
        k=max(k,step(h1(s+.6),j==0?.62:.7)*smoothstep(-.8,.8,w+(vn(vec2(r*.03,s*3.))-.5)*w*.5-off)*step(.01,w));}}}
  if(uMode==8){vec2 e=q/max(r,1.);g=smoothstep(.0,.05,fb(e*34.+r*.0016+uDraw*5.)-mix(.0,.6,smoothstep(150.,900.,r)));}
  return vec2(k,g);}
void main(){vec2 c=vec2(0),s=uView/uRes;for(int i=0;i<4;i++){vec2 o=vec2(i==0?-.125:i==1?.375:i==2?.125:-.375,i==0?-.375:i==1?-.125:i==2?.375:.125);c+=ink((gl_FragCoord.xy+o)*s-uView*${(MARGIN / (1 + 2 * MARGIN)).toFixed(6)});}O=vec4(c*.25,0,1);}`;
/* one figure at its place: r = its light, g = its outline; the struck one folds round the blow */
const FS_FIG = HEAD + `
uniform sampler2D uF;uniform vec4 uB;uniform vec2 uSz;uniform float uBend;
void main(){vec2 p=frag(),q=p-uB.xy,n=vec2(-uD.y,uD.x);float R=max(uSz.x,uSz.y)*.5,a=dot(q,n)/R;
  q-=uD*uBend*(1.-1.9*a*a)*smoothstep(1.7,.6,length(q)/R);
  float c=cos(uB.z),s=sin(uB.z);q=vec2(c*q.x+s*q.y,-s*q.x+c*q.y)/uSz;q.x*=uB.w;vec2 u=q+.5;
  if(u.x<=0.||u.y<=0.||u.x>=1.||u.y>=1.)discard;vec4 f=texture(uF,u);O=vec4(f.r*f.g,f.g,0,f.g);}`;
/* a drawing put together */
const FS_ART = HEAD + `
uniform sampler2D uI,uT,uO,uMap;uniform vec2 uShove,uTc,uAc;uniform float uZoom,uSlip,uGain,uHasT,uHasA,uRT,uRA,uSide,uDraw,uGrow,uShL;uniform vec4 uFig[8];uniform int uFigN;uniform int uMode;
vec2 fT(vec2 p){vec2 f=texture(uT,p/uView).rg;return vec2(f.r/max(f.g,.01),f.g);}
vec2 fO(vec2 p){vec2 f=texture(uO,p/uView).rg;return vec2(f.r/max(f.g,.01),f.g);}
float solid(vec2 p){return max(texture(uT,p/uView).g,texture(uO,p/uView).g);}
float ring(vec2 p,float w){float m=0.;for(int i=0;i<12;i++){float a=float(i)*PI/6.;m=max(m,solid(p+vec2(cos(a),sin(a))*w));}return smoothstep(.4,.6,m);}
float thrown(vec2 p,vec2 c,float R,float side){           // a lamp just before the body, its shadow behind it, torn like a dry brush
  vec2 L=c-uD*side*R*2.1,v=p-L;float r=length(v)/uK,hit=0.;vec2 e=normalize(v+.001),m=vec2(-e.y,e.x);
  float ang=atan(dot(v,vec2(-uD.y,uD.x)),dot(v,uD)*side);
  e=normalize(e+m*((vn(vec2(ang*70.,r*.0032+side*4.))-.5)*.13+(vn(vec2(r*.012,side*9.))-.5)*.02)*smoothstep(170.,480.,r));
  float far=min(length(v),R*3.9);
  for(int i=0;i<72;i++){vec2 u=(L+e*mix(R*.7,far,float(i)/71.))/uView;hit=max(hit,side>0.?textureLod(uT,u,2.).g:textureLod(uO,u,2.).g);}
  return length(v)<R*.7?0.:smoothstep(.22,.42,hit);}
float mapInk(vec2 p,float mean,float t,float lod){return 1.-smoothstep(-.02,.02,lum(textureLod(uMap,p/uView,lod).rgb)*mean-t);}
/* a blast: its point is the lamp. Each figure throws one shadow straight away from it (xy = the figure, z = its half width, w = how fast the
   shadow widens), laid down with a dry brush: every hair of it runs out at its own length */
float away(vec2 p){float h=0.;vec2 w=p-uC;for(int i=0;i<8;i++){if(i>=uFigN)break;vec4 g=uFig[i];vec2 v=g.xy-uC;float d=max(length(v),1.);vec2 e=v/d;float a=dot(w,e)-d;if(a<0.)continue;
  float b=dot(w,vec2(-e.y,e.x)),n=float(i)*7.3,m=(g.z+a*g.w)*(1.+(vn(vec2(sign(b)*3.+n,a/uK*.011))-.5)*.22),y=b/m;
  h=max(h,smoothstep(1.,1.-2.5/m,abs(y))*smoothstep(.03,-.03,a/uShL-.62-.9*(fb(vec2(y*5.+n,n+a/uK*.0011))-.42)+.25*y*y));}return h;}
void main(){
  vec2 p=(frag()-uShove-uC)/uZoom+uC,n=vec2(-uD.y,uD.x);p-=uD*uSlip*sign(dot(p-uC,n));vec2 q=p-uC;float r=length(q)/uK;
  vec2 I=texture(uI,(p/uView+${MARGIN.toFixed(4)})/${(1 + 2 * MARGIN).toFixed(4)}).rg,t=fT(p),o=fO(p);
  float T=smoothstep(.4,.6,t.y),A=smoothstep(.4,.6,o.y),F=max(T,A),k=I.r;
  vec3 pap=vec3(.965,.955,.93),ink=vec3(.022,.02,.035),c;float f=0.;
  if(uMode>4){
    vec2 e=q/max(length(q),1.);bool fire=uBall>0.;f=fire?away(p)*(uMode==5?1.:I.g):0.;
    float edge=(vn(e*5.+uDraw*3.)-.5)*.16+(vn(e*37.+uDraw)-.5)*.03,ball=fire?smoothstep(.02,-.02,length(q)/uBall-(uMode==5?.82:uMode==7?.55+2.6*pow(fb(e*34.+r*.0012),2.5):1.04)-edge):0.;
    float mean=uGain<.5?1.:clamp(.42/max(.04,lum(textureLod(uMap,vec2(.5),20.).rgb)),.5,5.),x=uReach>0.?length(q)/uReach:0.,ray=fb(e*26.+r*.0016)-.5;
    float m=1.;vec3 sc=vec3(0);                              // sc = the map itself as this light leaves it (a blast smaller than the view)
    if(uReach>0.){vec3 col=textureLod(uMap,p/uView,0.).rgb;float L=lum(col)*mean,y=max(0.,x-ray*.30*smoothstep(.1,.5,x)),t=smoothstep(.30,1.,y);
      if(uMode==5)sc=mix(ink,mix(vec3(lum(col)),col,t),smoothstep(.12,1.15,y)*mix(smoothstep(.10,.42,L),1.,t));
      else sc=mix(vec3(clamp((L+1.15*pow(max(0.,1.-y),1.25)-.5)*mix(26.,1.,smoothstep(.1,.9,y))+.5,0.,1.))*pap,col,t);
      sc=mix(sc,uMode==5?pap:ink,I.r*(1.-smoothstep(.35,1.,x)));m=max(1.-smoothstep(1.,1.12,x),max(F,ring(p,3.2*uK)));}
    if(uMode==5){k=fire?max(k,ball):k;k*=1.-f;c=mix(ink,pap,k);c=mix(c,ink,F);c=mix(c,pap,ring(p,2.2*uK)*(1.-F)*(1.-k));c=mix(c,pap,max(T*smoothstep(.40,.50,t.x),A*smoothstep(.40,.50,o.x)));
      if(uReach>0.){c=mix(sc,ink,f*(1.-smoothstep(.4,.9,x)));c=mix(c,ink,F);c=mix(c,pap,ring(p,2.2*uK)*(1.-F));c=mix(c,pap,max(T*smoothstep(.40,.50,t.x),A*smoothstep(.40,.50,o.x)));c=mix(c,pap,ball*(1.-F));}}
    else{
      float dk=0.;
      if(uGain>.5){float len=min(length(q)*.30,150.*uK),lod=max(1.5,log2(max(1.,len/24.))+.7);   // the map's own darks, drawn out away from the point like shadows
        for(int i=0;i<24;i++){float h=float(i)/23.;vec2 s=p-e*len*h;dk=max(dk,mapInk(s,mean,mix(-.12,.30,smoothstep(200.,760.,r))-.10*h,mix(1.5,lod,min(1.,h*5.))));}}
      k=max(max(k,f),dk*smoothstep(uBall/uK*1.1,uBall/uK*1.9+40.,r));
      if(uGrow<.5&&fire)k=max(k,smoothstep(-20.,20.,r-520.-ray*760.));       // the first instant: the light is still on its way out
      k=max(k*(1.-ball),f);
      if(uMode==6){c=mix(pap,ink,k);c=mix(c,pap,ring(p,3.2*uK));c=mix(c,ink,F);c=mix(c,pap,max(T*smoothstep(.37,.47,t.x),A*smoothstep(.37,.47,o.x-.0004*r)));}
      else{c=mix(vec3(.07,.13,.80),ink,I.r*(1.-ball));c=mix(c,pap,ball);c=mix(c,ink,f);c=mix(c,ink,ring(p,7.*uK));c=mix(c,pap,ring(p,3.2*uK));c=mix(c,ink,F);
        c=mix(c,pap,max(T*(1.-smoothstep(.37,.47,t.x)),A*(1.-smoothstep(.37,.47,o.x))));}
      /* ... the map burnt out to white at the point, itself again at the end of the reach: no edge anywhere; only the shadows are hard */
      if(uReach>0.&&uMode==6){c=mix(sc,ink,f*(1.-smoothstep(.45,1.05,x-ray*.3)));c=mix(c,pap,ball*(1.-f));c=mix(c,pap,ring(p,3.2*uK));c=mix(c,ink,F);c=mix(c,pap,max(T*smoothstep(.37,.47,t.x),A*smoothstep(.37,.47,o.x-.0004*r)));}
    }
    O=vec4(c*m,m);return;}
  if(uMode!=1){if(uHasT>.5)f=thrown(p,uTc,uRT,1.);if(uHasA>.5&&uMode!=3)f=max(f,thrown(p,uAc,uRA,-1.));f*=I.g;}
#define LIT(lo,sl) max(T*smoothstep(lo-.05,lo+.05,t.x-sl*r),A*smoothstep(lo-.05,lo+.05,o.x-sl*r))
  if(uMode==1){c=mix(ink,pap,k);c=mix(c,ink,F);c=mix(c,pap,ring(p,2.2*uK)*(1.-F));c=mix(c,pap,LIT(.44,.0022));}
  else if(uMode==2){                                     // the map's own darks as ink, measured against the board's mean light (its smallest mip)
    float m=uGain<.5?9.:lum(textureLod(uMap,p/uView,1.5).rgb)*clamp(.42/max(.04,lum(textureLod(uMap,vec2(.5),20.).rgb)),.5,5.);
    k=max(max(k,f),1.-smoothstep(-.02,.02,m-mix(-.1,.34,smoothstep(260.,900.,r))));c=mix(pap,ink,k);
    c=mix(c,pap,ring(p,3.2*uK));c=mix(c,ink,F);c=mix(c,pap,LIT(.42,.0016));}
  else if(uMode==3){k*=1.-f;c=mix(ink,pap,k);c=mix(c,ink,ring(p,2.4*uK));c=mix(c,pap,LIT(.42,0.));}
  else{vec3 blu=vec3(.07,.13,.80);                        // the negative: the light itself turned deep blue, night torn into it, both cut out of white
    c=mix(blu,ink,k);
    c=mix(c,ink,f);c=mix(c,ink,ring(p,7.*uK));c=mix(c,pap,ring(p,3.2*uK));c=mix(c,ink,F);
    c=mix(c,pap,max(T*(1.-smoothstep(.37,.47,t.x)),A*(1.-smoothstep(.37,.47,o.x))));}
  O=vec4(c,1);}`;
/* the live scene, bent */
const FS_SCENE = HEAD + `
uniform sampler2D uI,uMap;uniform vec2 uShove,uTc,uAc,uMT,uMA;uniform float uZoom,uPinch,uRingR,uRingA,uRingW,uStretch,uSat,uDim,uInk,uSplit,uRT,uRA,uBend;
uniform vec4 uRip;uniform float uSlip;uniform vec4 uBox[${MAX_BOX}];uniform int uBoxN,uBodyN;uniform vec4 uST,uSA;
vec4 at(vec2 p){return texture(uMap,p/uView);}
/* a body moved away leaves the ground, not a second body: what would be read from its old place is read from round it */
/* how far from its middle, 1 = its edge: a coin by a circle, a card by its own box as it is turned (S: half sides / R, turn, 1 = a card). By a circle the corners of a square token were ground too: it was cut round */
float outBy(vec2 v,float R,vec4 S){if(S.w<.5)return length(v)/R;float c=cos(S.z),z=sin(S.z);vec2 a=abs(vec2(v.x*c+v.y*z,v.y*c-v.x*z))/S.xy;return max(a.x,a.y)/R;}
vec2 off(vec2 s,vec2 c,float R,float d,vec4 S,vec2 M){vec2 v=s-c;float l=outBy(v,R,S);return l<1.7?mix(s,c+v/max(l,.02)*mix(1.12,1.7,l/1.7),smoothstep(1.,1.12,d)*smoothstep(0.,.08*R,length(M))):s;}   // one who has not moved has left no place
void main(){
  vec2 p0=(frag()-uShove-uC)/uZoom+uC,n=vec2(-uD.y,uD.x);float side=dot(p0-uC,n);vec2 p=p0-uD*uSlip*sign(side),q=p-uC,q1=q/uK;float r=length(q1),keep=1.,word=1.;
  for(int i=0;i<${MAX_BOX};i++){if(i>=uBoxN)break;vec2 e=max(abs(p0-uBox[i].xy)-uBox[i].zw,0.);float w=max(24.*uK,min(uBox[i].z,uBox[i].w)*.9);keep=min(keep,smoothstep(0.,w,length(e)));if(i>=uBodyN)word=min(word,smoothstep(0.,14.*uK,length(e)));}
  vec2 s=p;                                               // the bodies are moved whole; the ground round them gives
  float dT=uRT>0.?outBy(p-uTc-uMT,uRT,uST):99.,dA=uRA>0.?outBy(p-uAc-uMA,uRA,uSA):99.;
  if(uRT>0.){vec2 v=p-uTc-uMT;float a=dot(v,n)/uRT,g=smoothstep(2.7,1.1,dT)*smoothstep(1.02,1.3,dA);s-=(uMT+uD*uBend*(1.-1.9*a*a)*smoothstep(1.5,.6,length(v)/uRT))*g;}
  if(uRA>0.)s-=uMA*smoothstep(2.7,1.1,dA)*smoothstep(1.02,1.3,dT);
  s+=q*uPinch*exp(-r*r/(560.*560.))*keep;
  s-=uD*uStretch*dot(q,uD)*exp(-abs(dot(q1,n))/320.)*keep;
  float x=(r*uK-uRingR)/uRingW,lens=exp(-x*x)*keep;s+=q/max(length(q),1.)*uRingA*lens*(x*1.6+.55);
  if(uRT>0.)s=off(s,uTc,uRT,dT,uST,uMT);if(uRA>0.)s=off(s,uAc,uRA,min(dA,dT*step(.01,uRT)+99.*step(uRT,.01)),uSA,uMA);
  float rp=r/uRip.y-uRip.z,rk=uRip.x*exp(-r/uRip.w)*smoothstep(0.,60.,r)*keep;s+=q/max(length(q),1.)*sin(rp)*rk;
  s=mix(p0,s,word);
  for(int i=0;i<${MAX_BOX};i++){if(i>=uBoxN)break;if(i>=uBodyN)s=mix(p0,s,smoothstep(0.,10.*uK,length(max(abs(s-uBox[i].xy)-uBox[i].zw,0.))));}   // ... and no neighbour shows a second, bent copy of the word
                                         // under a kept word nothing moves, a body neither: its copy on top stands still
  vec2 o=q/max(length(q),1.)*uSplit*smoothstep(20.,600.,r)*keep;vec4 c=at(s);
  if(uSplit>.3){c.r=at(s+o).r;c.b=at(s-o).b;}
  float far=uReach>0.?smoothstep(.8,1.5,length(q)/uReach):0.;   // a blast greys and darkens what its light reached
  c.rgb=mix(vec3(lum(c.rgb)),c.rgb,max(uSat,far));c.rgb+=lens*(-x)*.16*min(uRingA/(30.*uK),1.)*c.a;
  c.rgb*=1.+cos(rp)*.10*rk/(30.*uK);
  c.rgb=mix(c.rgb,vec3(.022,.02,.035),smoothstep(3.*uK,1.2*uK,abs(side))*min(abs(uSlip)/(5.*uK),1.)*word*c.a);
  c.rgb*=1.-uDim*(.35+.65*smoothstep(150.,1000.,r))*(1.-far);
  if(uInk>0.){float b=texture(uI,(p/uView+${MARGIN.toFixed(4)})/${(1 + 2 * MARGIN).toFixed(4)}).r*smoothstep(-20.,20.,r-mix(1000.,430.,uInk))*(1.-far);c=mix(c,vec4(.022,.02,.035,1),b);}
  O=c;}`;

const PROGS = { ink: FS_INK, fig: FS_FIG, art: FS_ART, scene: FS_SCENE };
const idle = (fn, timeout = 2000) => (globalThis.requestIdleCallback ? requestIdleCallback(fn, { timeout }) : setTimeout(fn, 50));

/* a token picture's figure texture source: { w, h, px (RGBA: light, outline) }, worked out once per picture, in steps */
const CUTS = new WeakMap();
const sideOf = (s) => Math.min(SIDE_MAX, Math.max(SIDE, Math.round(Number(s.side)) || SIDE));   // 1.9.46: spec.detail
const cutKey = (s) => `${s.sx},${s.sy},${s.sw},${s.sh}${sideOf(s) > SIDE ? `@${sideOf(s)}` : ""}`;
export function* figureG(s) {
  if ( !s?.src || typeof s.src !== "object" ) return null;
  let m = CUTS.get(s.src); if ( !m ) { m = new Map(); CUTS.set(s.src, m); }
  const key = cutKey(s); if ( m.has(key) ) return m.get(key);
  let out = null;
  try {
    const k = Math.min(1, sideOf(s) / Math.max(s.sw, s.sh)), w = Math.max(2, Math.round(s.sw * k)), h = Math.max(2, Math.round(s.sh * k));
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d", { willReadFrequently: true }); x.imageSmoothingQuality = "high"; x.drawImage(s.src, s.sx, s.sy, s.sw, s.sh, 0, 0, w, h);
    yield;
    const d = x.getImageData(0, 0, w, h).data; c.width = 0; yield;
    const f = yield* cutFigureG(d, w, h), ink = yield* inkMapG(d, f.mask, w, h, sideOf(s) > SIDE), px = new Uint8Array(w * h * 4);
    for ( let i = 0; i < w * h; i++ ) { px[i * 4] = ink[i]; px[i * 4 + 1] = f.mask[i]; px[i * 4 + 3] = 255; }
    out = { w, h, px, kind: f.kind, cut: f.cut };
  } catch { out = null; }   // a picture that may not be read (another origin): the blow is drawn without this figure
  if ( !m.has(key) ) m.set(key, out);
  return m.get(key);
}

export function createAnime(stats = {}) {
  let gl = null, el = null, state = "none", P = {}, vao = null, ext = null, owner = null, freeT = 0, bootT = 0;
  let size = null, map = null, mapOk = false, mapMip = false, figs = new Map();
  const fields = new Map(), rt = {};
  const S = stats.anime = { state: "none", bootMs: 0, readyMs: null, copyMs: 0, copies: 0, draws: 0, drawMax: 0, fail: null };
  const setState = (s, why = null) => { state = S.state = s; if ( why ) S.fail = String(why).slice(0, 200); };

  /* ---------- the programs, in the background ---------- */
  function boot() {
    if ( state !== "none" || typeof document === "undefined" || typeof globalThis.WebGL2RenderingContext === "undefined" ) return;
    setState("booting"); bootT = performance.now();
    idle(() => {
      const t = performance.now();
      try {
        el = document.createElement("canvas"); el.width = el.height = 8; el.className = "letr-anime";
        Object.assign(el.style, { position: "absolute", left: "0", top: "0", width: "100%", height: "100%", display: "none" });
        gl = el.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: "high-performance", failIfMajorPerformanceCaveat: true });
        if ( !gl ) { setState("off", "no WebGL2"); return; }
        el.addEventListener("webglcontextlost", (e) => { e.preventDefault(); drop(); setState("lost", "context lost"); });
        el.addEventListener("webglcontextrestored", () => { compile(); });
        compile();
      } catch ( err ) { setState("off", err?.message ?? err); }
      S.bootMs = +(performance.now() - t).toFixed(1);
    });
  }
  function drop() { P = {}; map = null; mapOk = false; size = null; figs = new Map(); fields.clear(); for ( const k in rt ) delete rt[k]; owner = null; }
  function compile() {
    setState("compiling"); ext = gl.getExtension("KHR_parallel_shader_compile"); vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const todo = Object.entries(PROGS), wait = [];
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const vs = sh(gl.VERTEX_SHADER, VS);
    const next = () => {   // one program asked for per idle moment; its status is read only when the driver says it is done
      if ( state !== "compiling" ) return;
      const e = todo.shift();
      if ( e ) { const p = gl.createProgram(), fs = sh(gl.FRAGMENT_SHADER, e[1]); gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p); wait.push([e[0], p, fs]); idle(next); return; }
      poll();
    };
    const poll = () => {
      if ( state !== "compiling" ) return;
      if ( ext && wait.some(([, p]) => !gl.getProgramParameter(p, ext.COMPLETION_STATUS_KHR)) ) { setTimeout(poll, 60); return; }
      idle(() => finishOne());
    };
    const finishOne = () => {
      if ( state !== "compiling" ) return;
      const e = wait.shift();
      if ( !e ) { setState("ready"); S.readyMs = Math.round(performance.now() - bootT); return; }
      const [name, p, fs] = e;
      if ( !gl.getProgramParameter(p, gl.LINK_STATUS) ) { setState("off", `${name}: ${gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(p)}`); console.warn(`LETR | the anime critical's shader did not compile (${name}); its 2D twins are shown`, S.fail); return; }
      const u = {};
      for ( let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++ ) { const a = gl.getActiveUniform(p, i), k = a.name.replace("[0]", ""); u[k] = [gl.getUniformLocation(p, a.name), a.type]; }
      P[name] = { p, u };
      try { first(name); } catch {}
      idle(finishOne);
    };
    idle(next);
  }
  /* the first drawing of a program builds its last part in the driver (live: 420 ms in the first blow of a page): every program is drawn
     here the way a blow draws it (the same targets, picture formats, mips and blending), small, nothing shown */
  function first(name) {
    const a = tex(8, 8, name === "ink" ? gl.RG8 : gl.RGBA8, name === "fig"), one = tex(4, 4, gl.RGBA8, true), rg = tex(8, 8, gl.RG8, false);
    gl.bindTexture(gl.TEXTURE_2D, one.t); gl.generateMipmap(gl.TEXTURE_2D);
    const v = { uRes: [8, 8], uView: [8, 8], uC: [4, 4], uD: [1, 0], uK: 1, uSz: [8, 8], uB: [4, 4, 0, 1], uZoom: 1, uRingW: 1, uGain: 1, uHasT: 1, uHasA: 1, uRT: 2, uRA: 2, uInk: 1, uSplit: 1, uRip: [1, 1, 0, 1], uSlip: 1, uReach: 4, uBall: 2 }, t = { uI: rg, uT: one, uO: one, uMap: one, uF: one };
    if ( name === "ink" || name === "fig" ) {
      target(a); if ( name === "fig" ) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
      for ( const m of name === "ink" ? [0, 1, 2, 3, 4, 5, 6, 7, 8] : [0] ) use(name, { ...v, uMode: m }, t);
      gl.disable(gl.BLEND); if ( name === "fig" ) { gl.bindTexture(gl.TEXTURE_2D, a.t); gl.generateMipmap(gl.TEXTURE_2D); }
    } else { target(null); for ( const m of name === "art" ? [1, 2, 3, 4, 5, 6, 7] : [0] ) use(name, { ...v, uMode: m }, t); }
    gl.flush();
    free(a); free(one); free(rg);
  }

  /* ---------- small WebGL ---------- */
  function tex(w, h, fmt, mip) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, mip ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1, fmt, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { t, w, h, fb: null };
  }
  const free = (x) => { if ( !x ) return; if ( x.fb ) gl.deleteFramebuffer(x.fb); gl.deleteTexture(x.t); };
  function target(x) {
    if ( !x ) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, el.width, el.height); return; }
    if ( !x.fb ) { x.fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, x.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, x.t, 0); }
    else gl.bindFramebuffer(gl.FRAMEBUFFER, x.fb);
    gl.viewport(0, 0, x.w, x.h);
  }
  function use(name, vals, texs) {
    const { p, u } = P[name]; gl.useProgram(p);
    for ( const k in vals ) {
      const a = u[k]; if ( !a ) continue; const v = vals[k], [l, t] = a;
      if ( t === gl.FLOAT ) gl.uniform1f(l, v); else if ( t === gl.FLOAT_VEC2 ) gl.uniform2fv(l, v); else if ( t === gl.FLOAT_VEC4 ) gl.uniform4fv(l, v); else gl.uniform1i(l, v);
    }
    let i = 0; for ( const k in texs ) { const a = u[k]; if ( !a ) continue; gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, texs[k]?.t ?? null); gl.uniform1i(a[0], i++); }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /* ---------- one blow ---------- */
  /* env = the player's env (index.mjs envOf); what the drawings need is read from it: the view, the contact, the direction, the figures */
  function session(h, track, boxes, point = null) {
    const e = h.env, U = Math.min(e.W, e.H) / 900, T = e.figs.find((g) => g.role === "target" && !g.word) ?? null, A = e.figs.find((g) => g.role === "from") ?? null;
    const rOf = (g) => (g ? Math.max(Math.abs(g.sil.w), Math.abs(g.sil.h)) / 2 : 0), RT = rOf(T), RA = rOf(A);
    /* no direction told (a hidden striker, a blow from nowhere): one from the seed, the same whoever is hidden */
    const a = e.dir ?? ((h.plan.seed % 628) / 100), D = [Math.cos(a), Math.sin(a)];
    const above = e.above === true;   // 1.9.46: the show lies OVER the map: the map is never read, a drawing takes the whole view, nothing of the board is bent
    const area = areaKind(h.plan.kind), reach = area && !above ? reachOf(h.plan.step, e.R, e.W, e.H) : 0, diag = Math.hypot(e.W, e.H);
    const k = area && above ? 1.5 * U : area ? Math.max(0.3 * U, Math.min(1.5 * U, reach / 620)) : RT > 0 ? Math.max(0.6 * U, Math.min(1.7 * U, RT / 70)) : U;
    const gap = A ? Math.max(0, (T ? Math.hypot(T.cx - A.cx, T.cy - A.cy) - RT * 0.8 : Math.hypot(e.cx - A.cx, e.cy - A.cy) - (e.R || 0) - RA * 0.2) - RA * 0.8) : 0;
    const X = { h, e, D, k, RT, RA, T, A, gap, mag: h.plan.magnitude, kind: h.plan.kind, inward: h.spec?.inward === true, C: T && (h.plan.kind === "stress" || h.plan.frames.some((f) => f.type === "ripple")) ? [e.cx, e.cy] : area ? [e.ax, e.ay] : [e.hx, e.hy], area, reach: reach >= diag ? 0 : reach, big: area && !above ? Math.min(1, reach / (0.6 * diag)) : 1, above, ball: h.plan.kind === "blast" ? Math.max(e.R, 26 * k) : 0, calmShove: area && h.spec?.punch === false, done: new Set(), cutAt: null, off: null, track, boxes, point: area ? point : null };
    X.need = [...new Set(h.plan.frames.map((f, i) => lookOf(f, i, h.plan.kind).field).filter(Boolean)), ...(h.plan.frames.some((f) => f.type === "wind") ? ["windA", "windB"] : [])];
    return X;
  }
  /* this blow takes the canvas (one impact shows at a time); -> false while another still has it */
  function claim(X) {
    if ( owner === X ) return true;
    if ( owner && owner.h.alive && owner.h.idx >= 0 ) return false;
    clearTimeout(freeT); owner = X; X.done.clear(); mapOk = false;
    const e = X.e, q = Math.min(globalThis.devicePixelRatio || 1, Math.sqrt(MAX_PIX / (e.W * e.H))), w = Math.max(2, Math.round(e.W * q)), hh = Math.max(2, Math.round(e.H * q));
    if ( !size || size[0] !== w || size[1] !== hh ) {
      for ( const f of fields.values() ) free(f); fields.clear(); for ( const n in rt ) { free(rt[n]); delete rt[n]; }
      size = [w, hh]; el.width = w; el.height = hh;
    }
    return true;
  }
  const base = (X, w, h, flip) => ({ uRes: [w, h], uView: [X.e.W, X.e.H], uC: X.C, uD: X.D, uK: X.k, uFlip: flip, uSeed: X.h.plan.seed & 0x7fffffff, uReach: X.reach, uBall: X.ball });   // (a map that could not be read: the whole-view drawing, never a hole)
  function field(X, name) {
    let f = fields.get(name); const [w, h] = size.map((v) => Math.round(v * (1 + 2 * MARGIN)));
    if ( !f ) { f = tex(w, h, gl.RG8, false); fields.set(name, f); }
    if ( X.done.has(name) ) return f;
    X.done.add(name);
    const d = FIELDS[name], s0 = [0, 0, 0, 0, 0, 0, 0, 0], s1 = [0, 0, 0, 0];
    d.sets.forEach(([N, r0, r1, wd, id, dens], i) => { s0.splice(i * 4, 4, N, r0, r1, wd); s1.splice(i * 2, 2, id, dens); });
    gl.disable(gl.BLEND); target(f);
    use("ink", { ...base(X, w, h, 0), uView: [X.e.W * (1 + 2 * MARGIN), X.e.H * (1 + 2 * MARGIN)], uMode: d.mode, uDraw: d.draw ?? 0, uS0: s0, uS1: s1 }, {});
    return f;
  }
  function figTex(g) {
    const c = runSteps(figureG(g.sil)); if ( !c ) return null;   // worked out ahead (warm, jobs); here only what is still missing
    let t = figs.get(c);
    if ( !t ) {
      if ( figs.size > 24 ) { for ( const x of figs.values() ) free(x); figs.clear(); }
      t = tex(c.w, c.h, gl.RGBA8, true); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, c.w, c.h, gl.RGBA, gl.UNSIGNED_BYTE, c.px); gl.generateMipmap(gl.TEXTURE_2D); figs.set(c, t);
    }
    return t;
  }
  /* its outline for the ground it leaves: a picture that is no coin (figureG: "alpha") is taken by its box, as it is turned now */
  const shapeOf = (g, s, R) => (g && s && R > 0 && runSteps(figureG(g.sil))?.kind === "alpha" ? [Math.max(0.05, s.w / 2 / R), Math.max(0.05, s.h / 2 / R), s.rot, 1] : [1, 1, 0, 0]);
  /* a figure where its token stands now: { x, y, rot, w, h, flip } */
  function stand(X, g) {
    const b = g.base, c = b ? X.track(g) : null; let x = g.cx, y = g.cy, rot = g.sil.rot || 0, kx = 1, ky = 1;
    if ( b && c ) { x += c.x - b.x; y += c.y - b.y; rot += c.rot - b.rot; kx = c.sx / (b.sx || 1); ky = c.sy / (b.sy || 1); }
    return { x, y, rot, w: Math.max(1, Math.abs(g.sil.w) * kx), h: Math.max(1, Math.abs(g.sil.h) * ky), flip: g.flipX ? -1 : 1 };
  }
  function layFigs(X, u) {
    const [w, h] = size, moved = (g, v) => [g.x + X.D[0] * v, g.y + X.D[1] * v];
    for ( const n of ["t", "o"] ) { rt[n] ??= tex(w, h, gl.RGBA8, true); target(rt[n]); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); const sh = [];
    for ( const g of X.e.figs ) {
      if ( g.word ) continue;   // a word is no body: its own picture lies on top of the drawing (keep)
      if ( X.reach && Math.hypot(g.cx - X.C[0], g.cy - X.C[1]) > X.reach * 0.85 ) continue;   // the blast's light does not get that far
      const t = figTex(g); if ( !t ) continue;
      const s = stand(X, g), hit = g.role === "target" || (X.area && Math.hypot(g.cx - X.C[0], g.cy - X.C[1]) < Math.max(s.w, s.h) * 0.62), at = moved(s, hit ? u.sT : g.role === "from" ? u.sA : 0);
      if ( X.area && !hit && sh.length < 8 ) sh.push([...at, Math.min(s.w, s.h) * 0.45, Math.hypot(at[0] - X.C[0], at[1] - X.C[1])]);
      if ( hit ) X.Tp = at; else if ( g.role === "from" ) X.Ap = at;
      target(rt[hit ? "t" : "o"]);
      use("fig", { ...base(X, w, h, 0), uB: [...at, s.rot + (hit ? u.turn : 0), s.flip], uSz: [s.w, s.h], uBend: hit ? u.bend : 0 }, { uF: t });
    }
    /* the light must win: many bodies close to the point throw narrower shadows (together at most a good third of the circle) */
    { const open = (q) => Math.min(q[2] / Math.max(q[3], 1), 0.32), sum = sh.reduce((a, q) => a + 2 * open(q), 0), k = Math.min(1, 1.5 / (sum || 1)); X.sh = sh.map((q) => [q[0], q[1], q[2] * (0.6 + 0.4 * k), open(q) * k]).flat(); X.shN = sh.length; while ( X.sh.length < 32 ) X.sh.push(0); }
    gl.disable(gl.BLEND);
    for ( const n of ["t", "o"] ) { gl.bindTexture(gl.TEXTURE_2D, rt[n].t); gl.generateMipmap(gl.TEXTURE_2D); }
  }
  /* the board's picture as it was just rendered */
  function copyBoard() {
    const v = globalThis.canvas?.app?.view; if ( !gl || !v?.width || state !== "ready" ) return;
    const t0 = performance.now();
    if ( !map ) { map = { t: gl.createTexture(), w: 0, h: 0 }; }
    gl.bindTexture(gl.TEXTURE_2D, map.t);
    if ( map.w !== v.width || map.h !== v.height ) {
      map.w = v.width; map.h = v.height;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);   // the bent picture reaches past the view: it goes on mirrored, no streaks
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); mapMip = false;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, v); mapOk = true; } catch ( err ) { mapOk = false; S.fail = String(err?.message ?? err); }
    S.copies++; const ms = performance.now() - t0; if ( ms > S.copyMs ) S.copyMs = +ms.toFixed(2);
  }
  function mapLight() {   // the drawing's white must not depend on how dark the map is
    if ( !mapOk ) return 0;
    gl.bindTexture(gl.TEXTURE_2D, map.t);
    if ( !mapMip ) { gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); mapMip = true; }
    return 1;
  }
  /* watch the board while this blow is near: its picture is copied right after it renders */
  function watch(X) {
    if ( X.off || X.above ) return;
    const R = globalThis.canvas?.app?.renderer; if ( !R?.on ) return;
    const onPost = () => { if ( owner === X && X.h.alive && !R.renderTexture?.current && (!R.lastObjectRendered || R.lastObjectRendered === globalThis.canvas?.stage) ) copyBoard(); };
    R.on("postrender", onPost); X.off = () => { R.off("postrender", onPost); X.off = null; };
  }
  /* one piece of the preparation, at most one a frame -> true while there is more */
  function prepStep(X) {
    if ( state !== "ready" || !claim(X) ) return false;
    if ( X.area && X.h.t0 != null && X.h.t0 - performance.now() < 90 ) watch(X);   // a blast's first drawing already lights the map: its picture is there before it
    const n = X.need.find((f) => !X.done.has(f)); if ( n ) { field(X, n); return true; }
    const g = X.e.figs.find((x) => !x._up && !x.word); if ( g ) { g._up = true; figTex(g); return true; }
    return false;
  }
  /* drawing i of the blow, t ms into it. -> { m } the camera as a CSS matrix (for what lies on top of the picture), null = nothing to show */
  function draw(X, i, t) {
    if ( state !== "ready" || !claim(X) ) return null;
    const t0 = performance.now(), fr = X.h.plan.frames, f = fr[i], L = lookOf(f, i, X.kind), ph = phaseOf(fr, i, t);
    const u = poseAt(f.type, ph, X, i);
    { const c = X.point?.(); if ( c ) X.C = c; }
    watch(X);
    if ( X.above && L.mode === 0 ) { X.last = i; return null; }   // (the caller bends its own show)
    if ( L.mode === 0 ) {
      if ( X.area && X.last != null && lookOf(fr[X.last], X.last, X.kind).mode !== 0 ) { try { const a = globalThis.canvas?.app; if ( a?.renderer && a.stage ) a.renderer.render(a.stage); } catch {} }   // the first look at the scene after the drawings: as it stands now (it may be shaking), once
      if ( !mapOk ) { try { const a = globalThis.canvas?.app; if ( a?.renderer && a.stage ) { a.renderer.render(a.stage); if ( !mapOk ) copyBoard(); } } catch {} }
      if ( !mapOk ) return null;
      const pin = [], add = (b) => { if ( b && pin.length < MAX_BOX * 4 ) pin.push((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.x1 - b.x0) / 2, (b.y1 - b.y0) / 2); };
      const S1 = {}; for ( const g of X.e.figs ) { if ( g.word || X.area ) continue; const s = stand(X, g), r = Math.max(s.w, s.h) / 2, v = g === X.T ? u.sT : g === X.A ? u.sA : 0, x = s.x + X.D[0] * v, y = s.y + X.D[1] * v; add({ x0: x - r, x1: x + r, y0: y - r, y1: y + r }); if ( g === X.T ) S1.T = s; if ( g === X.A ) S1.A = s; }
      const bodies = pin.length / 4; for ( const b of X.boxes() ) add(b);
      const n = pin.length / 4; while ( pin.length < MAX_BOX * 4 ) pin.push(0);
      const I = u.ink > 0 ? field(X, Math.floor(ph.t / 41.7) % 2 ? "windB" : "windA") : null;
      gl.disable(gl.BLEND); target(null);
      use("scene", { ...base(X, size[0], size[1], 1), uShove: u.shove, uZoom: u.zoom, uPinch: u.pinch, uRingR: u.ringR, uRingA: u.ringA, uRingW: u.ringW, uStretch: u.stretch, uSat: u.sat, uDim: u.dim, uInk: u.ink, uSplit: u.split, uSlip: u.slip, uRip: u.rip,
        uTc: S1.T ? [S1.T.x, S1.T.y] : [0, 0], uAc: S1.A ? [S1.A.x, S1.A.y] : [0, 0], uRT: S1.T ? X.RT : 0, uRA: S1.A ? X.RA : 0, uMT: [X.D[0] * u.sT, X.D[1] * u.sT], uMA: [X.D[0] * u.sA, X.D[1] * u.sA], uBend: u.bend, uBox: pin, uBoxN: n, uBodyN: bodies, uST: shapeOf(X.T, S1.T, X.RT), uSA: shapeOf(X.A, S1.A, X.RA) }, { uMap: map, uI: I ?? fields.values().next().value ?? map });
    } else if ( X.last !== i ) {   // a drawing stands still: put together once
      const I = field(X, L.field); layFigs(X, u);
      if ( X.area && !mapOk && !X.above ) { try { const a = globalThis.canvas?.app; if ( a?.renderer && a.stage ) { a.renderer.render(a.stage); if ( !mapOk ) copyBoard(); } } catch {} }
      const gain = !X.above && (L.mode === 2 || L.mode >= 5) ? mapLight() : 0;   // (nothing is ever read back from the card: a read would wait for it)
      target(null);
      use("art", { ...base(X, size[0], size[1], 1), uMode: L.mode, uShove: u.shove, uZoom: u.zoom, uSlip: u.slip, uGain: gain, ...(X.area ? { uFig: X.sh, uFigN: X.shN, uShL: X.reach ? X.reach * 0.9 : 1250 * X.k } : {}), ...(X.area && !gain ? { uReach: 0 } : {}), uDraw: i, uGrow: f.type === "blaze" ? fr.slice(0, i).filter((x) => x.type === "blaze").length : 9, uHasT: X.T && X.Tp && !L.bare ? 1 : 0, uHasA: X.A && X.Ap && !L.bare ? 1 : 0, uTc: X.Tp ?? [0, 0], uAc: X.Ap ?? [0, 0], uRT: X.RT, uRA: X.RA }, { uI: I, uT: rt.t, uO: rt.o, uMap: gain ? map : I });
    }
    X.last = i; S.draws++; const ms = performance.now() - t0; if ( ms > S.drawMax ) S.drawMax = +ms.toFixed(2);
    return { zoom: u.zoom, x: X.C[0] * (1 - u.zoom) + u.shove[0], y: X.C[1] * (1 - u.zoom) + u.shove[1] };
  }
  function end(X) {
    X.off?.(); if ( owner !== X ) return;
    owner = null; mapOk = false;
    if ( el ) { el.remove(); el.style.display = "none"; el.style.clipPath = ""; }
    clearTimeout(freeT);
    freeT = setTimeout(() => {   // the view-sized pictures do not stay in the card's memory between fights
      if ( owner || state !== "ready" ) return;
      for ( const f of fields.values() ) free(f); fields.clear(); for ( const n in rt ) { free(rt[n]); delete rt[n]; } if ( map ) { gl.deleteTexture(map.t); map = null; } size = null; el.width = el.height = 8;
    }, FREE_MS);
  }
  return { boot, ready: () => state === "ready", get state() { return state; }, get el() { return el; }, session, prepStep, draw, end, figureG };
}
