class Capture extends AudioWorkletProcessor {
  constructor(){super();this.block=new Float32Array(1024);this.offset=0;}
  process(inputs,outputs) {
    const frames=inputs[0]?.[0];
    if(frames) {
      for(let i=0;i<frames.length;i++){
        this.block[this.offset++]=frames[i];
        if(this.offset===this.block.length){
          this.port.postMessage(this.block,[this.block.buffer]);
          this.block=new Float32Array(1024);this.offset=0;
        }
      }
    }
    for(const chan of outputs[0]||[]) chan.fill(0);
    return true;
  }
}
registerProcessor('capture',Capture);
