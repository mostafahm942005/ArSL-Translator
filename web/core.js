'use strict';
const ArabicCore = (() => {
  const DIACRITIC = /[\u064b-\u0652\u0670\u0640]/u;
  const ALEF = /[أإآٱ]/gu;
  const BOUNDARY = /[\s\p{P}]/u;
  const segmenter = new Intl.Segmenter('ar', {granularity:'grapheme'});
  function removeLast(text) {
    const units = Array.from(segmenter.segment(text));
    return units.length ? text.slice(0,units.at(-1).index) : '';
  }
  function tokenize(text, letters, settings, overrides={}) {
    const tokens = [], errors = [];
    let word = [];
    const valid = new Set(letters);
    const variants = Object.assign({},settings.variants,overrides);
    function flush() {
      if (!word.length) return;
      const spelling = word.map(x=>x.ch).join('');
      const articleIndex = Object.hasOwn(settings.articles,spelling) ? settings.articles[spelling] : -1;
      for (let i=0;i<word.length;i++) {
        const item=word[i], next=word[i+1];
        const group=next ? item.ch+next.ch : '';
        if ((group==='ال' && i===articleIndex) || (group==='لا' && spelling==='لا')) {
          tokens.push({ch:group,start:item.start,end:next.end}); i++; continue;
        }
        if (valid.has(item.ch)) tokens.push(item);
        else errors.push(item);
      }
      word=[];
    }
    for (const {segment,index} of segmenter.segment(text)) {
      // Compose hamza carriers before stripping pronunciation marks. Expand presentation forms locally.
      const chunk = segment.normalize('NFC').replace(/[\uFEF5-\uFEFC]/gu,'لا').replace(ALEF,'ا');
      for (const raw of chunk) {
        if (DIACRITIC.test(raw)) continue;
        if (BOUNDARY.test(raw)) {
          flush();
          if (tokens.length && tokens.at(-1).ch!==' ') tokens.push({ch:' ',start:index,end:index+segment.length});
          continue;
        }
        const replacement = Object.hasOwn(variants,raw) ? variants[raw] : raw;
        for (const ch of replacement) word.push({ch,start:index,end:index+segment.length});
      }
    }
    flush();
    if(tokens.at(-1)?.ch===' ') tokens.pop();
    return {tokens,errors};
  }
  class CameraCommit {
    constructor(settings) { this.s=settings; this.reset(); }
    reset() { this.last=null;this.pending=null;this.since=0;this.absent=null;this.t=null; }
    update(sample,now) {
      // A camera stall cannot count as a continuous hold.
      if (this.t!==null && now-this.t>Math.max(400,this.s.hold_ms*.85)) {this.pending=null;this.absent=null;}
      this.t=now;
      if (!sample.present) {
        this.pending=null;
        if(this.absent===null) this.absent=now;
        if(now-this.absent>=this.s.release_ms) this.last=null;
        return null;
      }
      this.absent=null;
      if(sample.score<this.s.camera_threshold) { this.pending=null;return null; }
      if(this.pending!==sample.letter) { this.pending=sample.letter;this.since=now; }
      if(this.pending===this.last || now-this.since<this.s.hold_ms) return null;
      this.last=this.pending;return this.last;
    }
  }
  return {tokenize,removeLast,CameraCommit};
})();
if (typeof module!=='undefined') module.exports=ArabicCore;
