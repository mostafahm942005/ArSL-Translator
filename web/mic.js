'use strict';
function toWav(blocks,rate){
  const length=blocks.reduce((sum,b)=>sum+b.length,0);
  const samples=new Float32Array(length);let offset=0;
  for(const block of blocks){samples.set(block,offset);offset+=block.length;}
  const count=Math.floor(length*16000/rate),buf=new ArrayBuffer(44+count*2),d=new DataView(buf);
  const str=(pos,s)=>{for(let i=0;i<s.length;i++)d.setUint8(pos+i,s.charCodeAt(i));};
  str(0,'RIFF');d.setUint32(4,36+count*2,true);str(8,'WAVE');str(12,'fmt ');d.setUint32(16,16,true);
  d.setUint16(20,1,true);d.setUint16(22,1,true);d.setUint32(24,16000,true);d.setUint32(28,32000,true);
  d.setUint16(32,2,true);d.setUint16(34,16,true);str(36,'data');d.setUint32(40,count*2,true);
  for(let i=0;i<count;i++){
    const a=Math.floor(i*rate/16000),end=Math.min(length,Math.max(a+1,Math.floor((i+1)*rate/16000)));
    let sum=0;for(let j=a;j<end;j++) sum+=samples[j];
    d.setInt16(44+2*i,Math.max(-1,Math.min(1,sum/(end-a)))*32767,true);
  }
  return new Blob([buf],{type:'audio/wav'});
}
class LocalMic {
  constructor(settings,done,status){this.s=settings;this.done=done;this.status=status;this.active=false;this.epoch=0;}
  async start(){
    const epoch=++this.epoch;
    this.active=true;this.started=false;this.loud=0;this.quiet=0;this.ms=0;
    this.blocks=[];this.ring=[];this.noise=.002;
    try{
      const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true}});
      if(this.epoch!==epoch){stream.getTracks().forEach(t=>t.stop());return;}
      this.stream=stream;
      const ctx=new AudioContext();this.ctx=ctx;
      await ctx.audioWorklet.addModule('/worklet.js');
      if(this.epoch!==epoch)return;
      const src=ctx.createMediaStreamSource(stream),node=new AudioWorkletNode(ctx,'capture');
      this.node=node;src.connect(node);node.connect(ctx.destination);
      node.port.onmessage=(e)=>{if(this.epoch===epoch)this.chunk(e.data,ctx.sampleRate);};
      await ctx.resume();
      if(this.epoch===epoch)this.status('الميكروفون جاهز. تكلّم الآن.');
    }catch(e){if(this.epoch===epoch){this.cancel();throw e;}}
  }
  chunk(b,rate){
    let sum=0;for(const x of b)sum+=x*x;
    const rms=Math.sqrt(sum/b.length),dt=b.length/rate*1000,voice=rms>Math.max(.005,this.noise*2.8);
    if(!this.started){
      if(!voice)this.noise=.97*this.noise+.03*rms;
      this.ring.push(b);
      if(this.ring.length>Math.ceil((this.s.speech_start_ms+250)/dt))this.ring.shift();
      this.loud=voice?this.loud+dt:0;
      if(this.loud>=this.s.speech_start_ms){this.started=true;this.blocks=this.ring;this.ring=[];this.status('جارٍ الاستماع…');}
    }else{
      this.blocks.push(b);this.quiet=voice?0:this.quiet+dt;this.ms+=dt;
      if(this.quiet>=this.s.silence_end_ms || this.ms>=90000)this.finish();
    }
  }
  finish(){
    if(!this.active)return;
    const wav=this.started?toWav(this.blocks,this.ctx.sampleRate):null;
    this.cancel();this.done(wav);
  }
  cancel(){
    this.epoch++;this.active=false;
    if(this.node){this.node.port.onmessage=null;this.node.disconnect();this.node=null;}
    if(this.stream){this.stream.getTracks().forEach(t=>t.stop());this.stream=null;}
    if(this.ctx){this.ctx.close().catch(()=>{});this.ctx=null;}
    this.blocks=[];this.ring=[];
  }
}
