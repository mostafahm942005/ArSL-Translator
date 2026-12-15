'use strict';
const assert=require('node:assert/strict');
const {tokenize,removeLast,CameraCommit}=require('../web/core.js');
const settings=require('../settings.json');
const alphabet=[...'ابتثجحخدذرزسشصضطظعغفقكلمنهوي','ة','ال','لا'];
function spell(t,overrides={}){return tokenize(t,alphabet,settings,overrides);}
function result(t,opts){return spell(t,opts).tokens.map(x=>x.ch);}
assert.deepEqual(result('إيمان،'),['ا','ي','م','ا','ن']);
assert.deepEqual(result('ا\u0655يمان'),result('إيمان'));
assert.deepEqual(result('مُحَمَّد'),result('محمد'));
assert.deepEqual(result('المدرسة'),['ال','م','د','ر','س','ة']);
assert.deepEqual(result('سالم'),['س','ا','ل','م']);
assert.deepEqual(result('سلام'),['س','ل','ا','م']);
assert.deepEqual(result('لا'),['لا']);
assert.deepEqual(result('ﻻ'),['لا']);
assert.deepEqual(result('  مصر،   لا!'),['م','ص','ر',' ','لا']);
assert.equal(spell('مصطفى').errors[0].ch,'ى');
assert.deepEqual(result('مصطفى',{'ى':'ي'}),['م','ص','ط','ف','ي']);
assert.deepEqual(spell('ؤئء').errors.map(x=>x.ch),['ؤ','ئ','ء']);
assert.deepEqual(result(' ؟ '),[]);
assert.equal(removeLast('ال'),'ا');
const g=new CameraCommit(settings);
const sample=(c,score=1)=>({present:true,letter:c,score});
const out=[];function feed(s,t){const x=g.update(s,t);if(x)out.push(x);}
for(let t=0;t<=3000;t+=100)feed(sample('م'),t);
feed(sample('م',.3),3100);feed(sample('م'),3200);
for(let t=3300;t<=3600;t+=100)feed({present:false},t);
for(let t=3700;t<=4300;t+=100)feed(sample('م'),t);
for(let t=4400;t<=4900;t+=100)feed(sample('ر'),t);
assert.equal(out.join(''),'ممر');
g.reset();assert.equal(g.update(sample('أ'),0),null);assert.equal(g.update(sample('أ'),2000),null);
console.log('Spelling, groups, source preservation, hold, release, rejection, and repeated-letter checks passed.');
