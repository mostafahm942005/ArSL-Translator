'use strict';
// Orthographic mesh renderer. The 21 input landmarks use palm lengths, +y down, -z towards the viewer.
// Rendering on demand keeps the hand usable on laptops with 3D acceleration disabled.
const HandAvatar=(()=>{
  const {hypot,sqrt,sin,cos,abs,min,max,pow,PI,round}=Math;
  const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
  const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
  const mul=(a,k)=>[a[0]*k,a[1]*k,a[2]*k];
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const length=a=>hypot(a[0],a[1],a[2]);
  const norm=a=>mul(a,1/(length(a)||1));
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const mix=(a,b,t)=>add(mul(a,1-t),mul(b,t));
  const clamp=(x,a=0,b=1)=>min(b,max(a,x));
  const perpendicular=(v,a)=>norm(sub(v,mul(a,dot(a,v))));
  const place=(p,x,u,y,v)=>[p[0]+x[0]*u+y[0]*v,p[1]+x[1]*u+y[1]*v,p[2]+x[2]*u+y[2]*v];
  const center=p=>mul(add(add(p[5],p[9]),add(p[13],p[17])),.25);
  const profile=x=>Math.sign(x)*pow(abs(x),.79);
  const azimuth=4096/(2*PI);
  const lookup=f=>Float32Array.from({length:4097},(_,i)=>f(i/azimuth));
  const cosineTable=lookup(cos),sineTable=lookup(sin);
  const palmCurve=lookup(a=>profile(cos(a)));
  const knuckles=lookup(a=>.024*cos(9*cos(a)));
  const threads=lookup(a=>.155*sin(a*58)+.065*sin(a*116));
  const nailEdge=lookup(a=>pow(abs(cos(a))/.70,3.15));
  const skinFold=lookup(a=>.007*sin(13*a)+.012*sin(6*a));
  // Alef faces the viewer knuckles-first. Depth estimated from this view
  // collapses the proximal bones into the palm. Rebuild each closed row
  // from MCP to PIP, turn the two distal joints inward, and extend the thumb.
  // Keep the individual source's tilt and reach without changing its data.
  function alef(raw){
    const tilt=clamp((raw[5][0]-raw[17][0])*.44,-.05,.05);
    const lean=clamp((raw[4][0]-raw[2][0])*.41,-.05,.045);
    const reach=clamp((-raw[4][1]-1.03)*.6,-.045,.045);
    const a=[
      [0,0,0],
      [.063,-.206,-.258],[.052,-.579,-.486],[.052+lean*.4,-.878-reach*.4,-.568],[.052+lean,-1.137-reach,-.638],
      [-.185,-.566,-.872],[.206,-.526,-.911],[.238,-.492,-.645],[.092,-.442,-.511],
      [-.213,-.365,-.924],[.242,-.324,-.94],[.277,-.309,-.696],[.082,-.304,-.553],
      [-.196,-.168,-.902],[.219,-.136,-.924],[.241,-.131,-.677],[.062,-.136,-.541],
      [-.15,.009,-.865],[.17,.026,-.891],[.197,.020,-.637],[.050,.011,-.512]
    ];
    return a.map(([x,y,z])=>[x*cos(tilt)-y*sin(tilt),y*cos(tilt)+x*sin(tilt),z]);
  }
  // Limit outlying lengths only on freely extended digits. Keep contact poses
  // (e.g. thumb touching index) and the original training landmarks intact.
  function fitHand(points,letter){
    if(letter==='ا')return alef(points);
    const p=points.slice(),palm=length(sub(center(p),p[0]));
    const limits=[.995,.88,.995,.925,.707];
    for(const [i,k] of [1,5,9,13,17].entries()){
      const tip=p[k+3],span=length(sub(tip,p[k]));
      const run=length(sub(p[k+1],p[k]))+length(sub(p[k+2],p[k+1]))+length(sub(tip,p[k+2]));
      if(run<.001||span/run<.88)continue;
      // A finger close to another finger's distal joint can be forming a pinch.
      const touching=[1,5,9,13,17].some(other=>other!==k&&
        (other===1||k===1)&&[1,2,3].some(j=>length(sub(tip,p[other+j]))<.236));
      if(touching)continue;
      const scale=clamp(limits[i]*palm/run,.82,1);
      if(scale<1)for(let j=k+1;j<=k+3;j++)p[j]=mix(p[k],p[j],scale);
    }
    return p;
  }
  // Follow the shorter arc without shrinking an extended finger mid-motion.
  function arc(a,b,t){
    const u=norm(a),v=norm(b),cosine=clamp(dot(u,v),-1,1);
    const size=length(a)*(1-t)+length(b)*t;
    if(cosine>.9995)return mul(norm(mix(u,v,t)),size);
    let tangent=perpendicular(v,u);
    if(length(tangent)<.001)tangent=perpendicular(abs(u[2])<.8?[0,0,-1]:[1,0,0],u);
    const phase=Math.acos(cosine)*t;
    return add(mul(u,cos(phase)*size),mul(tangent,sin(phase)*size));
  }
  function blend(a,b,t){
    if(t>=1)return b;
    if(t<=0)return a;
    const result=a.map((v,i)=>mix(v,b[i],t));
    const c=arc(sub(center(a),a[0]),sub(center(b),b[0]),t);
    const shift=sub(add(result[0],c),center(result));
    for(const base of [1,5,9,13,17]){
      result[base]=add(result[base],mul(shift,base===1?.25:1));
      for(let j=base+1;j<=base+3;j++){
        const d=sub(a[j],a[j-1]),e=sub(b[j],b[j-1]);
        result[j]=add(result[j-1],arc(d,e,t));
      }
    }
    return result;
  }
  class Surface{
    constructor(w,h){
      this.w=w;this.h=h;const size=w*h;
      this.z=new Float32Array(size);
      this.work=new Float32Array(size);
      this.u=new Float32Array(size);
      this.v=new Float32Array(size);
      this.id=new Int8Array(size);
      this.image=new Uint8ClampedArray(4*size);
    }
    // Pixel-centre barycentric interpolation of z, local arc coordinate and azimuth.
    triangle(a,b,c,id){
      const w=this.w,h=this.h;
      const l=max(0,Math.ceil(min(a[0],b[0],c[0]))),r=min(w-1,Math.floor(max(a[0],b[0],c[0])));
      const t=max(0,Math.ceil(min(a[1],b[1],c[1]))),d=min(h-1,Math.floor(max(a[1],b[1],c[1])));
      if(l>r||t>d)return;
      const bx=b[0]-a[0],by=b[1]-a[1],cx=c[0]-a[0],cy=c[1]-a[1],det=bx*cy-by*cx;
      if(abs(det)<1e-6)return;
      const du=cy/det,dv=-by/det,bz=b[2]-a[2],cz=c[2]-a[2];
      const z=this.z,uv=this.u,vv=this.v,ix=this.id;
      for(let y=t;y<=d;y++){
        let f=((l-a[0])*cy-(y-a[1])*cx)/det,g=(bx*(y-a[1])-by*(l-a[0]))/det;
        for(let x=l,k=w*y+l;x<=r;x++,k++,f+=du,g+=dv){
          if(f<-.00001||g<-.00001||f+g>1.00001)continue;
          let depth=a[2]+f*bz+g*cz;
          const pos=a[3]+f*(b[3]-a[3])+g*(c[3]-a[3]);
          const old=ix[k],delta=depth-z[k];
          // Blend only soft tissue at the palm and roots. Distal crossings
          // retain their independent depth, silhouette and contact shadow.
          if(old!==id && old>0 && id!==8 && old!==8 &&
             (old===1||old===2||id===2) && (pos<(id===3?.86:.57)||id===2)){
            const radius=(id===2||id===3?.145:.092)*this.scale;
            const q=max(0,radius-abs(delta));
            z[k]=max(z[k],depth)+q*q/(4*radius);
          }else{
            if(delta<0)continue;
            z[k]=depth;
          }
          if(delta<0)continue;
          ix[k]=id;uv[k]=pos;vv[k]=a[4]+f*(b[4]-a[4])+g*(c[4]-a[4]);
        }
      }
    }
    strip(id,rows,sides,vertex){
      let last;
      for(const row of rows){
        const loop=[];
        for(let i=0;i<=sides;i++){
          const a=i/sides*PI*2;
          const [p,t]=vertex(row,cos(a),sin(a),a);
          const s=this.scale;
          loop.push([p[0]*s+this.x,p[1]*s+this.y,-p[2]*s,t,a]);
          if(last&&i){
            this.triangle(last[i-1],last[i],loop[i],id);
            this.triangle(last[i-1],loop[i],loop[i-1],id);
          }
        }
        last=loop;
      }
    }
    render(p){
      const mid=center(p),p0=p[0],Y=norm(sub(mid,p0)),X=perpendicular(sub(p[5],p[17]),Y),Z=norm(cross(X,Y));
      const down=norm(add(mul(Y,-.72),[0,.78,0]));
      const arm=norm([down[0],max(.56,down[1]),down[2]*.55]);
      let ax=perpendicular(X,arm);
      if(length(ax)<.1)ax=[1,0,0];
      const az=norm(cross(arm,ax));
      // Fit the entire pose, including horizontal signs, while keeping a short cuff.
      const end=add(p0,mul(arm,.46));
      const bounds=[...p,end],lo=[0,1].map(j=>min(...bounds.map(v=>v[j]))),
        hi=[0,1].map(j=>max(...bounds.map(v=>v[j])));
      lo[0]=min(lo[0]-.20,end[0]-.38,p0[0]-.34,mid[0]-.5);
      hi[0]=max(hi[0]+.20,end[0]+.38,p0[0]+.34,mid[0]+.5);
      lo[1]=min(lo[1]-.23,mid[1]-.42);
      hi[1]=max(hi[1],max(...p.map(v=>v[1]))+.22,mid[1]+.36);
      // A fist or a foreshortened palm must not inflate the raised fingertip.
      // Keep the compact, foreshortened fist readable. Taper the adjustment
      // with viewing angle so it remains continuous during a transition.
      const facing=clamp((-Y[2]-.61)/.27)*clamp((-X[1]-.6)/.27);
      this.facing=facing;
      const s=this.scale=min(this.w/(hi[0]-lo[0]),this.h/(hi[1]-lo[1]),this.h/(2.47-.57*facing));
      this.x=this.w*.5-s*(lo[0]+hi[0])*.5;
      this.y=this.h*.5-s*(lo[1]+hi[1])*.5;
      this.z.fill(-1e4);this.id.fill(0);this.image.fill(0);
      const n=40;
      const span=clamp(length(sub(p[5],p[17])),.53,.88),width=span*.50+.107-.03*facing;
      const L=length(sub(mid,p0));
      // Elliptic sections of wrist and metacarpals. Curve the distal edge
      // through the four MCP joints instead of using a single palm ellipsoid.
      const body=[
        [-.45,.286,.187],[-.26,.266,.171],[-.15,.263,.163],[-.06,.269,.156],
        [0,.269,.155],[.053,.277,.161],[.13,.315,.181],[.24,.358,.19],
        [.38,width*.88,.181],[.52,width*.97,.155],[.68,width,.137],[.8,width,.133],
        [.9,width*.994,.13],[.97,width*.974,.12],[1.02,width*.94,.102],
        [1.065,width*.88,.069],[1.09,width*.78,.03],[1.095,.001,.001]];
      this.strip(1,body,n,(row,c,d)=>{
        const [t,w,r]=row;
        const a=profile(c),b=profile(d),f=clamp((t-.27)/.73),u=f*f*(3-2*f);
        let q=t<0?add(p0,mul(arm,-t)):mix(p0,mid,t);
        const front=t<0?az:mix(az,Z,clamp(t*3.4));
        const side=t<0?ax:mix(ax,X,clamp(t*3.4));
        q=place(q,side,a*w,front,b*r*(1-.25*facing*clamp(t*2)));
        if(facing)q=add(q,mul(X,facing*.037*clamp(t*2)));
        const h=clamp((a*w/span+.5)*3,0,3),j=min(2,Math.floor(h));
        const joint=mix(p[17-j*4],p[13-j*4],h-j);
        const ref=add(mid,mul(X,span*(h/3-.5)));
        const e=sub(joint,ref);
        q=add(q,mul(e,u));
        q=add(q,mul(Y,-.045*a*a*u*L));
        if(b>0)q=add(q,mul(Z,.022*a*a*sin(clamp(t)*PI)*b));
        return [q,t];
      });
      // Thenar pad follows the thumb, including in opposed poses.
      const base=mix(mix(p0,mid,.17),p[1],.26),tip=mix(p[1],p[2],.84);
      const axis=norm(sub(tip,base)),side=norm(cross(axis,Z)),normal=norm(cross(side,axis));
      const pad=Array.from({length:17},(_,i)=>i/16);
      this.strip(2,pad,n,(t,c,d)=>{
        const a=PI*t,r=sin(a);
        const pos=mix(base,tip,.51-.64*cos(a));
        return [place(pos,side,c*.195*r,normal,d*.165*r),t];
      });
      for(const [i,k] of [1,5,9,13,17].entries())this.digit(p,k,i,X,Y,Z,mid);
      // Ribbed fabric over the short forearm.
      const sleeve=[[.213,.249,.157],[.211,.275,.18],[.218,.298,.198],[.232,.31,.21],
        [.247,.314,.214],[.263,.314,.215],[.28,.311,.213],[.305,.31,.212],
        [.5,.332,.238],[.62,.35,.25],[1.4,.413,.30],[3.2,.52,.41]];
      this.strip(8,sleeve,n,(row,c,d,a)=>{
        const [t,w,h]=row;
        const q=add(add(p0,mul(arm,t)),[0,.006*sin(a*3)+.014*c,0]);
        return [place(q,ax,c*w,az,d*h),t];
      });
      this.smooth();
      this.shade();
      return this.image;
    }
    digit(p,k,i,X,Y,Z,mid){
      const thumb=i===0,r=[.109,.100,.104,.098,.084][i]*(1+this.facing*(thumb?.045:.075));
      const joints=p.slice(k,k+4);
      const bones=[0,1,2].map(j=>norm(sub(joints[j+1],joints[j])));
      const dirs=[bones[0],norm(add(bones[0],bones[1])),norm(add(bones[1],bones[2])),bones[2]];
      const origin=thumb?mix(joints[0],mix(p[0],mid,.31),.67):mix(joints[0],mix(p[0],mid,.37),.32);
      let across=perpendicular(thumb?mul(Y,-1):X,dirs[0]);
      if(length(across)<.05)across=perpendicular(Z,dirs[0]);
      const sections=[];
      const ring=(pos,axis,w,t)=>{
        const u=perpendicular(across,axis);
        if(length(u)>.5)across=u;
        const v=norm(cross(across,axis));
        sections.push({pos,u:across,v,w:w*r,t});
      };
      if(thumb){
        for(let a=7;a>0;a--){
          const arc=a*PI/14;
          const pos=add(joints[0],mul(dirs[0],-r*1.30*sin(arc)));
          ring(pos,dirs[0],1.325*cos(arc),-.5*sin(arc));
        }
      }else{
        // Continue around the metacarpal head. Cutting a bent finger off
        // with a straight ring at its base leaves a seam across a closed fist.
        const back=norm(sub(joints[0],origin));
        const flex=clamp((.86-dot(back,dirs[0]))/.65);
        const rootDir=norm(mix(back,dirs[0],.9*flex));
        for(let j=8;j>0;j--){
          const arc=PI*j/16;
          const q=add(joints[0],mul(rootDir,-r*(1.6-.52*flex)*sin(arc)));
          ring(q,dirs[0],1.06*cos(arc),-.4*sin(arc));
        }
      }
      const samples=[[0,1.06],[.16,1.034],[.36,1.018],[.56,.988],[.72,.988],[.85,1.005],[.95,1.014],
        [1,1.01],[1.08,.991],[1.18,.95],[1.32,.915],[1.51,.901],[1.71,.877],[1.91,.874],
        [2,.86],[2.1,.838],[2.29,.823],[2.47,.817],[2.65,.814],[2.83,.792],[2.95,.75],[3,.712]];
      for(const [t,w] of samples){
        const j=min(2,Math.floor(t)),f=t-j;
        let pos=mix(joints[j],joints[j+1],f);
        if(i>0&&j===0&&this.facing>0){
          // A small arc along the back of the folded proximal phalanx.
          const bend=sin(f*PI)*this.facing;
          pos=add(pos,[0,(i-2.5)*.006*bend,-.012*bend]);
        }
        // Round the dorsal outline at strongly bent finger joints.
        if(t>.61&&t<2.39){
          const m=round(t),weight=pow(max(0,1-abs(m-t)/.39),2);
          pos=add(pos,mul(sub(bones[m],bones[m-1]),r*.28*weight));
        }
        const axis=norm(f<.5?mix(dirs[j],bones[j],min(1,f*2.5)):mix(dirs[j+1],bones[j],min(1,(1-f)*2.5)));
        ring(pos,axis,w*(thumb&&t<1?1.25-.25*t:1),t);
      }
      for(let a=1;a<=7;a++){
        const b=a*PI/14;
        ring(add(joints[3],mul(dirs[3],r*.71*sin(b))),dirs[3],.697*cos(b),3+.32*sin(b));
      }
      this.strip(3+i,sections,24,(sec,c,d)=>{
        const {pos,u,v,w,t}=sec;
        // Flatten the dorsal nail bed while rounding the palmar finger pads.
        const bulb=clamp(1-abs(t-2.63)*1.7);
        const pad=1+.088*bulb*max(d,0)-.085*bulb*max(-d,0);
        const front=d+(profile(d)-d)*(.27+.32*bulb*max(-d,0));
        return [place(pos,u,w*(c+(profile(c)-c)*.24),v,w*front*pad),t];
      });
    }
    // Edge-aware smoothing removes faceting without blurring fingers that
    // pass in front of each other. The silhouette is never expanded.
    smooth(){
      const {z,w,h,scale:s,work}=this;
      const rad=clamp(round(s*.022),2,8);
      for(const stride of [1,w]){
        const source=stride===1?z:work,out=stride===1?work:z;
        for(let k=0;k<w*h;k++){
          const p=source[k];
          if(p<-9999||this.id[k]===8){out[k]=p;continue;}
          let accum=0,div=rad+1;
          for(let a=1;a<=rad;a++){
            let b=source[k-a*stride]-p,c=source[k+a*stride]-p;
            const limit=2.25*a+1.5,weight=rad+1-a;
            if(abs(b)<limit&&abs(c)<limit){accum+=weight*(b+c);div+=weight*2;}
          }
          out[k]=p+accum/div;
        }
      }
    }
    shade(){
      const {w,h,z,id,u,v,image:rgba,scale:s}=this;
      const pixel=max(1,round(.006*s)),offset=pixel*w,near=max(2,round(.038*s)),far=near*3;
      // Deterministic sample spacing prevents the noisy shadow pattern from
      // crawling across skin whenever the pose or viewport changes.
      const b=round(near*1.35),d=round(near*2.4);
      const taps=[-near,near,-near*w,near*w,-b*w-b,b*w+b,-b*w+b,b*w-b,-d*w,d*w,-d,d];
      const strengths=[1,1,1,1,.55,.55,.55,.55,.55,.55,.55,.55];
      const scaleNear=1/near,scaleFar=1/far;
      const contactRadius=clamp(round(s*.021),2,8);
      const line=(x,d)=>max(0,1-abs(x)/d);
      for(let y=0;y<h;y++)for(let x=0,k=y*w;x<w;x++,k++){
        const kind=id[k];if(!kind)continue;
        const t=u[k],angle=clamp(round(v[k]*azimuth),0,4096),depth=z[k];
        const left=z[k-pixel]-depth||0,right=z[k+pixel]-depth||0,up=z[k-offset]-depth||0,down=z[k+offset]-depth||0;
        let dx=clamp((left-right)*.5/pixel,-4,4),dy=clamp((up-down)*.5/pixel,-4,4);
        const limit=pixel*5;
        if(abs(left)>limit||abs(right)>limit)dx=abs(left)>abs(right)?clamp(-right/pixel,-3,3):clamp(left/pixel,-3,3);
        if(abs(up)>limit||abs(down)>limit)dy=abs(up)>abs(down)?clamp(-down/pixel,-3,3):clamp(up/pixel,-3,3);
        const nz=1/sqrt(1+dx*dx+dy*dy),nx=dx*nz,ny=dy*nz;
        const light=clamp(.71*nz-.43*nx-.56*ny);
        let ao=0;
        for(let j=0;j<taps.length;j++){
          const q=k+taps[j];
          if(id[q])ao+=clamp((z[q]-depth)*(j<4?scaleNear:scaleFar)-.34)*strengths[j];
        }
        ao=min(.29,ao*.039);
        let shade=.614+.42*light+.082*max(0,nx-.26*ny)-ao;
        // Soften the depth discontinuity where stacked fingers meet. Do not
        // paint across the background or between fingers with a visible gap.
        if(this.facing>0&&kind>=4&&kind<=7){
          let shadow=0;
          for(const direction of [-w,w]){
            for(let r=1;r<=contactRadius;r++){
              const other=id[k+direction*r];
              if(other===kind)continue;
              if(other>=4&&other<=7)shadow=max(shadow,1-(r-1)/contactRadius);
              break;
            }
          }
          const occlusion=this.facing*shadow*shadow;
          shade=shade*(1-.75*occlusion)+.405*occlusion;
        }
        const a=k*4;
        if(kind===8){
          const knit=threads[angle];
          const hem=line(t-.26,.009)*.22+line(t-.245,.004)*.14;
          const wool=(shade-.19)*(1+knit+.035*sin(t*319)-hem);
          rgba[a]=10+6*wool;rgba[a+1]=20+66*wool;rgba[a+2]=22+62*wool;
        }else{
          let crease=0,blush=0,nail=0,highlightNail=0;
          const c=cosineTable[angle],d=sineTable[angle];
          if(kind===1){
            if(t>0&&d>0){
              const j=palmCurve[angle];
              const fold1=t-.733+.068*j+.098*j*j,fold2=t-.62-.125*j+.043*j*j;
              const thenar=j-.43+1.12*t-1.78*t*t;
              crease+=line(fold1,.01)*clamp(.48-j,0,.9)*.104+line(fold2,.012)*clamp(.6+j)*.075;
              crease+=line(thenar,.029)*clamp(1-abs(t-.33)*3.1)*.14;
              crease+=line(t-.89+knuckles[angle],.013)*.052;
              blush=.26+.5*abs(j)+.15*sin(10*t);
            }
            if(t<.13)crease+=(line(t+.015+.022*c*c,.012)*.059+line(t+.06+.016*c*c,.012)*.036)*max(0,d);
            crease*=1-this.facing;
            blush*=1-this.facing;
          }else if(kind>=3){
            const crease1=t-1-.068*c*c+skinFold[angle],crease2=t-2+.055*c*c+.58*skinFold[angle];
            crease=(line(crease1,.033)*.145+line(crease1-.087,.030)*.079+
              line(crease2,.038)*.118+line(crease2+.069,.021)*.05+(kind===3?0:line(t-.11-.073*c*c,.036)*.115))*(.19+.81*max(0,d));
            const back=max(0,-d);
            crease+=(line(crease1+.047,.022)+line(crease1-.029,.026)*.88+
              line(crease1+.106,.018)*.64+line(crease2-.04,.018)*.73)*back*.06;
            blush=.22+.53*clamp((t-2)*1.3)+line(t-1,.275)*.64+line(t,.25)*.39;
            if(t>2.22&&d<-.49){
              const e=nailEdge[angle]+pow(abs(t-2.755)/.405,3.05);
              nail=clamp((1-e)*6);
              crease+=line(e-1,.31)*.054;
              highlightNail=nail*(line(t-3.11,.062)*.63+line(c+.25,.23)*.34);
            }
          }else blush=.5;
          const highlight=max(0,.93*nz-.26*nx-.25*ny),sq=highlight*highlight;
          const fourth=sq*sq,eighth=fourth*fourth;
          const spec=eighth*eighth*highlight*(10+nail*21);
          const brightness=shade-crease+.026*blush;
          const add=spec+16*(1-nz)*(1-nz)*(1-nz)+22*highlightNail;
          const bounce=max(0,1-brightness);
          rgba[a]=228*brightness+23*bounce+8*ao+add+(11+16*bounce)*nail;
          rgba[a+1]=(168-17*blush)*brightness-6*ao+add+(12+12*bounce)*nail;
          rgba[a+2]=(129-9*blush)*brightness-9*ao+add+(19+10*bounce)*nail;
        }
        // Treat partial coverage at the silhouette without blurring the joints.
        const sides=(id[k-1]?0:1)+(id[k+1]?0:1)+(id[k-w]?0:1)+(id[k+w]?0:1);
        rgba[a+3]=sides===0?255:sides===1?230:sides===2?168:104;
      }
    }
  }
  return class HandAvatar{
    constructor(canvas){
      this.canvas=canvas;
      this.ctx=canvas.getContext('2d',{alpha:true});
      if(!this.ctx)throw Error('تعذر تشغيل عرض اليد في هذا المتصفح.');
      this.current=fitHand(HandAvatar.rest());
      this.observer=new ResizeObserver(()=>this.draw(this.current));
      this.observer.observe(canvas);
      this.draw(this.current);
    }
    static rest(){
      return [[0,0,0],[.282,-.268,-.085],[.558,-.475,-.095],[.765,-.683,-.091],[.921,-.878,-.061],
        [.341,-.998,.013],[.401,-1.403,-.003],[.448,-1.683,-.022],[.482,-1.902,-.053],
        [.092,-1.032,.032],[.115,-1.485,.012],[.132,-1.784,-.006],[.137,-2.023,-.045],
        [-.142,-.988,.015],[-.174,-1.417,.006],[-.206,-1.706,-.021],[-.227,-1.918,-.066],
        [-.357,-.866,-.02],[-.441,-1.184,-.049],[-.502,-1.399,-.062],[-.555,-1.566,-.091]];
    }
    static render(p,w,h,letter){return new Surface(w,h).render(fitHand(p,letter));}
    pose(target,ms=160,letter){
      cancelAnimationFrame(this.anim);
      target=fitHand(target,letter);
      const from=this.current,begin=performance.now();
      if(from.every((v,i)=>v.every((val,j)=>val===target[i][j])))return;
      if(matchMedia('(prefers-reduced-motion: reduce)').matches)ms=0;
      if(!ms){
        this.current=target;this.draw(target);return;
      }
      const tick=()=>{
        const f=clamp((performance.now()-begin)/ms);
        this.current=blend(from,target,f*f*(3-2*f));
        this.draw(this.current);
        if(f<1)this.anim=requestAnimationFrame(tick);
      };
      this.anim=requestAnimationFrame(tick);
    }
    draw(p){
      const canvas=this.canvas,cw=canvas.clientWidth,ch=canvas.clientHeight;
      if(!cw||!ch)return;
      // One backing surface, mesh and lighting pass throughout the transition.
      // Resize only when the canvas CSS box or display density changes.
      const k=max(1,min(max(1.2,window.devicePixelRatio||1),1.6,520/ch,920/cw));
      const w=max(1,round(cw*k)),h=max(1,round(ch*k));
      if(!this.buffer||this.buffer.w!==w||this.buffer.h!==h){
        canvas.width=w;canvas.height=h;
        this.buffer=new Surface(w,h);
        this.frame=new ImageData(this.buffer.image,w,h);
      }else if(this.drawn===p)return;
      this.buffer.render(p);
      this.ctx.putImageData(this.frame,0,0);
      this.drawn=p;
    }
  };
})();
