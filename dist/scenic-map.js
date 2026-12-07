import {geoToWorld} from './map.js?v=20261015-travel8';

const NS='http://www.w3.org/2000/svg';
const EXHIBITION=/展館|博物館|展示館|展覽館|紀念館|文物館|美術館|史料館|水族館|資料館|遊客中心/;
const QIMEI_ART=Object.freeze({
 '雙心石滬':'twin','小台灣':'taiwan','龍埕海蝕平台':'dragon','七美護海石獅':'lion','望夫石':'wife'
});
const REGION_VIEWS={
 '馬公市':[119.5680,23.5535,16],
 '湖西鄉':[119.6463,23.5752,26],
 '白沙鄉':[119.6010,23.6544,28],
 '西嶼鄉':[119.5042,23.5964,31],
 '望安鄉':[119.5048,23.3703,24],
 '七美鄉':[119.43275,23.2048,26.6]
};
export function scenicView(area,width,height){
 const view=REGION_VIEWS[area];
 if(!view)return null;
 if(width<700&&area==='七美鄉')return{point:geoToWorld(119.44566,23.21288),zoom:11.6};
 const [lng,lat,zoom]=view;
 return {point:geoToWorld(lng,lat),zoom:width<700?Math.max(zoom,zoom*height/(width*1.52)):zoom};
}
export function scenicImage(record,images){
 if(record.kind!=='sight'||EXHIBITION.test([record.name,record.category,record.special].join(' ')))return null;
 const art=record.area==='七美鄉'?QIMEI_ART[record.name]:null;
 return art?{src:`assets/scenic-v26/${art}.webp`,cutout:true}:images[0]?.src?{src:images[0].src.replace(/=w\d+$/,'=w320'),cutout:false}:null;
}
const overlaps=(a,b,gap=0)=>a.x<b.x+b.w+gap&&a.x+a.w+gap>b.x&&a.y<b.y+b.h+gap&&a.y+a.h+gap>b.y;

/* Place the whole card clear of the point. Prefer water or other open margins and
   keep existing map labels whenever there is insufficient room for an image. */
export function placeScenicCards(entries,{width,height,avoid=[],isWater}){
 const small=width<700, placed=[],imageLimit=small?2:5;
 const shifts=small?[0,46,-46,99,-99,152,-152,210,-210]:[0,47,-47,95,-95,142,-142,190,-190];
 let photos=0;
 for(const item of entries){
  const photo=!!item.photo&&photos<imageLimit;
  if(item.photo&&!photo)continue;
  const w=photo?(small?104:122):Math.min(145,Math.max(66,23+item.title.length*12));
  const h=photo?(small?78:86):28,gap=photo?(small?40:47):26;
  const candidates=[];
  for(const delta of shifts)for(const reach of [gap,gap+34,gap+78,gap+126])for(const side of [1,-1]){
   const x=side===1?item.x+reach:item.x-reach-w,y=item.y+delta-h/2;
   if(x<9||x+w>width-9||y<72||y+h>height-50) continue;
   const box={x,y,w,h};
   if(avoid.some(r=>overlaps(box,r,5))||placed.some(r=>overlaps(box,r,10)))continue;
   const sea=isWater?Number(isWater(x+w/2,y+h/2))+Number(isWater(x+7,y+7))+Number(isWater(x+w-7,y+h-7)):0;
   const score=Math.abs(delta)+reach+(side===1?0:13)-sea*(photo?39:26);
   candidates.push({...box,score,side});
  }
  if(!candidates.length)continue;
  candidates.sort((a,b)=>a.score-b.score);
  const {x,y,side}=candidates[0];
  const endX=side===1?x:x+w,endY=y+(photo?h*.43:h/2),bendX=item.x+(endX-item.x)*.49;
  placed.push({item,x,y,w,h,path:`M${item.x.toFixed(1)} ${item.y.toFixed(1)} H${bendX.toFixed(1)} L${endX.toFixed(1)} ${endY.toFixed(1)}`});
  if(photo)photos++;
 }
 return placed;
}

