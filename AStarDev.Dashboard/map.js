// The knowledge map. Data comes from data/map.js, written by tools/map.py.
'use strict';
if(window.KB){
const D=window.KB;
const NS='http://www.w3.org/2000/svg';
const svg=(tag,attrs,parent)=>{const e=document.createElementNS(NS,tag);for(const k in attrs)e.setAttribute(k,attrs[k]);parent.append(e);return e};
const P=D.pages,T=D.topics,DAY=864e5,num=s=>Date.parse(s+'T00:00:00Z')/DAY,iso=n=>new Date(n*DAY).toISOString().slice(0,10);
const nice=s=>new Date(s+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
P.forEach((p,i)=>{p.i=i;p.dn=p.days.map(num);p.out=new Set;p.in=new Set;p.fam=T[p.topic].family});
D.links.forEach(([a,b])=>{P[a].out.add(b);P[b].in.add(a)});
P.forEach(p=>p.r=5+2.6*Math.sqrt(p.in.size));

// Layout: place the topics first, then settle each topic's pages around its centre. No randomness, so the map looks the same every time.
const golden=2.39996;
T.forEach((t,i)=>{t.pages=P.filter(p=>p.topic===i).sort((a,b)=>b.r-a.r);
  t.pages.forEach((p,k)=>{p.x=12*Math.sqrt(k)*Math.cos(k*golden);p.y=12*Math.sqrt(k)*Math.sin(k*golden)});
  for(let s=0;s<300;s++){t.pages.forEach(p=>{p.x*=.97;p.y*=.97});push(t.pages,8)}
  t.rad=Math.max(30,...t.pages.map(p=>Math.hypot(p.x,p.y)+p.r))});
function push(list,gap){for(let a=0;a<list.length;a++)for(let b=a+1;b<list.length;b++){const p=list[a],q=list[b],dx=q.x-p.x||.01,dy=q.y-p.y||.01,d=Math.hypot(dx,dy),o=(p.r+q.r+gap-d)/2;
  if(o>0){const x=dx/d*o,y=dy/d*o;p.x-=x;p.y-=y;q.x+=x;q.y+=y}}}
const C=T.map((t,i)=>({t,r:t.rad+16,x:0,y:0})).filter(c=>c.t.pages.length),pull={};
D.links.forEach(([a,b])=>{const x=P[a].topic,y=P[b].topic;if(x!==y){const k=x<y?x+','+y:y+','+x;pull[k]=(pull[k]||0)+1}});
C.sort((a,b)=>a.t.family-b.t.family).forEach((c,i)=>{const w=i/C.length*2*Math.PI;c.x=420*Math.cos(w);c.y=300*Math.sin(w)});
const byTopic=new Map(C.map(c=>[T.indexOf(c.t),c]));
for(let s=0;s<600;s++){const h=1-s/600;
  C.forEach(c=>{c.x*=1-.006*h;c.y*=1-.012*h});
  for(const k in pull){const[a,b]=k.split(',').map(i=>byTopic.get(+i)),f=.0015*Math.min(pull[k],8)*h,dx=(b.x-a.x)*f,dy=(b.y-a.y)*f;a.x+=dx;a.y+=dy;b.x-=dx;b.y-=dy}
  C.forEach((a,i)=>C.forEach((b,j)=>{if(j>i&&a.t.family===b.t.family){const dx=(b.x-a.x)*.006*h,dy=(b.y-a.y)*.006*h;a.x+=dx;a.y+=dy;b.x-=dx;b.y-=dy}}));
  push(C,26)}
C.forEach(c=>c.t.pages.forEach(p=>{p.x+=c.x;p.y+=c.y}));

// Draw
const E=D.links.filter(([a,b])=>a<b||!P[b].out.has(a)).map(([a,b])=>{const p=P[a],q=P[b],mx=(p.x+q.x)/2-(q.y-p.y)*.12,my=(p.y+q.y)/2+(q.x-p.x)*.12;
  return{a,b,e:svg('path',{class:'edge',d:`M${p.x} ${p.y}Q${mx} ${my} ${q.x} ${q.y}`},$('edges'))}});
P.forEach(p=>{p.g=svg('g',{class:'page',transform:`translate(${p.x} ${p.y})`},$('pages'));
  svg('circle',{class:'hit',r:Math.max(p.r+4,12),fill:'transparent'},p.g);svg('circle',{class:'body',r:p.r,fill:`var(--f${p.fam})`},p.g);
  svg('circle',{class:'new',r:p.r+3},p.g);if(p.gaps.length)svg('circle',{class:'gap',r:p.r+7},p.g);
  svg('text',{class:'name',y:p.r+14},p.g).textContent=p.id.replace(/^(gotcha|decision)-/,'').replaceAll('-',' ').slice(0,34);
  p.g.onpointerenter=()=>{hover=p.i;paint();tip(p)};p.g.onpointerleave=()=>{hover=null;$('tip').style.display='none';paint()};
  p.g.onclick=()=>{if(!moved)select(p.i)}});
C.forEach(c=>{c.label=svg('text',{class:'topic',x:c.x,y:c.y-c.t.rad-6,'font-size':15},$('labels'));c.label.textContent=c.t.name});

// State
let hover=null,sel=null,moved=false,word='',timer=null;const off=new Set;
const first=Math.min(...P.map(p=>p.dn[0])),last=num(D.built);let now=last;
$('time').max=last-first;$('time').value=last-first;
const pressed=id=>$(id).getAttribute('aria-pressed')==='true';
const isNew=p=>p.dn.some(d=>d<=now&&d>now-7),exists=p=>p.dn[0]<=now;
const match=p=>exists(p)&&!off.has(p.fam)&&(!pressed('onlynew')||isNew(p))&&(!pressed('onlygap')||p.gaps.length)&&
  word.split(/\s+/).every(w=>(p.id.replaceAll('-',' ')+' '+p.text+' '+T[p.topic].name).toLowerCase().includes(w));
function paint(){const f=hover??sel,near=f===null?null:new Set([f,...P[f].out,...P[f].in]),ok=P.map(match);
  P.forEach((p,i)=>{const c=p.g.classList;c.toggle('gone',!exists(p));c.toggle('isnew',isNew(p));c.toggle('sel',i===sel);
    c.toggle('dim',!ok[i]&&!(near&&near.has(i))||!!near&&!near.has(i));c.toggle('near',!!near&&near.has(i)||zoom>2.2||(ok[i]&&(word!==''||pressed('onlynew')||pressed('onlygap'))))});
  E.forEach(({a,b,e})=>{const c=e.classList,on=f!==null&&(a===f||b===f);c.toggle('gone',!exists(P[a])||!exists(P[b]));c.toggle('on',on);c.toggle('dim',near?!on:!(ok[a]&&ok[b]))});
  C.forEach(c=>{c.label.classList.toggle('gone',!c.t.pages.some(exists));c.label.classList.toggle('dim',!c.t.pages.some(p=>ok[p.i]))});
  $('when').textContent=`${nice(iso(now))}: ${count(P.filter(exists).length,'page')}`}
function tip(p){const t=$('tip'),m=$('map').getBoundingClientRect(),b=p.g.getBoundingClientRect();
  t.replaceChildren(el('strong',{textContent:p.text}),el('br'),el('span',{textContent:`${T[p.topic].name}. ${count(p.in.size,'page')} link here.`}));t.style.display='block';
  t.style.left=Math.max(8,Math.min(b.right-m.left+8,m.width-t.offsetWidth-8))+'px';t.style.top=Math.max(8,Math.min(b.top-m.top,m.height-t.offsetHeight-8))+'px'}
const go=(i,label)=>el('li',{},el('button',{className:'go',onclick:()=>select(i,true)},Object.assign(el('span',{className:'dot'}),{style:`background:var(--f${P[i].fam})`}),label));
const list=(title,ids)=>ids.length?[el('h3',{textContent:title}),el('ul',{},...ids.map(i=>go(i,P[i].text)))]:[];
const stat=(n,t)=>el('div',{},el('b',{textContent:n}),t);
function side(){const s=$('side'),seen=P.filter(exists);s.scrollTop=0;
  if(sel===null){const fresh=seen.filter(isNew).sort((a,b)=>Math.max(...b.dn.filter(d=>d<=now))-Math.max(...a.dn.filter(d=>d<=now))),ask=P.filter(p=>p.gaps.length);
    s.replaceChildren(...jobRows(),el('h3',{textContent:'Knowledge map'}),el('div',{className:'stats'},stat(seen.length,'pages'),stat(E.filter(e=>exists(P[e.a])&&exists(P[e.b])).length,'links'),stat(fresh.length,'changed in 7 days'),stat(ask.length,'open questions')),
      el('p',{className:'soft',textContent:'Select a page to see what it links to.'}),el('h3',{textContent:'Open questions'}),el('ul',{},...ask.flatMap(p=>p.gaps.map(g=>go(p.i,g)))),...list('Changed in the last 7 days',fresh.map(p=>p.i)));return}
  const p=P[sel],ln=[...p.out],back=[...p.in].filter(i=>!p.out.has(i));
  s.replaceChildren(el('button',{textContent:'Back to overview',onclick:()=>select(null)}),el('h2',{textContent:p.text,style:'margin-top:14px'}),
    el('p',{className:'soft',textContent:p.id}),el('p',{textContent:T[p.topic].name}),
    el('p',{className:'soft',textContent:`Added ${nice(p.days[0])}. Last changed ${nice(p.days.at(-1))}.`}),
    el('a',{className:'open',textContent:'Open in Obsidian',href:'obsidian://open?path='+encodeURIComponent(`${D.wiki}/${p.id}.md`)}),
    ...(p.gaps.length?[el('h3',{textContent:'Open question'}),...p.gaps.map(g=>el('p',{textContent:g}))]:[]),
    ...list('Links to',ln),...list('Linked from',back))}
function select(i,centre){sel=i===sel&&!centre?null:i;if(centre&&pressed('astable'))flip('astable');
  if(sel!==null&&centre){const p=P[sel];zoom=Math.max(zoom,1.4*base);ox=size().w/2-p.x*zoom;oy=size().h/2-p.y*zoom;view()}side();paint()}

// Pan and zoom
let zoom=1,base=1,ox=0,oy=0;const S=document.querySelector('#map svg'),size=()=>({w:$('map').clientWidth,h:$('map').clientHeight});
function view(){$('world').setAttribute('transform',`translate(${ox} ${oy}) scale(${zoom})`);C.forEach(c=>{c.label.setAttribute('font-size',Math.min(22,Math.max(11,12/zoom)));c.label.setAttribute('y',c.y-c.t.rad-6)});spread()}
// Move a topic name up a line when it would cover another one.
function spread(){const done=[];[...C].sort((a,b)=>b.y-b.t.rad-a.y+a.t.rad).forEach(c=>{let b=c.label.getBBox();for(let n=0;n<4;n++){const hit=done.find(d=>b.x<d.x+d.width&&d.x<b.x+b.width&&b.y<d.y+d.height&&d.y<b.y+b.height);if(!hit)break;c.label.setAttribute('y',+c.label.getAttribute('y')-(b.y+b.height-hit.y)-1);b=c.label.getBBox()}done.push(b)})}
function fit(){const x0=Math.min(...C.map(c=>c.x-c.r)),x1=Math.max(...C.map(c=>c.x+c.r)),y0=Math.min(...C.map(c=>c.y-c.r))-24,y1=Math.max(...C.map(c=>c.y+c.r)),{w,h}=size();
  zoom=base=Math.min(w/(x1-x0+40),h/(y1-y0+30));ox=w/2-(x0+x1)/2*zoom;oy=h/2-(y0+y1)/2*zoom;view();paint()}
S.addEventListener('wheel',e=>{e.preventDefault();const b=S.getBoundingClientRect(),x=e.clientX-b.left,y=e.clientY-b.top,z=Math.min(8,Math.max(base*.6,zoom*Math.exp(-e.deltaY*.0015)));
  ox=x-(x-ox)*z/zoom;oy=y-(y-oy)*z/zoom;zoom=z;view();paint()},{passive:false});
let grab=null;S.onpointerdown=e=>{grab=[e.clientX-ox,e.clientY-oy,e.clientX,e.clientY];moved=false};
window.addEventListener('pointermove',e=>{if(!grab)return;if(Math.hypot(e.clientX-grab[2],e.clientY-grab[3])>4)moved=true;if(moved){S.classList.add('drag');ox=e.clientX-grab[0];oy=e.clientY-grab[1];view()}});
window.addEventListener('pointerup',()=>{grab=null;S.classList.remove('drag')});
S.addEventListener('click',e=>{if(!moved&&!e.target.closest('.page')&&sel!==null)select(null)});

// Controls
D.families.forEach((f,i)=>{if(P.some(p=>p.fam===i))$('fams').append(el('button',{onclick(){off.has(i)?off.delete(i):off.add(i);this.setAttribute('aria-pressed',!off.has(i));refresh()}},Object.assign(el('span',{className:'dot'}),{style:`background:var(--f${i})`}),f))});
document.querySelectorAll('#fams button').forEach(b=>b.setAttribute('aria-pressed','true'));
const flip=id=>{$(id).setAttribute('aria-pressed',!pressed(id));refresh()};
['onlynew','onlygap','astable'].forEach(id=>$(id).onclick=()=>flip(id));
$('find').oninput=e=>{word=e.target.value.trim().toLowerCase();refresh()};
$('find').onkeydown=e=>{if(e.key==='Enter'){const p=P.find(match);if(word&&p)select(p.i,true)}};
window.addEventListener('keydown',e=>{if(e.key==='Escape'&&!document.querySelector('dialog[open]')){$('find').value='';word='';select(null);refresh()}});
$('fit').onclick=fit;window.addEventListener('resize',fit);
const setDay=d=>{now=d;$('time').value=d-first;if(sel!==null&&!exists(P[sel]))sel=null;side();refresh()};
const stop=()=>{clearInterval(timer);timer=null;$('play').textContent='Play growth'};
$('time').oninput=e=>{stop();setDay(first+ +e.target.value)};
$('play').onclick=()=>{if(timer)return stop();if(now>=last)setDay(first);$('play').textContent='Pause';timer=setInterval(()=>now>=last?stop():setDay(now+1),140)};
let sort=[3,-1];const cols=[['Page',p=>p.text],['Topic',p=>T[p.topic].name],['Links in',p=>p.in.size],['Changed',p=>p.days.at(-1)],['Added',p=>p.days[0]],['Open question',p=>p.gaps.length?'Yes':'']];
function refresh(){paint();const box=$('table'),on=pressed('astable');box.style.display=on?'block':'none';if(!on)return;
  const key=cols[sort[0]][1],rows=P.filter(match).sort((a,b)=>{const x=key(a),y=key(b);return(x<y?-1:x>y?1:0)*sort[1]});
  box.replaceChildren(el('table',{},el('thead',{},el('tr',{},...cols.map(([t],i)=>{const h=el('th',{textContent:t+(sort[0]===i?(sort[1]>0?' ▲':' ▼'):''),tabIndex:0});h.onclick=()=>{sort=[i,sort[0]===i?-sort[1]:1];refresh()};h.onkeydown=e=>{if(e.key==='Enter')h.onclick()};return h}))),
    el('tbody',{},...rows.map(p=>el('tr',{},...cols.map(([,f],i)=>el('td',{},i?String(f(p)):el('button',{className:'go',textContent:p.text,onclick:()=>select(p.i,true)}))))))))}
window.showOverview=()=>{if(sel!==null)select(null);else side()};
window.refreshOverview=()=>{if(sel===null){const y=$('side').scrollTop;side();$('side').scrollTop=y}};
side();fit();
}else{
$('map').textContent='No map data yet. Run tools/map.py, or check that the dashboard-data timer is running.';
window.showOverview=window.refreshOverview=()=>$('side').replaceChildren(...jobRows());
showOverview();
}
