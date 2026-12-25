const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');

// Execute the actual standalone demo script against a small simulated DOM;
// browser smoke checks cover its real event controls and visual rendering.
function setup(){
 class Element {
  constructor(tag='div'){this.tagName=tag;this.children=[];this.value='';this.style={setProperty(){}};this.classList={toggle(){}};this.attrs={};this.clientWidth=600;this.offsetLeft=0;}
  append(...children){this.children.push(...children);}
  add(option){this.append(option);}
  replaceChildren(){this.children=[];this.textContent='';}
  setAttribute(name,value){this.attrs[name]=value;}
  querySelectorAll(sel){return this.children.filter(x=>sel==='button'?x.tagName==='button':x.className==='mark');}
  focus(){}
 }
 const elements=new Map();
 const get=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
 const document={getElementById:get,createElement:tag=>new Element(tag),createElementNS:(_,tag)=>new Element(tag),querySelector:()=>new Element('details')};
 const script=readFileSync(join(__dirname,'../docs/try-it.html'),'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
 vm.runInNewContext(script,{document,window:{addEventListener(){}},Option:class {constructor(label,value){this.label=label;this.value=value;}}});
 const change=(id,value,event='onchange')=>{get(id).value=value;get(id)[event]();};
 const receipt=()=>get('rows').children.map(n=>n.children.map(c=>c.textContent));
 return {get,change,receipt,click:id=>get(id).onclick()};
}
test('custom empty cut removes every stale mapped note and export marker',()=>{
 const {get,change,receipt}=setup();
 assert.equal(get('summary').textContent,'2 mapped · 0 ambiguous · 1 unresolved');
 change('cut','custom');
 for(let i=1;i<=4;i++)change('clip'+i,'');
 assert.equal(get('length').textContent,'0 s · 0 frames');
 assert.equal(get('summary').textContent,'0 mapped · 0 ambiguous · 3 unresolved');
 assert.equal(get('after').children.length,0);
 assert.equal(get('newTime').textContent,'None');
 assert.equal(get('events').textContent,'No markers');
 assert.doesNotMatch(get('edl').textContent,/\b001\s+AX/);
 assert.deepEqual(receipt().map(r=>r.slice(2)),[['Omitted','Unresolved'],['Omitted','Unresolved'],['Omitted','Unresolved']]);
 // B has no original sample note. A2 contains n2.
 change('clip1','B');
 assert.equal(get('summary').textContent,'0 mapped · 0 ambiguous · 3 unresolved');
 change('clip1','A2');
 assert.deepEqual(receipt().map(r=>r.slice(2)),[['Omitted','Unresolved'],['0.5 s','Mapped'],['Omitted','Unresolved']]);
 assert.match(get('edl').textContent,/01:00:00:12/);
 // A leading gap remains visible and moves the uniquely mapped note.
 change('offset','24','oninput');
 assert.equal(get('after').children[0].className,'gap');
 assert.equal(receipt()[1][2],'1.5 s');
 assert.match(get('edl').textContent,/01:00:01:12/);
 change('clip1','');
 assert.equal(get('length').textContent,'1 s · 24 frames');
 assert.equal(get('after').children[0].className,'gap');
 assert.equal(get('summary').textContent,'0 mapped · 0 ambiguous · 3 unresolved');
 assert.equal(get('events').textContent,'No markers');
});
test('repeated range, restored range and moved notes retain honest mapping',()=>{
 const {get,change,receipt,click}=setup();
 change('cut','repeat');
 assert.equal(get('summary').textContent,'1 mapped · 1 ambiguous · 1 unresolved');
 assert.deepEqual(receipt()[0].slice(2),['2 matches','Ambiguous']);
 assert.doesNotMatch(get('edl').textContent,/n1: Check lighting/);
 change('cut','restore');
 assert.equal(get('summary').textContent,'3 mapped · 0 ambiguous · 0 unresolved');
 click('reset');
 change('cut','custom');for(let i=1;i<=4;i++)change('clip'+i,'');
 change('clip1','B');
 // n2 initially belongs to A2 (frame 36); moving twice reaches B's first frame.
 get('rows').children[1].onclick();
 click('more');click('more');
 assert.deepEqual(receipt()[1].slice(2),['0 s','Mapped']);
 assert.match(get('edl').textContent,/01:00:00:00/);
});