const HUD='.topbar,.map-tools,.map-zoom,.dock,.destination,.tide-bar,.ask,.ask-results,.place-layers,.geo-status,.compass,#joystick,#touch-action,#gps-chip,#enforce-alert';
const svg=(name)=>document.createElementNS(NS,name);
export class ScenicAnnotations{
 constructor(root,world,onSelect){
  this.root=root;this.world=world;this.onSelect=onSelect;this.cards=new Map();this.visible=new Set();
  this.connections=svg('svg');this.connections.setAttribute('aria-hidden','true');root.append(this.connections);
  this.next=0;
 }
 clear(){
  for(const {button,path,point} of this.cards.values()){button.remove();path.remove();point.remove();}
  this.cards.clear();this.visible.clear();this.root.hidden=true;this.next=0;
 }
 create(item){
  const button=document.createElement('button');button.type='button';button.className='scenic-callout';
  const title=document.createElement('span');title.textContent=item.title;
  if(item.photo){
   const img=document.createElement('img');
   img.alt='';img.decoding='async';img.draggable=false;
   img.className=item.photo.cutout?'scenic-art scenic-cutout':'scenic-art scenic-photo';
   img.src=item.photo.src;
   img.addEventListener('error',()=>{img.hidden=true;this.next=0;});
   button.append(img);
  }
  button.append(title);
  button.addEventListener('click',()=>{this.onSelect(item.node.index);});
  const path=svg('path'),point=svg('circle');point.setAttribute('r','3');this.connections.append(path,point);
  this.root.append(button);
  return {button,path,point};
 }
 update(engine,coast,records,selected,enabled,now){
  if(!enabled||!coast){
   if(!this.root.hidden){this.root.hidden=true;this.visible.clear();this.next=0;}
   return this.visible;
  }
  if(now<this.next)return this.visible;
  this.next=now+95;
  const area=this.world.getBoundingClientRect(),width=area.width,height=area.height;
  const avoid=[...document.querySelectorAll(HUD)].filter(el=>!el.hidden).map(el=>{
   const r=el.getBoundingClientRect();return{x:r.left-area.left,y:r.top-area.top,w:r.width,h:r.height};}).filter(r=>r.w>0&&r.h>0);
  const entries=[];
  for(const node of records){
   if(node.record.kind!=='sight')continue;
   const p=engine.project([node.x,1.014,node.z]);
   if(!p||p.x<3||p.x>width-3||p.y<70||p.y>height-52)continue;
   entries.push({node,title:node.record.name,photo:node.photo,x:p.x,y:p.y,selected:node.record.id===selected});
  }
  entries.sort((a,b)=>Number(b.selected)-Number(a.selected)||Number(!!b.photo)-Number(!!a.photo)||a.y-b.y);
  const water=new Map();
  const isWater=(x,y)=>{
   const key=`${Math.round(x/8)},${Math.round(y/8)}`;
   if(!water.has(key)){const p=engine.ground(x+area.left,y+area.top,.98);water.set(key,!!p&&!coast.isLand(p.x,p.z));}
   return water.get(key);
  };
  const positions=placeScenicCards(entries.slice(0,width<700?12:18),{width,height,avoid,isWater});
  this.visible=new Set(positions.map(p=>p.item.node.index));
  for(const [id,dom] of this.cards){
   if(this.visible.has(id))continue;
   dom.button.remove();dom.path.remove();dom.point.remove();this.cards.delete(id);
  }
  for(const p of positions){
   const id=p.item.node.index;
   let dom=this.cards.get(id);
   if(!dom){dom=this.create(p.item);this.cards.set(id,dom);}
   dom.button.style.transform=`translate3d(${Math.round(p.x)}px,${Math.round(p.y)}px,0)`;
   dom.button.style.width=p.w+'px';dom.button.style.minHeight=p.h+'px';
   dom.button.classList.toggle('target',p.item.selected);
   dom.path.setAttribute('d',p.path);dom.point.setAttribute('cx',p.item.x);dom.point.setAttribute('cy',p.item.y);
  }
  this.root.hidden=!positions.length;
  return this.visible;
 }
}
