'use strict';
const el=id=>document.getElementById(id);
// Presentation only. Storage is optional (e.g. in private browsing).
const themeButton=el('theme');
function setTheme(dark){
  document.documentElement.dataset.theme=dark?'dark':'light';
  themeButton.title=dark?'تفعيل الوضع الفاتح':'تفعيل الوضع الداكن';
  themeButton.setAttribute('aria-label',themeButton.title);
}
let initialDark=false;
try{initialDark=localStorage.getItem('arsl.theme')==='dark';}catch{}
setTheme(initialDark);
themeButton.onclick=()=>{
  setTheme(document.documentElement.dataset.theme!=='dark');
  try{localStorage.setItem('arsl.theme',document.documentElement.dataset.theme);}catch{}
};
const msg=(id,text)=>{
  const node=el(id);
  (node.querySelector('[data-label]')||node).textContent=text;
  if(id==='stageLabel')node.classList.toggle('letter',text.length<=2);
};
async function api(url,body,type){
  const response=await fetch(url,body===undefined?{}:{method:'POST',headers:{'Content-Type':type},body});
  const data=await response.json();if(!response.ok)throw Error(data.error||String(response.status));return data;
}
async function start(){
  const state=await api('/api/state'),s=state.settings,gate=new ArabicCore.CameraCommit(s);
  let avatar;
  try{avatar=new HandAvatar(el('hand'));}catch(e){msg('stageLabel',e.message);}
  const spell=el('text'),camText=el('camText');
  let playing=null,timer=null,speechId=0,camId=0,camStream=null,acquiring=false;
  let unknown=null,fixes={};
  const mic=new LocalMic(s,onUtterance,t=>msg('speechState',t));
  function microphoneLabel(){el('mic').setAttribute('aria-pressed',String(!!mic.active));msg('mic',mic.active?'إنهاء الكلام':'بدء الإملاء');}
  function cancelSpeech(){speechId++;if(mic.active)mic.cancel();microphoneLabel();}
  function stopPlayback(){
    playing=null;cancelAnimationFrame(timer);
    if(avatar){avatar.pose(HandAvatar.rest(),180);msg('stageLabel','وضع الراحة');}
    el('highlight').replaceChildren();
  }
  function chosen(letter){
    const d=state.poses[letter];return d?.candidates[d.selected]?.points;
  }
  function drawable(token){return token.ch===' '||chosen(token.ch);}
  function showCurrent(token){
    const text=playing.text,mark=document.createElement('mark');
    mark.textContent=text.slice(token.start,token.end);
    el('highlight').replaceChildren(document.createTextNode(text.slice(0,token.start)),mark,document.createTextNode(text.slice(token.end)));
    const line=el('highlight');
    if(line.scrollHeight>line.clientHeight)line.scrollTop=mark.getBoundingClientRect().top-line.getBoundingClientRect().top+line.scrollTop-line.clientHeight/2+mark.offsetHeight/2;
    if(token.ch===' '){avatar.pose(HandAvatar.rest());msg('stageLabel','فاصل بين الكلمات');}
    else{avatar.pose(chosen(token.ch),Math.min(220,200/Number(el('speed').value)),token.ch);msg('stageLabel',token.ch);}
  }
  function tick(now){
    if(!playing)return;
    playing.elapsed+=(now-playing.last)*Number(el('speed').value);
    playing.last=now;
    const t=playing.tokens[playing.i];
    if(playing.elapsed>=(t.ch===' '?s.word_pause_ms:s.letter_ms)){
      playing.i++;playing.elapsed=0;
      if(playing.i>=playing.tokens.length){stopPlayback();msg('stageLabel','اكتمل العرض');return;}
      showCurrent(playing.tokens[playing.i]);
    }
    timer=requestAnimationFrame(tick);
  }
  function play(){
    stopPlayback();msg('problem','');el('fix').hidden=true;
    const text=spell.value,r=ArabicCore.tokenize(text,state.letters,s,fixes);
    if(r.errors.length){
      unknown=r.errors[0];msg('problem','تحتاج هذه الأحرف إلى تهجئة معتمدة أو بديلة: '+[...new Set(r.errors.map(x=>x.ch))].join('، '));
      el('fix').hidden=false;el('replacement').value='';spell.setSelectionRange(unknown.start,unknown.end);return;
    }
    if(!r.tokens.length){msg('problem','اكتب كلمة عربية أولًا.');return;}
    if(!avatar||r.tokens.some(t=>!drawable(t))){
      msg('problem','حركات اليد غير متاحة بعد. شغّل خطوة التدريب ثم أعد تشغيل التطبيق.');return;
    }
    playing={tokens:r.tokens,text,i:0,elapsed:0,last:performance.now()};showCurrent(r.tokens[0]);timer=requestAnimationFrame(tick);
  }
  function submit(){cancelSpeech();play();}
  el('submit').onclick=submit;el('replay').onclick=submit;el('stop').onclick=stopPlayback;
  spell.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();submit();}});
  spell.addEventListener('input',()=>{cancelSpeech();stopPlayback();fixes={};el('fix').hidden=true;msg('problem','');});
  el('clear').onclick=()=>{spell.value='';spell.dispatchEvent(new Event('input'));msg('speechState','');};
  el('applyFix').onclick=()=>{
    const value=el('replacement').value.trim();
    if(!unknown || !value || ![...value].every(x=>state.letters.includes(x))){msg('problem','استخدم حروفًا عربية مدعومة فقط للبديل.');return;}
    fixes[unknown.ch]=value;submit();
  };
  el('mic').disabled=!state.speech;
  el('mic').onclick=async()=>{
    if(mic.active){mic.finish();return;}
    cancelSpeech();stopPlayback();msg('speechState','جارٍ فتح الميكروفون…');
    try{const promise=mic.start();microphoneLabel();await promise;}
    catch(e){msg('speechState','تعذّر فتح الميكروفون. '+e.message);}
    microphoneLabel();
  };
  async function onUtterance(wav){
    microphoneLabel();
    const id=++speechId;
    if(!wav){msg('speechState','لم يُلتقط كلام.');return;}
    msg('speechState','جارٍ تحويل الكلام إلى نص على جهازك…');
    try{
      const r=await api('/api/speech',wav,'audio/wav');if(id!==speechId)return;
      if(!r.text){msg('speechState','لم يُلتقط كلام واضح.');return;}
      spell.value=r.text;fixes={};el('fix').hidden=true;msg('problem','');
      msg('speechState',r.accepted?'اكتمل التفريغ.':'راجع النص ثم اضغط Enter للعرض.');
      if(r.accepted)play();
    }catch(e){if(id===speechId)msg('speechState',e.message);}
  }
  function stopCamera(){
    camId++;acquiring=false;gate.reset();camStream?.getTracks().forEach(t=>t.stop());camStream=null;
    el('feed').parentNode.classList.remove('live');el('feed').srcObject=null;msg('cam','تشغيل الكاميرا');msg('candidate','—');msg('camStatus','الكاميرا متوقفة.');
  }
  const frame=document.createElement('canvas');const ctx=frame.getContext('2d');
  async function capture(id){
    if(id!==camId||!camStream)return;
    const v=el('feed');
    try{
      if(v.videoWidth){
        frame.width=Math.min(640,v.videoWidth);frame.height=Math.round(frame.width*v.videoHeight/v.videoWidth);
        ctx.drawImage(v,0,0,frame.width,frame.height);
        const blob=await new Promise(resolve=>frame.toBlob(resolve,'image/jpeg',.78));
        if(id!==camId)return;
        const r=await api('/api/camera',blob,'image/jpeg');if(id!==camId)return;
        const added=gate.update(r,performance.now());
        msg('candidate',r.present?r.letter:'—');
        msg('camStatus',!r.present?'اليد خارج الكادر':r.score<s.camera_threshold?'الإشارة غير مؤكدة':('ثبّت الإشارة · '+Math.round(r.score*100)+'٪'));
        if(added)camText.value+=added;
      }
      if(id===camId)setTimeout(()=>capture(id),28);
    } catch(e){if(id===camId){stopCamera();msg('camStatus',e.message);}}
  }
  el('cam').disabled=!state.camera;
  el('cam').onclick=async()=>{
    if(camStream||acquiring){stopCamera();return;}
    acquiring=true;const id=++camId;
    try{
      const stream=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:640},height:{ideal:480}},audio:false});
      if(id!==camId){stream.getTracks().forEach(t=>t.stop());return;}
      camStream=stream;el('feed').srcObject=stream;await el('feed').play();
      if(id!==camId)return;acquiring=false;el('feed').parentNode.classList.add('live');msg('cam','إيقاف الكاميرا');capture(id);
    }catch(e){if(id===camId){stopCamera();msg('camStatus','تعذّر تشغيل الكاميرا. '+e.message);}}
  };
  el('space').onclick=()=>{camText.value+=' ';};
  el('del').onclick=()=>{camText.value=ArabicCore.removeLast(camText.value);};
  el('erase').onclick=()=>{camText.value='';gate.reset();};
  const letter=el('letterChoice'),choice=el('poseChoice');
  for(const ch of state.letters)letter.add(new Option(ch,ch));
  function reviewPose(){
    const d=state.poses[letter.value]?.candidates[Number(choice.value)];
    msg('poseSource',d?.source||'أكمل التدريب أولًا.');if(d&&avatar){avatar.pose(d.points,160,letter.value);msg('stageLabel','مراجعة '+letter.value);}
  }
  function choices(){
    const p=state.poses[letter.value];choice.replaceChildren();
    p?.candidates.forEach((_,i)=>choice.add(new Option(String(i+1),String(i))));
    if(p)choice.value=String(p.selected);el('savePose').disabled=!p;
    msg('reviewMsg','');reviewPose();
  }
  choice.onchange=reviewPose;letter.onchange=choices;
  const blindButton=document.createElement('button');
  blindButton.textContent='اختبار الإشارات بدون تسميات';blindButton.disabled=Object.keys(state.poses).length!==31||!avatar;
  el('review').append(blindButton);
  let blindAvatar,blindOrder=[],blindGuesses=[],blindIndex=0;
  function promptBlind(){
    msg('blindCount',String(blindIndex+1)+' / '+blindOrder.length);el('guess').value='';
    const current=blindOrder[blindIndex];
    blindAvatar.pose(chosen(current),160,current);el('guess').focus();
  }
  blindButton.onclick=()=>{
    blindOrder=[...state.letters];blindIndex=0;blindGuesses=[];
    for(let i=blindOrder.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[blindOrder[i],blindOrder[j]]=[blindOrder[j],blindOrder[i]];}
    el('blind').showModal();el('nextBlind').disabled=false;msg('blindResults','');
    try{blindAvatar??=new HandAvatar(el('blindHand'));promptBlind();}
    catch(e){msg('blindResults',e.message);el('nextBlind').disabled=true;}
  };
  el('nextBlind').onclick=()=>{
    blindGuesses.push(el('guess').value.trim());blindIndex++;
    if(blindIndex<blindOrder.length){promptBlind();return;}
    el('nextBlind').disabled=true;msg('blindCount','اكتمل');
    msg('blindResults','الحرف | إجابة المراجع\n'+blindOrder.map((ch,i)=>ch+' | '+(blindGuesses[i]||'—')).join('\n'));
  };
  el('closeBlind').onclick=()=>el('blind').close();
  el('savePose').onclick=async()=>{
    const l=letter.value,i=Number(choice.value);
    try{await api('/api/pose',JSON.stringify({letter:l,index:i}),'application/json');state.poses[l].selected=i;
      msg('reviewMsg','تم حفظ نموذج الحرف.');}catch(e){msg('reviewMsg',e.message);}
  };
  for(const tab of document.querySelectorAll('.tab'))tab.onclick=()=>{
    cancelSpeech();stopCamera();stopPlayback();
    for(const t of document.querySelectorAll('.tab')){
      const on=t===tab;t.classList.toggle('active',on);t.setAttribute('aria-pressed',String(on));el(t.dataset.panel).hidden=!on;
    }
    if(tab.dataset.panel==='review')choices();
  };
  if(!state.camera || !state.speech)msg('setup',[
    !state.camera?'الكاميرا وحركات الحروف تحتاج إلى إتمام 02_TRAIN.cmd وإعادة التشغيل.':'',
    !state.speech?'الإملاء يحتاج إلى تحميل النموذج في 01_SETUP.cmd.':''].filter(Boolean).join(' '));
  window.addEventListener('pagehide',()=>{cancelSpeech();stopCamera();});
}
start().catch(e=>msg('setup',e.message));
