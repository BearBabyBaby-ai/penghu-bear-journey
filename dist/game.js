import {Engine,Geometry,buildWorld,buildMapMarkers,movePlayer,insideIsland,clamp} from './engine.js?v=20261207-v26';
import {KINDS,AREAS,makeTour,filterRecords,interpolateTide,cleanSave,minute} from './model.js?v=20261204-kinds';
import {MAP,mapPosition,worldToGeo,LAYERS,WORLD_METRES} from './map.js?v=20261015-travel8';
import {RoadNavigation,loadRoads} from './roads.js?v=20261026-enf4';
import {Coastline,loadTerrain} from './coastline.js?v=20261015-travel8';
import {TileMap} from './tiles.js?v=20261015-travel8';
import {mapPlaces,placeCounts,shownPlaces,categoryKinds,labelLayout,regionalSpawn,REGION_STARTS,MAP_MARKER_LABEL_Y} from './places.js?v=20261204-kinds';
import {placeImages,imageSource} from './media.js?v=20261125-live1';
import {TravelPlanner,Journey,loadFerries} from './travel.js?v=20261026-enf2';
import {askPlaces} from './ask.js?v=20261204-kinds';
import {loadFerrySheet} from './ferry-sheet.js?v=20261016-sheet1';
import {loadBuildings} from './buildings.js?v=20261207-v26';
import {GpsNav} from './gpsnav.js?v=20261026-enf4';
import {loadSheetData} from './sheet-data.js?v=20261204-kinds';
import {migrateId,migrateSave} from './id-migrate.js?v=20261125-live1';
import {scenicView,scenicImage,ScenicAnnotations} from './scenic-map.js?v=20261207-v26';
// 立體建築：地圖預設斜一點，才看得出建物高度（全區總覽與分海動畫仍維持原本角度）
const MAP_3D_TILT=.86,SCENIC_ANGLE=.17;
// 熊寶大小不隨視角改變：一律換算成原本地圖視角（1.12）時的大小，騎車／搭船熊寶跟著原始熊寶等比
const BEAR_REF_TILT=1.12,BEAR_TILT_FIX=()=>Math.cos(BEAR_REF_TILT)/Math.max(.2,Math.cos(engine.tilt));
import {loadEnforcement,groupPoints,checkAlerts,alertText,alongRoute,distanceAhead} from './enforcement.js?v=20261125-live1';
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const clock=m=>`${String(Math.floor(m/60)).padStart(2,'0')}:${String(Math.round(m%60)).padStart(2,'0')}`;
const SAVE_KEY='bear-penghu-3d-v1';
let data,engine,navigation,nodes=[],route=[],save,player={x:0,z:6,facing:0},started=false,target=null,destination=null,nearest=null,keys=new Set(),last=0,elapsed=0,moving=false,tideHeight=0,simMinute=600,currentPanel='',atlasKind='',atlasArea='',atlasQuery='',atlasLimit=24,tideTab='sea',tideDate=today(),forecastBlock=0,joystick={x:0,y:0},toastTimer,saveAvailable=true,performanceLow=false,mapOverview=false,observingSea=false;
let destinationKey='';
const enabledKinds=categoryKinds();
let journey=null,mapReady=false,mapReturn=null,lastRoadPoint=null,routeRevision=-1,persistElapsed=0;
let inspectPoint=null,scenicAnnotations;
const displayedNodes=()=>{if(!mapMode())return nodes;const shown=shownPlaces(nodes,enabledKinds);return target&&!shown.includes(target)?[...shown,target]:shown};
const areaNodes=()=>nodes.filter(n=>n.record.area===$('#region').value);
const regionSpawn=()=>regionalSpawn(nodes,$('#region').value);
const mapMode=()=>!!engine?.mapVisible;
const approach=n=>mapMode()?n.approach:{x:n.x,z:n.z+1.8};
const distanceTo=n=>{const p=approach(n);if(!p)return Infinity;const straight=Math.hypot(p.x-player.x,p.z-player.z);return mapMode()?(straight>interactionRange()?Infinity:navigation?.distance(player,p,interactionRange())??Infinity):straight};
const interactionRange=()=>mapMode()?.3:2.8;
function stopWalking(){destination=null;route=[];if(mapMode())journey?.cancel();if(engine?.routeMesh&&!journey?.inTransit)engine.setRoute(null);routeRevision=-1}
function clearTarget(){target=null;destinationKey='';stopWalking();if(gpsNav){gpsNav=null;engine?.setRoute(null);routeRevision=-1}gps.pendingNav=null;gps.navDone=false;$('#destination').hidden=true;document.body.classList.remove('has-target');$$('.place-label').forEach(el=>el.classList.remove('target'))}
function updatePlaceLayers(){
 const counts=placeCounts(data.records),mapped=Object.values(counts).reduce((s,c)=>s+c.mapped,0),shown=displayedNodes().length;
 for(const [kind,c] of Object.entries(counts))$('#place-kind').querySelector(`[value="${kind}"]`).textContent=`${KINDS[kind].label}（${c.total}）`;$('#place-kind').querySelector('[value="all"]').textContent=`全部地點（${data.records.length}）`;
 $('#places-summary').textContent=`顯示 ${shown} 個地點 · 數字標記可點開查看`;
 $('#place-layers').hidden=!mapMode();
}
function refreshPlaceVisibility(){
 engine.setWorld(buildMapMarkers(displayedNodes()));updatePlaceLayers();
}
function selectMapPlace(n){
 if(!mapMode()){setTarget(n);return}
 const nearby=n.cluster?.length>1?n.cluster:[n];
 if(nearby.length<2){setTarget(n);return}
 keys.clear();$('#detail-body').innerHTML=`<span class="eyebrow">地標選擇</span><h2>此處有 ${nearby.length} 個地標</h2><p>選擇要查看的美食、景點或廟宇。</p><div class="atlas-list">${nearby.map(other=>`<button class="atlas-item" data-map-place="${other.index}"><span class="kind-tile" style="--tag:${KINDS[other.record.kind].color}">${KINDS[other.record.kind].symbol}</span><div><h3>${escape(other.record.name)}</h3><p>${KINDS[other.record.kind].label} · ${escape(other.record.area)}</p></div></button>`).join('')}</div>`;
 $$('[data-map-place]').forEach(button=>button.onclick=()=>{$('#details').close();setTarget(nodes[Number(button.dataset.mapPlace)])});$('#details').showModal();
}
function planTrip(point,label=''){
 if(!mapMode()){destination=point;return true}
 if(!navigation||!journey||!point){toast(navigation?'此地點附近沒有已收錄道路。':'道路與港口資料尚未就緒。');return false}
 if(!navigation.isOnRoad(point))point=navigation.snap(point.x,point.z,.4);
 if(!point){toast('請點選道路；熊寶不會穿越建物或步行渡海。');return false}
 if(gps.on)return startGpsNav(point,{recordId:target?.record.id||'',area:$('#region').value,name:target?.record.name||label||''}); /* 開著定位：從你的位置導航，熊寶跟著你 */
 const result=journey.request(player,point,{recordId:target?.record.id||'',area:$('#region').value,name:target?.record.name||''});
 if(!result){stopWalking();toast('此處沒有連通道路或已收錄港口航線，熊寶留在原位。');return false}
 inspectPoint=null;mapOverview=false;routeRevision=-1;if(gps.on&&(gps.follow||gps.camera)){gps.follow=false;gps.camera=false;updateGpsUI()}persist();
 toast(result.queued?'已更新目的地，抵達下一港口後會接續導航。':result.plan.ports.length?`先沿路到港口，再搭船：${result.plan.ports.join(' → ')}`:`沿道路自動前往${target?.record.name||'目的地'}。`);return true;
}
const sourceFooter=()=>`<div class="source-foot"><p>讀取日期 ${data.meta.readAt}，本版使用讀取時的資料快照。<br>底圖：臺灣通用電子地圖／OpenStreetMap，地標依原表經緯度定位。陸海採隨遊戲提供的國土測繪村里圖資聯集外輪廓判定。<br>道路：© OpenStreetMap contributors，道路資料快照 2021-12-17，可能缺少新道路。自動前往和搖桿僅沿收錄道路；離島經已收錄港口搭船；未收錄航線不會自動轉移。地標位置保留原表坐標，互動點取附近道路，與入口可能有距離。<br>陸域資料版本：${escape(navigation?.coast.meta.timestamp||'尚未取得')}。陸域檔案與遊戲一同提供，出發不需查詢外部海岸服務。此輪廓由行政圖資衍生，不反映即時潮位，也不代表實際可通行範圍。</p><a href="https://maps.nlsc.gov.tw/" target="_blank" rel="noopener noreferrer">國土測繪圖資服務雲 ↗</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors（ODbL）↗</a></div>`;

function toast(msg){$('#toast').textContent=msg;$('#toast').classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.remove('visible'),3800)}
function persist(){try{
 save.area=mapReturn?.area||$('#region').value;const actor=mapReturn?.player||player;
 if(navigation?.isOnRoad(actor))lastRoadPoint={edge:actor.edge,t:actor.t};
 if(mapReady){save.position=lastRoadPoint;save.journey=journey?.snapshot()||null}
 localStorage.setItem(SAVE_KEY,JSON.stringify(save));
 }catch{if(saveAvailable){toast('此瀏覽器無法儲存進度，請從手帳匯出備份。');saveAvailable=false}}
}
function updateProgress(){
 $('#stamp-count').textContent=Object.keys(save.stamps).length;
 for(const n of nodes){const el=$(`#label-${n.index}`);if(el)el.classList.toggle('collected',!!save.stamps[n.record.id])}
}
function start(){
 if(started)return;started=true;document.body.classList.remove('not-started');$('#intro').hidden=true;
 mapOverview=false;engine.zoom=innerWidth<700?10:12;if(!mapMode())target=nodes.find(n=>!save.stamps[n.record.id])||nodes[0];updateDestination();toast('用類別選單選美食、景點或廟宇；數字標記可點開，切換鄉市會自動導航。');
}
function setRegion(area,record=null,mode='map'){
 const enteringTide=mode==='tide';
 if(enteringTide&&mapMode())mapReturn={player:{...player},area:$('#region').value,targetId:target?.record.id};
 const returning=!enteringTide?mapReturn:null,previous=returning?.player||player;
 inspectPoint=null;$('#region').value=area;observingSea=enteringTide;destinationKey='';
 const mapped=!observingSea;nodes=mapped?mapPlaces(data.records,navigation):tideNodes();
 if(!mapped&&record&&!nodes.some(n=>n.record.id===record.id)){const slot=nodes.find(n=>n.record.kind===record.kind)||nodes[0];slot.record=record}
 engine.mapVisible=mapped;destination=null;route=[];
 if(mapped){
  for(const n of nodes)n.photo=scenicImage(n.record,placeImages(n.record));
  scenicAnnotations?.clear();
  player=previous;
  if(!mapReady){
   const pos=save.position,valid=Number.isInteger(pos?.edge)&&navigation?.edges[pos.edge]&&Number.isFinite(pos.t)&&pos.t>=0&&pos.t<=1;
   player=navigation?(valid?{...navigation.point(pos.edge,pos.t),facing:0}:regionSpawn()||previous):{...(mapPosition(nodes.find(n=>n.record.id===REGION_STARTS[area])?.record||areaNodes()[0]?.record)||previous),facing:0};
   if(navigation){journey?.restore(player,save.journey);mapReady=true}
  }
  mapReturn=null;
 }else player={x:0,z:6,facing:0};
 target=record?nodes.find(n=>n.record.id===record.id):mapped?nodes.find(n=>n.record.id===(returning?.targetId||journey?.meta.recordId))||null:null;
 engine.setWorld(mapped?buildMapMarkers(displayedNodes()):buildWorld(nodes,area));
 engine.angle=mapped?(engine.scenic?SCENIC_ANGLE:0):.65;engine.tilt=mapped?MAP_3D_TILT:.78;engine.focus=[player.x,0,player.z];if(started){mapOverview=false;engine.zoom=innerWidth<700?10:12}
 $('#labels').innerHTML=nodes.map(n=>`<button class="place-label" id="label-${n.index}" data-node="${n.index}" style="--tag:${KINDS[n.record.kind].color}" title="${escape(KINDS[n.record.kind].label+' · '+n.record.name)}" aria-label="選取${escape(n.record.name)}" hidden><span class="dot">${KINDS[n.record.kind].symbol}</span><span class="place-name">${escape(n.record.name)}</span></button>`).join('');
 $$('.place-label').forEach(el=>{const n=nodes[Number(el.dataset.node)];n.label=el;el.addEventListener('click',()=>{start();selectMapPlace(n)})});
 $('#scene-label').textContent=observingSea?'奎壁山 · 分海觀察示意':`${area} · 道路與港口探索`;
 $('#map-note').textContent=mapped?'橘線：道路 · 藍色虛線：搭船示意':'分海動畫 · 按「返回地圖」回到原位';
 routeRevision=-1;updatePlaceLayers();persist();updateProgress();updateDestination();
}
/* 分海動畫場景只放「奎壁山摩西分海」本身（放在礫石步道起點旁），不再隨機帶入湖西鄉其他地點 */
function tideNodes(){const r=data.records.find(x=>x.id===migrateId('sight-47'));return r?[{record:r,x:17.5,z:-1.5,index:0}]:[]}
function returnToMap(){if(!mapMode())setRegion(mapReturn?.area||save.area)}
/* 沿路／搭船前往某個港口（鄉市選單的離島、交通船面板共用） */
function goToPort(port,area=port.area){if($('#details').open)$('#details').close();closePanel();returnToMap();start();target=null;destinationKey='';$('#destination').hidden=true;document.body.classList.remove('has-target');$$('.place-label').forEach(el=>el.classList.remove('target'));if(area)$('#region').value=area;$('#scene-label').textContent=`前往${port.name}`;planTrip({...port.road},port.name);persist()}
/* 選離島鄉市：目的地為該島下船的港口本身（望安潭門港、七美南滬港），不再續走到島上地標 */
const REGION_PORTS={'望安鄉':'wangan','七美鄉':'qimei'};
function navigateRegion(area){
 const port=REGION_PORTS[area]&&journey?.planner?.port(REGION_PORTS[area]);
 if(port){goToPort(port,area);showRegionInfo(area);return}
 returnToMap();const point=regionalSpawn(nodes,area),record=nodes.find(n=>n.record.id===point?.startRecordId)?.record;
 if(!record){toast('此區尚無可用道路目的地，熊寶留在原位。');showRegionInfo(area);return}
 navigateTo(record);showRegionInfo(area);
}
function setTarget(n,walk=false){if(!n)return;if(!walk)stopWalking();target=n;destinationKey='';if(!enabledKinds[n.record.kind]){$('#place-kind').value=n.record.kind;Object.assign(enabledKinds,categoryKinds(n.record.kind));if(mapMode())refreshPlaceVisibility()}if(mapOverview)engine.zoom=innerWidth<700?10:12;mapOverview=false;inspectPoint=mapMode()?{x:n.x,z:n.z}:null;if(walk)planTrip(approach(n));updateDestination()}
function updateDestination(){
 const visible=started&&!!target;$('#destination').hidden=!visible;document.body.classList.toggle('has-target',visible);if(!visible)return;
 const r=target.record,photo=placeImages(r)[0],end=approach(target),navGoal=!!gpsNav&&gpsNav.meta.recordId===r.id,isGoal=navGoal||journey?.active&&journey.meta.recordId===r.id,queued=journey?.pending?.meta.recordId===r.id;
 const planned=mapMode()&&!isGoal&&end&&navigation?.isOnRoad(player)?journey?.planner.plan(player,end):null;
 const d=mapMode()?(navGoal?gpsNav.remaining():isGoal?journey.remaining(player):planned?.distance??Infinity):distanceTo(target),near=mapMode()?distanceTo(target)<interactionRange():d<interactionRange(),collected=save.stamps[r.id];
 const active=isGoal||queued,canGo=!!planned||!!journey?.inTransit,ports=navGoal?gpsNav.plan.ports:isGoal?journey.plan.ports:planned?.ports||[];
 const shown=near?'✓':(Number.isFinite(d)?Math.round(d*WORLD_METRES*Math.cos(worldToGeo(player.x,player.z).lat*Math.PI/180)):'—');
 /* 行進中只更新距離數字，不重建整張卡片：手機點按「地點資料與故事」等按鈕時，按鈕不會在手指底下被換掉 */
 const key=[navGoal,r.id,near,collected,journey?.revision,journey?.label,queued,!!navigation,!!target.approach,mapMode(),canGo,!!end,active,ports.join('>'),Number.isFinite(d),!!photo].join('|');if(key===destinationKey){const n=$('#destination .distance strong');if(n&&n.textContent!==String(shown))n.textContent=shown;return}destinationKey=key;
 const phase=queued?'已排入下一港口後的旅程':navGoal?'從你的位置導航中，熊寶跟著你':isGoal?journey.label:'';
 $('#destination').innerHTML=`<div class="destination-head"><span>目前目的地</span><button id="destination-close" aria-label="關閉目的地並停止導航">×</button></div><span class="tag">${KINDS[r.kind].label} · ${escape(r.area)}</span><h3>${escape(r.name)}</h3>${phase?`<p class="journey-phase" role="status">${escape(phase)}</p>`:''}${ports.length?`<p class="journey-ports">${ports.map(escape).join(' → ')}<small>港口間為遊戲航線示意</small></p>`:photo&&!active?`<button class="destination-photo" id="destination-photo" aria-label="查看${escape(r.name)}相片"><img data-place-photo src="${escape(photo.src)}" alt="${escape(r.name)}" loading="lazy" decoding="async"></button>`:''}<div class="distance"><span>${near?'已抵達道路互動點':active?'旅程剩餘距離':ports.length?'道路＋搭船距離':'沿道路距離'}</span><span><strong>${shown}</strong> <small>${near?'':'公尺'}</small></span></div><button class="primary${isGoal&&!near?' is-active':''}" id="destination-action" ${mapMode()&&(!navigation||!end||active||!near&&!canGo)?'disabled':''}>${near?(collected?'閱讀地點故事':'閱讀故事・蓋章'):queued?'抵港後接續導航':navGoal?'導航中':isGoal?'正在自動導航':mapMode()&&!navigation?'等待道路與港口資料':mapMode()&&!end?'附近無已收錄道路':mapMode()&&!canGo?'無已收錄交通路線':ports.length?'沿路＋搭船前往':'沿道路前往'} <span>${near?'E':'↗'}</span></button><button class="small-button destination-story" id="destination-story">地點資料與故事</button>`;
 $('#destination-close').onclick=()=>{const transit=journey?.inTransit;clearTarget();persist();if(transit)toast('將在下一港口靠岸下船後停止。')};$('#destination-story').onclick=()=>showDetail(r,near);if($('#destination-photo'))$('#destination-photo').onclick=()=>showDetail(r,near);bindPhotoErrors($('#destination'));
 $('#destination-action').onclick=()=>near?showDetail(r,true):setTarget(target,true);
 $$('.place-label').forEach(el=>el.classList.toggle('target',Number(el.dataset.node)===target.index));
}
function interact(){
 if(!started){start();return}if(currentPanel||$('#details').open||$('#help-dialog').open)return;
 let n=displayedNodes().map(n=>({n,d:distanceTo(n)})).sort((a,b)=>a.d-b.d)[0];
 if(n&&n.d<interactionRange()){target=n.n;showDetail(n.n.record,true)}else toast('沿道路走到地標旁的互動點，就可以集章。');
}
function collect(r){
 const node=nodes.find(n=>n.record.id===r.id);if(!node||distanceTo(node)>=interactionRange()){toast('先走到地標旁，再蓋下這枚印章。');return}
 if(save.stamps[r.id])return;save.stamps[r.id]=today();persist();updateProgress();updateDestination();
 toast(`收集成功！${r.name}，已成為你的旅行記憶。`);showDetail(r,true);
 if(currentPanel==='stamps')renderStamps();
}
function navigateTo(r){
 if(!mapPosition(r)){toast('原表座標未提供或超出澎湖圖資範圍。');return}
 if($('#details').open)$('#details').close();closePanel();returnToMap();start();
 $('#region').value=r.area;$('#scene-label').textContent=`前往${r.area} · ${r.name}`;
 setTarget(nodes.find(n=>n.record.id===r.id),true);persist();
}
function safeURL(url){try{const u=new URL(url);return ['https:','http:'].includes(u.protocol)?u.href:''}catch{return ''}}
function photoGallery(record){const images=placeImages(record);return images.length?`<div class="place-gallery">${images.map(image=>`<a class="place-photo" href="${escape(imageSource(image))}" target="_blank" rel="noopener noreferrer"><img data-place-photo src="${escape(image.src)}" alt="${escape(record.name)}" ${image.width>0?`width="${image.width}" height="${image.height}" `:''}loading="lazy" decoding="async"><span class="photo-error" hidden>圖片未載入，點此開啟原圖 ↗</span></a>`).join('')}</div>`:''}
function bindPhotoErrors(root=document){root.querySelectorAll('[data-place-photo]').forEach(img=>img.addEventListener('error',()=>{img.hidden=true;const notice=img.parentElement.querySelector('.photo-error');if(notice)notice.hidden=false},{once:true}))}
function showDetail(r,atPlace=false){
 stopWalking();keys.clear();const kind=KINDS[r.kind],stamped=save.stamps[r.id],node=nodes.find(n=>n.record.id===r.id),near=node&&distanceTo(node)<interactionRange();
 const fields=[['所在地',r.area+(r.village?'・'+r.village:'')],['地址',r.address],['電話',r.phone],['營業時間',r.hours],['推薦內容',r.special],['陸海判定',mapPosition(r)?(navigation?(navigation.isLand(...Object.values(mapPosition(r)))?'陸地':'海洋／海岸外側，互動點須另有道路'):'資料尚未取得'):'無法定位'],['道路互動點',node?.approach?`${node.approach.roadName}（距原表標記約 ${Math.round(node.positionOffset*WORLD_METRES*Math.cos(r.lat*Math.PI/180))} 公尺）`:'附近沒有已收錄道路，或尚未載入此探索區'],['座標',r.lat!==null&&r.lng!==null?`${r.lat}, ${r.lng}`:'']].filter(x=>x[1]);
 const festival=r.festival&&Object.values(r.festival).some(Boolean)?`<h4>原表元宵紀錄</h4><p>${Object.values(r.festival).filter(Boolean).map(escape).join('<br>')}</p>${(m=>m?`<p><img src="https://lh3.googleusercontent.com/d/${m[1]||m[2]}=w1000" alt="" referrerpolicy="no-referrer" style="max-width:100%;border-radius:8px"></p>`:'')(String(r.festivalDm||'').match(/\/d\/([\w-]{20,})|[?&]id=([\w-]{20,})/))}${String(r.govDm||'').split(/[｜|│]/).map(v=>v.match(/\/d\/([\w-]{20,})|[?&]id=([\w-]{20,})/)).filter(Boolean).map(m=>`<p><img src="https://lh3.googleusercontent.com/d/${m[1]||m[2]}=w1000" alt="" referrerpolicy="no-referrer" style="max-width:100%;border-radius:8px"></p>`).join('')}<p class="small-note">以上為原表所載日期與內容，請留意適用年份。</p>`:'';
 $('#detail-body').innerHTML=`<div class="detail-tag"><span class="tag">${kind.label}</span><span class="eyebrow">${stamped?'已收藏 '+escape(stamped):'ISLAND DISCOVERY'}</span></div><h2>${escape(r.name)}</h2>${photoGallery(r)}<p>${escape(r.description||'原表未提供進一步簡介，可查看下方地點資料。')}</p><dl class="detail-fields">${fields.map(([a,b])=>`<dt>${a}</dt><dd>${escape(b)}</dd>`).join('')}</dl>${r.legend?`<h4>地方傳說</h4><p>${escape(r.legend)}</p>`:''}${festival}<div class="detail-actions">${near&&!stamped?'<button class="primary" id="collect">蓋下旅行印章</button>':`<button class="primary" id="navigate">${stamped?'再次造訪':'設為探索地點'}</button>`}${safeURL(r.url)?`<a href="${escape(safeURL(r.url))}" target="_blank" rel="noopener noreferrer">原表地圖 ↗</a>`:''}</div>`;
 bindPhotoErrors($('#detail-body'));
 if($('#collect'))$('#collect').onclick=()=>collect(r);if($('#navigate'))$('#navigate').onclick=()=>navigateTo(r);
 if(!$('#details').open)$('#details').showModal();
}
function closePanel(){currentPanel='';$('#panel').hidden=true;document.body.classList.remove('panel-open');$$('.dock button').forEach(b=>b.classList.remove('active'));keys.clear()}
function openPanel(name){
 if(currentPanel===name){closePanel();return}stopWalking();keys.clear();currentPanel=name;$('#panel').hidden=false;document.body.classList.add('panel-open');$$('.dock button').forEach(b=>b.classList.toggle('active',b.dataset.panel===name));
 const titles={atlas:['THE ISLAND COLLECTION','澎湖探索圖鑑'],stamps:['YOUR TRAVEL MEMORIES','我的集章手帳'],tides:['THE RHYTHM OF THE SEA','海潮與摩西分海'],ferries:['ISLAND FERRIES','交通船資訊']};
 $('#panel-kicker').textContent=titles[name][0];$('#panel-title').textContent=titles[name][1];
 ({atlas:renderAtlas,stamps:renderStamps,tides:renderTides,ferries:renderFerries})[name]();
}
/* 交通船資訊：優先即時讀試算表「交通船資訊」；讀不到就用內建航線檔。搭船路線（港口位置、海路）一律用內建檔，不因表格變動而瞬移 */
let ferrySheet=null,ferrySheetState='idle';
/* 角色比例：以三張原圖的眼鏡寬度對齊（原始熊寶約575px、騎車熊寶約340px、搭船熊寶約212px，皆為1254px畫布），讓熊寶本身大小一致 */
const RIDE_SCALE=575/340;
/* 動畫版：騎車動畫與靜態騎車圖構圖完全相同（比對位移 0、縮放 1.000）；搭船動畫裡的畫面是靜態搭船圖縮小 0.8207 倍、
   再往右 61px、往下 29px（512px 畫布，以 SIFT 特徵比對求得）。依此放大並位移，讓搭船熊寶與原始熊寶大小一致、位置不跳 */
const BOAT_FIT={s:.8207,tx:61,ty:29},BOAT_SCALE=575/212/BOAT_FIT.s,BOAT_DX=(1-BOAT_FIT.s)/2-BOAT_FIT.tx/512,BOAT_DY=1-BOAT_FIT.s-BOAT_FIT.ty/512;
/* 騎車／搭船熊寶依畫面上的行進方向左右翻轉（原圖朝右）；原始熊寶不翻轉 */
let spriteFlip=1,spritePrev=null;
function refreshFerrySheet(){if(ferrySheetState==='loading')return;ferrySheetState='loading';loadFerrySheet().then(rows=>{ferrySheet=rows;ferrySheetState=rows?'ok':'failed';if(currentPanel==='ferries')renderFerries()})}
function renderFerries(){
 const planner=journey?.planner;
 if(!planner){$('#panel-body').innerHTML='<p class="empty">道路與港口資料載入中，請稍後再開啟。</p>';return}
 if(ferrySheetState==='idle')refreshFerrySheet();
 const short=s=>String(s).replace(/（.*?）/,''),byName=name=>planner.ports.find(p=>p.name===name||short(p.name)===short(name));
 const bundled=planner.links.map(l=>{const a=planner.port(l.from),b=planner.port(l.to);return{operator:l.operator,vessel:l.vessel,from:a.name,to:b.name,source:l.source}});
 const rows=ferrySheet||bundled,groups=new Map();for(const r of rows){const k=r.operator||'交通船';if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r)}
 const sailable=(a,b)=>a&&b&&planner.links.some(l=>l.from===a.id&&l.to===b.id||l.to===a.id&&l.from===b.id);
 const status=ferrySheet?(rows[0]?.date?`航線資訊整理日期 ${escape(rows[0].date)}`:'航線資訊已更新'):ferrySheetState==='loading'?'正在更新交通船資訊…':'暫時無法更新，顯示遊戲內建航線';
 $('#panel-body').innerHTML=`<p class="ferry-status">${status}</p><p>共 ${rows.length} 條航線。按「前往」熊寶會從目前位置沿路走到該港；選離島的港口就會自動搭船過去。</p>${[...groups].map(([operator,list])=>`<section class="ferry-group"><h3>${escape(operator)}</h3>${list.map(r=>{const a=byName(r.from),b=byName(r.to),ok=sailable(a,b),src=safeURL(r.source);return `<div class="ferry-route"><div class="ferry-name"><b>${escape(short(r.from))} ⇄ ${escape(short(r.to))}</b>${r.vessel?`<small>船名：${escape(r.vessel)}</small>`:''}${ok?'':'<small class="ferry-warn">遊戲尚未收錄此航線的海路，暫時無法搭船前往</small>'}</div><div class="ferry-actions">${a?`<button data-ferry-port="${a.id}">前往${escape(short(a.name))}</button>`:''}${b&&ok?`<button data-ferry-port="${b.id}">前往${escape(short(b.name))}</button>`:''}${src?`<a href="${escape(src)}" target="_blank" rel="noopener noreferrer">官方時刻表 ↗</a>`:''}</div></div>`}).join('')}</section>`).join('')}<p class="small-note">${escape(planner.notice||'')} 班次、票價、停航與實際碼頭請以官方公告為準。</p>`;
 $$('[data-ferry-port]').forEach(b=>b.onclick=()=>goToPort(planner.port(b.dataset.ferryPort)));
}
function renderAtlas(){
 $('#panel-body').innerHTML=`<input class="search" id="atlas-search" placeholder="搜尋美食、景點、廟宇、故事…" aria-label="搜尋圖鑑" value="${escape(atlasQuery)}"><div class="filters" id="kind-filters">${[['','全部'],...Object.entries(KINDS).map(([k,v])=>[k,v.label])].map(([k,v])=>`<button class="filter ${atlasKind===k?'selected':''}" data-kind="${k}">${v}</button>`).join('')}</div><div class="filters" id="area-filters">${[['','所有鄉市'],...AREAS.map(a=>[a,a])].map(([k,v])=>`<button class="filter ${atlasArea===k?'selected':''}" data-area="${k}">${v}</button>`).join('')}</div><div class="result-summary" id="atlas-summary"></div><div class="atlas-list" id="atlas-list"></div><button id="load-more" class="load-more">載入更多地點</button>${sourceFooter()}`;
 $('#atlas-search').oninput=e=>{atlasQuery=e.target.value;atlasLimit=24;renderAtlasResults()};
 $$('#kind-filters button').forEach(b=>b.onclick=()=>{atlasKind=b.dataset.kind;atlasLimit=24;$$('#kind-filters button').forEach(x=>x.classList.toggle('selected',x===b));renderAtlasResults()});
 $$('#area-filters button').forEach(b=>b.onclick=()=>{atlasArea=b.dataset.area;atlasLimit=24;$$('#area-filters button').forEach(x=>x.classList.toggle('selected',x===b));renderAtlasResults()});
 $('#load-more').onclick=()=>{atlasLimit+=24;renderAtlasResults()};renderAtlasResults();
}
function renderAtlasResults(){
 const list=filterRecords(data.records,{query:atlasQuery,area:atlasArea,kind:atlasKind});
 $('#atlas-summary').textContent=`找到 ${list.length} 筆地點 · 完整資料庫 ${data.records.length} 筆`;
 $('#atlas-list').innerHTML=list.slice(0,atlasLimit).map(r=>`<button class="atlas-item" data-record="${r.id}">${placeImages(r)[0]?`<img class="atlas-thumb" data-place-photo src="${escape(placeImages(r)[0].src)}" alt="${escape(r.name)}" loading="lazy" decoding="async">`:`<span class="kind-tile" style="--tag:${KINDS[r.kind].color}">${KINDS[r.kind].symbol}</span>`}<div><h3>${escape(r.name)}${save.stamps[r.id]?'<span class="mini-check">✓</span>':''}</h3><p>${escape(r.area)} · ${escape(r.category)}</p></div><span class="arrow">↗</span></button>`).join('')||'<div class="empty">這次沒有找到地點。<br>試試其他關鍵字或鄉市。</div>';
 $$('#atlas-list button').forEach(b=>b.onclick=()=>showDetail(data.records.find(r=>r.id===b.dataset.record)));
 bindPhotoErrors($('#atlas-list'));$('#load-more').hidden=list.length<=atlasLimit;
}
function renderStamps(){
 const list=data.records.filter(r=>save.stamps[r.id]);
 $('#panel-body').innerHTML=`<p>在 3D 場景裡走近地標，閱讀故事，再留下自己的旅行足跡。</p><div class="summary-grid">${Object.entries(KINDS).map(([k,v])=>`<div><strong>${list.filter(r=>r.kind===k).length}</strong><span>${v.label}印章</span></div>`).join('')}</div>${list.length?`<div class="stamp-grid">${list.map(r=>`<button class="stamp" data-record="${r.id}" style="color:${KINDS[r.kind].color}"><span class="stamp-symbol">${KINDS[r.kind].symbol}</span><strong>${escape(r.name)}</strong><small>${escape(save.stamps[r.id])}</small></button>`).join('')}</div>`:'<div class="empty">旅行手帳，等待第一枚印章。<br>走到地標旁，按 E 開始收藏。</div>'}<div class="save-actions"><button id="export-save" class="small-button">匯出進度備份</button><button id="import-save" class="small-button">匯入進度</button></div><input type="file" id="save-file" accept="application/json,.json"><p class="small-note">進度保存在目前的瀏覽器。換裝置前可先匯出備份，再於新裝置匯入。</p>${sourceFooter()}`;
 $$('.stamp[data-record]').forEach(b=>b.onclick=()=>showDetail(data.records.find(r=>r.id===b.dataset.record)));
 $('#export-save').onclick=()=>{const blob=new Blob([JSON.stringify(save,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='熊熊澎湖之旅-進度.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000)};
 $('#import-save').onclick=()=>$('#save-file').click();$('#save-file').onchange=async e=>{try{const file=e.target.files[0];if(!file)return;if(file.size>200000)throw Error('檔案過大');const raw=JSON.parse(await file.text());if(raw.version!==1||!raw.stamps)throw Error('備份格式不符');const incoming=cleanSave(raw,data.records);save.stamps={...save.stamps,...incoming.stamps};save.observed=save.observed||incoming.observed;persist();updateProgress();renderStamps();toast('進度已合併匯入。')}catch{toast('無法匯入，請選擇本遊戲匯出的 JSON 進度備份。')}};
}
function renderTides(){
 const isSea=tideTab==='sea',dates=Object.keys(isSea?data.seaDays:data.forecasts[forecastBlock].days).sort();if(!dates.includes(tideDate))tideDate=dates.find(d=>d>=today())||dates.at(-1);
 $('#panel-body').innerHTML=`<div class="tide-tabs"><button data-tide="sea" class="${isSea?'selected':''}">奎壁山摩西分海</button><button data-tide="forecast" class="${!isSea?'selected':''}">30 天潮汐預報</button></div><div class="tide-controls"><input id="tide-date" type="date" aria-label="潮汐日期" value="${tideDate}" min="${dates[0]}" max="${dates.at(-1)}">${!isSea?`<select id="forecast-block" aria-label="潮汐資料區塊">${data.forecasts.map((g,i)=>`<option value="${i}" ${i===forecastBlock?'selected':''}>區塊 ${g.index}（未標站名）</option>`).join('')}</select>`:''}</div><div id="tide-content"></div>${sourceFooter()}`;
 $$('[data-tide]').forEach(b=>b.onclick=()=>{tideTab=b.dataset.tide;renderTides()});$('#tide-date').onchange=e=>{tideDate=e.target.value;renderTideContent()};if($('#forecast-block'))$('#forecast-block').onchange=e=>{forecastBlock=Number(e.target.value);renderTideContent()};renderTideContent();
}
function tideChart(events,at){
 const points=Array.from({length:97},(_,i)=>({m:i*15,h:interpolateTide(events,i*15)})).filter(x=>x.h!==null);if(!points.length)return '';
 const min=Math.min(...points.map(p=>p.h))-20,max=Math.max(...points.map(p=>p.h))+20,xy=p=>`${(p.m/1440*360+12).toFixed(1)},${(84-(p.h-min)/(max-min)*65).toFixed(1)}`;
 return `<svg class="tide-chart" viewBox="0 0 384 110" role="img" aria-label="潮高插值示意曲線，非實際逐時預報" style="width:100%;margin-top:12px"><path d="M12 84H372" fill="none" stroke="#ccd9c3"/><path d="M${points.map(xy).join(' L')}" fill="none" stroke="#70998a" stroke-width="2.5"/><path d="M${at/1440*360+12} 10V84" stroke="#b68f5e" stroke-dasharray="3 3"/><g fill="#8b9a84" font-size="8"><text x="12" y="103">00:00</text><text x="184" y="103">12:00</text><text x="345" y="103">24:00</text></g></svg>`;
}
function renderTideContent(){
 const isSea=tideTab==='sea',day=isSea?data.seaDays[tideDate]:data.forecasts[forecastBlock].days[tideDate];
 if(!day){$('#tide-content').innerHTML='<div class="empty">原表沒有這個日期的資料，請選擇範圍內的日期。</div>';return}
 if(isSea){
  const pairs=[['緩慢分海',day.open],['緩慢合海',day.close]];
  $('#tide-content').innerHTML=`<div class="tide-summary"><h3>${escape(tideDate)} · 奎壁山</h3><div class="time-pairs">${pairs.map(([a,b])=>`<div>${a}<strong>${b.length?b.map(escape).join(' / '):'原表未列'}</strong></div>`).join('')}</div><p class="small-note">日出 ${escape(day.sunrise||'未列')} · 日沒 ${escape(day.sunset||'未列')}</p></div>${day.reference.length?`<p class="small-note">原表「參考安全通行」：${day.reference.map(escape).join('、')}。此為原表欄位內容，須依現場管制。</p>`:''}<table class="tide-table"><thead><tr><th>潮汐</th><th>潮時</th><th>潮高（原表值）</th></tr></thead><tbody>${day.events.map(e=>`<tr><td class="${e.type==='乾潮'?'low':''}">${escape(e.type)}</td><td>${escape(e.time)}</td><td>${escape(e.height)}</td></tr>`).join('')}</tbody></table><div class="simulator"><h3>讓海，慢慢退去</h3><p>按「觀察分海動畫」，在地圖上看奎壁山到赤嶼的礫石步道隨潮汐露出、淹沒。</p><div id="tide-chart-wrap">${tideChart(day.events,simMinute)}</div><input id="sim-time" type="range" min="0" max="1439" value="${simMinute}" aria-label="分海示意時間"><div class="slider-labels"><span>00:00</span><span>12:00</span><span>23:59</span></div><output id="sim-output"></output><button id="observe-sea" class="small-button" style="margin-top:14px">${save.observed?'再看一次分海動畫':'觀察分海動畫'}</button><p>潮高以原表極值平滑插值，步道露出程度為遊戲示意。動畫不判定實際通行條件，赤嶼禁止登島，請遵守現場管制。</p></div><p class="small-note">資料範圍 2025/12/31–2027/12/31。</p>`;
  $('#sim-time').oninput=e=>{simMinute=Number(e.target.value);updateSimulation(day);$('#tide-chart-wrap').innerHTML=tideChart(day.events,simMinute)};
  $('#observe-sea').onclick=()=>{start();save.observed=true;persist();updateProgress();enterTideView()};updateSimulation(day);
 }else{
  const group=data.forecasts[forecastBlock];
  $('#tide-content').innerHTML=`<div class="tide-summary"><h3>${escape(tideDate)} · 區塊 ${group.index}</h3><p class="small-note">${escape(day.label).replace(/\n/g,'<br>')}</p></div><p class="small-note">原表重複六組表頭，未提供各區塊的站名。這裡保留原始分組，不對應任何鄉市。日期年份依讀取日期推定。</p><table class="tide-table"><thead><tr><th>潮汐</th><th>時間</th><th>臺灣高程</th><th>當地平均</th><th>海圖</th></tr></thead><tbody>${day.events.map(e=>`<tr><td class="${e.type==='乾潮'?'low':''}">${escape(e.type)}</td><td>${escape(e.time)}</td><td>${escape(e.heightTW)}</td><td>${escape(e.heightLocal)}</td><td>${escape(e.heightChart)}</td></tr>`).join('')}</tbody></table><p class="small-note">高度保留原表值，原表未標單位。區塊表頭位於第 ${group.headerRow} 列。本區資料涵蓋 ${Object.keys(group.days).sort()[0]}–${Object.keys(group.days).sort().at(-1)}，共 ${Object.keys(group.days).length} 日。</p><h4 style="font-size:12px">本區塊所列分／合海欄位</h4><p class="small-note">${day.events.filter(e=>e.open||e.close).map(e=>`${e.open?'緩慢分海 '+escape(e.open):''}${e.close?'緩慢合海 '+escape(e.close):''}（第 ${e.row} 列）`).join('<br>')||'原表未列。'}</p>`;
 }
}
/* 分海場景：鏡頭對準奎壁山→赤嶼礫石步道，自動播放一天的潮汐（約 12 秒），下方時間條可拖曳／暫停／返回地圖 */
/* 分海動畫在真實地圖上播放：鏡頭移到奎壁山，依潮高在奎壁山岸邊→赤嶼之間畫出礫石步道（退潮露出、漲潮淹沒）。
   熊寶留在原位，不移動、不切換場景。步道線為示意（依國土測繪陸域輪廓取岸邊與赤嶼，非實測），實際通行依現場管制。 */
const TIDE_PATH_GEO=[[119.671901,23.598244],[119.67271,23.598161],[119.673429,23.598738],[119.674237,23.599314],[119.675225,23.599314]];
let tideView=false,tidePlaying=false,tidePath=null;
function tidePathPoints(){if(tidePath)return tidePath;const pts=TIDE_PATH_GEO.map(([lng,lat])=>mapPosition({lat,lng})),out=[];for(let i=0;i<pts.length-1;i++){const a=pts[i],b=pts[i+1],n=Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/.05);for(let k=0;k<n;k++)out.push({x:a.x+(b.x-a.x)*k/n,z:a.z+(b.z-a.z)*k/n})}out.push(pts.at(-1));return tidePath=out}
function enterTideView(){
 closePanel();returnToMap();if($('#details').open)$('#details').close();const pts=tidePathPoints(),mid=pts[Math.floor(pts.length/2)];
 tideView=true;tidePlaying=true;document.body.classList.add('tide-mode');$('#tide-bar').hidden=false;mapOverview=false;inspectPoint={x:mid.x,z:mid.z};engine.angle=0;engine.tilt=1.12;engine.zoom=innerWidth<700?8:9;
 updateTideBar();toast(`奎壁山摩西分海：自動播放 ${tideDate} 一天的潮汐（約 12 秒），退潮時步道露出。可拖曳下方時間或暫停，按「返回地圖」回到熊寶身邊。`);
}
function exitTideView(){tideView=false;tidePlaying=false;document.body.classList.remove('tide-mode');$('#tide-bar').hidden=true;inspectPoint=null;engine.zoom=innerWidth<700?10:12;engine.tilt=MAP_3D_TILT;engine.angle=engine.scenic?SCENIC_ANGLE:0;toast('已返回地圖，熊寶在原來的位置。')}
/* 步道露出比例：原表潮高 -10 以下開始露出，-80 以下全露（由兩岸往中間） */
function drawTidePath(g){
 if(!tideView||!mapMode())return;const day=data.seaDays[tideDate]||Object.values(data.seaDays)[0],h=day?interpolateTide(day.events,simMinute):null;if(h===null)return;
 const shown=clamp((-10-h)/70,0,1),pts=tidePathPoints();if(shown<=0)return;
 pts.forEach((p,i)=>{const t=i/(pts.length-1);if(Math.abs(t-.5)<.5*(1-shown))return;g.cylinder(p.x,1.02,p.z,.07,.03,.07,i%3?'#d9c7a0':'#c4b087',7)});
}
function updateTideBar(){
 const day=data.seaDays[tideDate]||Object.values(data.seaDays)[0];if(!day)return;updateSimulation(day);const h=interpolateTide(day.events,simMinute);
 const r=$('#tide-bar-range');if(r&&Number(r.value)!==Math.round(simMinute))r.value=Math.round(simMinute);
 const t=$('#tide-bar-time');if(t)t.textContent=`${tideDate} ${clock(simMinute)}・潮高 ${h===null?'無資料':h.toFixed(0)}`;
 const n=$('#tide-bar-note');if(n)n.textContent=`緩慢分海 ${day.open.length?day.open.join(' / '):'未列'}　緩慢合海 ${day.close.length?day.close.join(' / '):'未列'}（原表）`;
 const b=$('#tide-play');if(b)b.textContent=tidePlaying?'⏸ 暫停':'▶ 播放';
}
function updateSimulation(day){const h=interpolateTide(day.events,simMinute);tideHeight=h===null?0:clamp(h/200,-.7,.7);if($('#sim-output'))$('#sim-output').textContent=`${clock(simMinute)} · 潮高插值 ${h===null?'無資料':h.toFixed(0)}（原表值）`}

function frame(now){
 const time=now/1000,dt=Math.min(last?time-last:.016,.06);last=time;elapsed+=dt;
 const paused=!!currentPanel||$('#details').open||$('#help-dialog').open;
 let dx=0,dz=0;moving=false;
 if(started&&!paused&&(!mapMode()||(navigation&&(navigation.isOnRoad(player)||journey?.inTransit)))){
  const a=engine.angle,sx=(keys.has('d')||keys.has('arrowright')?1:0)-(keys.has('a')||keys.has('arrowleft')?1:0)+joystick.x,sy=(keys.has('s')||keys.has('arrowdown')?1:0)-(keys.has('w')||keys.has('arrowup')?1:0)+joystick.y;
  if(Math.hypot(sx,sy)>.12&&!journey?.inTransit){mapOverview=false;inspectPoint=null;stopWalking();if(gps.on&&(gps.follow||gps.camera)){gps.follow=false;gps.camera=false;updateGpsUI()}dx=sx*Math.cos(a)+sy*Math.sin(a);dz=-sx*Math.sin(a)+sy*Math.cos(a)}
  if(mapMode()){
   if(dx||dz)moving=navigation.manual(player,dx,dz,dt*(keys.has('shift')?5:3));
   else moving=(journey?.advance(player,dt,journey?.meta?.gps&&gps.on?gpsBearSpeed():3)||0)>1e-8;
  }else{
   if(destination&&!dx&&!dz){dx=destination.x-player.x;dz=destination.z-player.z;if(Math.hypot(dx,dz)<.025){player.x=destination.x;player.z=destination.z;destination=null;dx=dz=0}}
   if(dx||dz){const speed=destination?Math.min(7,Math.hypot(dx,dz)/Math.max(dt,.001)):7;moving=movePlayer(player,dx,dz,dt,speed,insideIsland)}
  }
 }
 const mobile=innerWidth<700;
 let focus=mapMode()?(mapOverview?[(MAP.minX+MAP.maxX)/2,0,(MAP.minZ+MAP.maxZ)/2]:inspectPoint?[inspectPoint.x,0,inspectPoint.z]:gps.on&&gps.camera&&gps.world?[gps.world.x,0,gps.world.z]:[player.x,0,player.z]):started?[player.x*.35,0,player.z*.25]:[mobile?2:-11,0,mobile?8:5];
 // Observation viewpoint stays near the tidal causeway until the player moves.
  if(tideView&&tidePlaying&&!paused){simMinute=(simMinute+dt*120)%1440;updateTideBar()}
 for(const i of [0,2])engine.focus[i]+=(focus[i]-engine.focus[i])*Math.min(1,dt*2);
 if(mapMode()&&mapOverview)engine.zoom=Math.max(MAP.height*Math.sin(engine.tilt)/2,MAP.width/(innerWidth/innerHeight)/2)*1.12;else if(!started)engine.zoom=mapMode()?(mobile?12:20):(mobile?27:24);
 if(mapMode()&&!gpsNav&&journey?.revision!==routeRevision){engine.setRoute(journey?.active?journey.geometry(player):null);routeRevision=journey?.revision}
 /* 導航中：地圖轉成你的行進方向朝上（你手動轉地圖後 8 秒內不自動轉） */
 if(mapMode()&&gpsNav&&gps.on&&gps.camera&&gps.heading&&performance.now()>navRotateHold&&!mapOverview&&!inspectPoint){const want=Math.atan2(-gps.heading.x,-gps.heading.z);let diff=want-engine.angle;diff=((diff+Math.PI)%(2*Math.PI)+2*Math.PI)%(2*Math.PI)-Math.PI;engine.angle+=diff*Math.min(1,dt*1.5)}
 persistElapsed+=dt;if(persistElapsed>=2){persistElapsed=0;persist()}
 const g=new Geometry();
 g.cylinder(player.x,1.025,player.z,.35,.012,.23,'#9ca78f',22);
 for(const n of displayedNodes()){
  if(mapMode()&&(engine.zoom>40||Math.abs(n.x-engine.focus[0])>engine.zoom*innerWidth/innerHeight*1.4||Math.abs(n.z-engine.focus[2])>engine.zoom*1.8))continue;
  const stamped=save.stamps[n.record.id],col=stamped?'#a2bd80':KINDS[n.record.kind].color,y=4.25+Math.sin(time*1.7+n.index)*.15;
  // Real-map miniatures already identify places. Floating crystals would
  // multiply across hundreds of records and hide roads; keep them in the tide illustration only.
  if(!mapMode()&&!stamped){g.cylinder(n.x,y,n.z,.2,.45,.2,col,5,0);g.cylinder(n.x,y-.45,n.z,.2,.45,.2,col,5,0)}
  if(n===target){const p=approach(n);if(p){g.cylinder(p.x,1.07,p.z,.34,.025,.34,'#f8e7ad',24);g.cylinder(p.x,1.1,p.z,.23,.02,.23,'#91ac71',24)}}
 }
 // The water plane rises and falls in the tidal illustration.
 if(!engine.water){const water=new Geometry();water.quad([-160,0,-160],[-160,0,160],[160,0,160],[160,0,-160],'#70bbb9');engine.water=engine.upload(water)}
 // Slightly submerged / exposed causeway segments show the selected tide state.
 const waterY=tideHeight*.7;
 if(Math.abs((engine.lastWater??99)-waterY)>.015){const water=new Geometry();water.quad([-160,waterY,-160],[-160,waterY,160],[160,waterY,160],[160,waterY,-160],'#70bbb9');engine.gl.deleteBuffer(engine.water.buffer);engine.water=engine.upload(water);engine.lastWater=waterY}
 drawTidePath(g);
 engine.render(time,g);
 const feet=engine.project([player.x,1.05,player.z]),head=engine.project([player.x,4.8,player.z]),avatar=$('#bearbao-avatar');
 if(feet&&head){const size=clamp(Math.abs(head.y-feet.y)*.82*(mapMode()?BEAR_TILT_FIX():1),8,100),bob=moving?Math.sin(time*12)*2:Math.sin(time*2)*.3;avatar.style.left=feet.x+'px';avatar.style.top=(feet.y-bob)+'px';avatar.style.width=size+'px';avatar.style.height=size+'px';avatar.style.setProperty('--lean',moving?Math.sin(player.facing+engine.angle)*3+'deg':'0deg');avatar.hidden=(mapMode()&&(!navigation||!navigation.isOnRoad(player)&&!journey?.inTransit))||feet.x< -size||feet.x>innerWidth+size||feet.y<0||feet.y>innerHeight+size}
 const boat=$('#ferry-boat'),sailing=mapMode()&&journey?.inTransit&&!navigation.isLand(player.x,player.z);
 /* 角色圖：海上搭船＝搭船熊寶；陸上移動中＝騎車熊寶；停下來（含剛上岸）＝原始熊寶。三張都是使用者提供的原圖，只縮放不改繪 */
 const boatBear=$('#bear-boat'),rideBear=$('#bear-ride'),showBoat=!!feet&&!avatar.hidden&&sailing,showRide=!!feet&&!avatar.hidden&&!showBoat&&moving&&journey?.leg?.type!=='port';
 /* 搭船動畫檔較大（約 3MB），排到有搭船的旅程時才載入 */
 if(showBoat||journey?.plan?.ports?.length){const img=boatBear.firstElementChild;if(img&&!img.getAttribute('src')&&img.dataset.src)img.src=img.dataset.src}
 boat.hidden=true;boatBear.hidden=!showBoat;rideBear.hidden=!showRide;avatar.style.visibility=showBoat||showRide?'hidden':'visible';
 if(showBoat||showRide){const size=parseFloat(avatar.style.width)||30,sprite=showBoat?boatBear:rideBear,scale=showBoat?BOAT_SCALE:RIDE_SCALE;const w=size*scale;sprite.style.left=(showBoat?feet.x+BOAT_DX*w*spriteFlip:feet.x)+'px';sprite.style.top=(showBoat?feet.y+size*.4+BOAT_DY*w:parseFloat(avatar.style.top))+'px';sprite.style.width=sprite.style.height=w+'px';sprite.style.setProperty('--rock',showBoat?Math.sin(time*2)*2+'deg':'0deg');
  if(spritePrev){const wx=player.x-spritePrev.x,wz=player.z-spritePrev.z;if(Math.hypot(wx,wz)>1e-4){const k=1/Math.hypot(wx,wz),ahead=engine.project([player.x+wx*k,1.05,player.z+wz*k]);if(ahead&&Math.abs(ahead.x-feet.x)>.5)spriteFlip=ahead.x<feet.x?-1:1}}
  boatBear.style.setProperty('--flip',spriteFlip);rideBear.style.setProperty('--flip',spriteFlip)}
 spritePrev={x:player.x,z:player.z};
 placeGpsMarker();placeEnforceMarkers();
 const visibleNodes=displayedNodes();
 const lifted=scenicAnnotations?.update(engine,navigation?.coast,visibleNodes,target?.record.id,
  started&&mapMode()&&engine.scenic&&!tideView&&!currentPanel&&!mapOverview&&engine.zoom<=65,now)??new Set();
 const layout=labelLayout(visibleNodes.filter(n=>!lifted.has(n.index)),p=>engine.project(p),innerWidth,innerHeight,mapMode()?engine.zoom:10,target?.record.id,mapMode()?MAP_MARKER_LABEL_Y:2);
 for(const n of nodes){const p=layout.get(n.index),el=n.label;if(!el)continue;el.hidden=!p;if(!p)continue;n.cluster=p.members||[n];const count=n.cluster.length,dot=el.querySelector('.dot'),text=count>1?String(count):KINDS[n.record.kind].symbol;if(dot.textContent!==text)dot.textContent=text;el.classList.toggle('cluster',count>1);el.setAttribute('aria-label',count>1?`查看此處 ${count} 個地點`:`選取${n.record.name}`);el.style.left=p.x+'px';el.style.top=p.y+'px';el.classList.toggle('compact',p.compact);el.style.zIndex=p.selected?'3000':String(100+Math.round(p.y));}
 const compass=$('.compass svg');compass.style.transform=`rotate(${-engine.angle*180/Math.PI}deg)`;
 if(Math.floor(elapsed*4)!==Math.floor((elapsed-dt)*4)){
  if(mapMode()){$('#terrain-state').textContent=journey?.active?journey.label:navigation?(navigation.isOnRoad(player)?`熊寶：${navigation.isLand(player.x,player.z)?'陸地道路':'已收錄橋面'} · ${player.roadName}`:'等待道路起點'):'道路與港口載入中';if(journey?.error){toast(journey.error);journey.error=''}}else $('#terrain-state').textContent='分海動畫：獨立示意場景';
  if(gps.on){gpsFollowBear();updateGpsUI()}
  if(enforce.on&&!gps.on)enforceBearTick();
  if(started){if(!mapMode()&&!observingSea){const best=nodes.map(n=>({n,d:distanceTo(n)})).sort((a,b)=>a.d-b.d)[0];if(!destination&&best?.d<interactionRange()&&target!==best.n)target=best.n}updateDestination()}
 }
 requestAnimationFrame(frame);
}
function bindControls(){
 document.body.classList.add('not-started');$('#start').onclick=start;$('#home').onclick=e=>{e.preventDefault();returnToMap();start();inspectPoint=null;mapOverview=false;engine.focus=[player.x,0,player.z];toast('回到熊寶目前位置。')};$('#help').onclick=()=>{keys.clear();$('#help-dialog').showModal()};$('#help-go').onclick=()=>{$('#help-dialog').close();start()};
 $('#place-kind').onchange=e=>{Object.assign(enabledKinds,categoryKinds(e.target.value));refreshPlaceVisibility()};$('#places-catalog').onclick=()=>openPanel('atlas');
 $('#map-overview').onclick=()=>{closeMapMenu();returnToMap();mapOverview=true;inspectPoint=null;engine.angle=0;engine.tilt=1.12;toast('全區地圖；用類別選單選美食、景點或廟宇，點數字查看群組。')};$('#zoom-in').onclick=()=>{mapOverview=false;engine.zoom=clamp(engine.zoom*.72,3,650)};$('#zoom-out').onclick=()=>{mapOverview=false;engine.zoom=clamp(engine.zoom/ .72,3,650)};$('#map-follow').onclick=()=>{closeMapMenu();gps.camera=false;mapOverview=false;inspectPoint=null;engine.tilt=MAP_3D_TILT;engine.zoom=innerWidth<700?10:12;engine.focus=[player.x,0,player.z]};
 $$('.dialog-close').forEach(b=>b.onclick=()=>b.closest('dialog').close());$$('dialog').forEach(d=>d.addEventListener('click',e=>{if(e.target===d){const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close()}}));
 $('#close-panel').onclick=closePanel;$$('[data-panel]').forEach(b=>b.onclick=()=>openPanel(b.dataset.panel));
 $('#region').onchange=e=>navigateRegion(e.target.value);
 $('#region-overview').onclick=()=>{
  closeMapMenu();if(tideView)exitTideView();returnToMap();start();
  const view=scenicView($('#region').value,innerWidth,innerHeight);
  if(!view)return;
  inspectPoint=view.point;mapOverview=false;
  engine.tilt=MAP_3D_TILT;engine.angle=engine.scenic?SCENIC_ANGLE:0;engine.zoom=view.zoom;
 };
 $('#tide-bar-range').oninput=e=>{tidePlaying=false;simMinute=Number(e.target.value);updateTideBar()};$('#tide-play').onclick=()=>{tidePlaying=!tidePlaying;updateTideBar()};$('#tide-exit').onclick=exitTideView;
 $('#gps-toggle').onclick=()=>{closeMapMenu();toggleGps()};$('#gps-chip').onclick=gpsRecenter;
 $('#map-more').onclick=e=>{e.stopPropagation();const open=!$('#map-tools').classList.contains('open');$('#map-tools').classList.toggle('open',open);$('#map-more').setAttribute('aria-expanded',String(open))};
 $('#north-liao').addEventListener('click',closeMapMenu);$('#enforce-toggle').onchange=e=>{closeMapMenu();toggleEnforce(e.target.checked)};setupEnforcement();$('#map-retry').addEventListener('click',closeMapMenu);
 document.addEventListener('pointerdown',e=>{if($('#map-tools').classList.contains('open')&&!e.target.closest('#map-tools'))closeMapMenu()});
 setupAsk();
 window.addEventListener('keydown',e=>{if(['INPUT','SELECT','TEXTAREA'].includes(document.activeElement.tagName))return;const k=e.key.toLowerCase();if(k==='escape'){closePanel();return}if(['w','a','s','d','arrowup','arrowdown','arrowleft','arrowright','shift','e'].includes(k)){e.preventDefault();if(k==='e'&&!e.repeat)interact();else keys.add(k)}});
 window.addEventListener('keyup',e=>keys.delete(e.key.toLowerCase()));window.addEventListener('blur',()=>{keys.clear();joystick={x:0,y:0};persist()});document.addEventListener('visibilitychange',()=>{keys.clear();joystick={x:0,y:0};last=0;persist()});
 let drag=null;$('#world').addEventListener('pointerdown',e=>{if(currentPanel)return;drag={x:e.clientX,y:e.clientY,lastX:e.clientX,lastY:e.clientY,moved:0};$('#world').setPointerCapture(e.pointerId)});
 $('#world').addEventListener('pointermove',e=>{if(!drag)return;const dx=e.clientX-drag.lastX,dy=e.clientY-drag.lastY;drag.moved+=Math.abs(dx)+Math.abs(dy);if(drag.moved>7){navRotateHold=performance.now()+8000;engine.angle-=dx*.006;engine.tilt=clamp(engine.tilt+dy*.003,.48,1.1)}drag.lastX=e.clientX;drag.lastY=e.clientY});
 $('#world').addEventListener('pointerup',e=>{if(drag&&drag.moved<7){const p=engine.ground(e.clientX,e.clientY,mapMode()?.98:1.02);if(p){if(mapMode()&&!navigation){toast('道路資料未就緒，步行暫停。')}else if(mapMode()||insideIsland(p.x,p.z)){start();mapOverview=false;clearTarget();planTrip(p)}}}drag=null});$('#world').addEventListener('pointercancel',()=>drag=null);
 $('#world').addEventListener('wheel',e=>{e.preventDefault();mapOverview=false;engine.zoom=clamp(engine.zoom+e.deltaY*.025,3,mapMode()?650:39)},{passive:false});
 /* 手機：兩指縮放地圖（單指拖曳、點選道路維持原本行為） */
 const touches=new Map();let pinch=null;const pinchSpan=()=>{const [a,b]=[...touches.values()];return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
 const onMap=t=>t===$('#world')||!!t?.closest?.('#labels,#scenic-annotations');
 window.addEventListener('pointerdown',e=>{if(currentPanel||e.pointerType!=='touch'||!onMap(e.target))return;touches.set(e.pointerId,{x:e.clientX,y:e.clientY});if(touches.size===2){drag=null;pinch={span:pinchSpan(),zoom:engine.zoom}}});
 window.addEventListener('pointermove',e=>{if(!touches.has(e.pointerId))return;touches.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pinch&&touches.size>=2){mapOverview=false;engine.zoom=clamp(pinch.zoom*pinch.span/pinchSpan(),3,mapMode()?650:39)}});
 const endTouch=e=>{touches.delete(e.pointerId);if(touches.size<2)pinch=null;if(touches.size)drag=null};window.addEventListener('pointerup',endTouch);window.addEventListener('pointercancel',endTouch);
 const joy=$('#joystick'),stick=$('#stick');let joyId=null,joyCenter=null;
 /* 按下時記住搖桿中心：拖曳中下方卡片高度改變、搖桿跟著移位時，方向不會跳動 */
 const updateJoy=e=>{if(!joyCenter){const r=joy.getBoundingClientRect();joyCenter={x:r.left+r.width/2,y:r.top+r.height/2}}const x=e.clientX-joyCenter.x,y=e.clientY-joyCenter.y,scale=Math.min(1,30/Math.hypot(x,y));joystick={x:x*scale/30,y:y*scale/30};stick.style.transform=`translate(${x*scale}px,${y*scale}px)`};
 joy.addEventListener('pointerdown',e=>{e.preventDefault();joyId=e.pointerId;joyCenter=null;joy.setPointerCapture(joyId);updateJoy(e)});joy.addEventListener('pointermove',e=>{if(joyId===e.pointerId)updateJoy(e)});const resetJoy=()=>{joyId=null;joyCenter=null;joystick={x:0,y:0};stick.style.transform=''};joy.addEventListener('pointerup',resetJoy);joy.addEventListener('pointercancel',resetJoy);$('#touch-action').onclick=interact;
 /* 手機 App 切到背景再回來時，系統可能收回 3D 畫面（只剩地標、地圖變空白）。進度先存好，畫面恢復或回到 App 時自動重新載入 */
 let glLost=false;const reloadAfterLoss=()=>{if(!glLost)return;glLost=false;persist();try{const nav=gpsNav?{end:gpsNav.end,meta:gpsNav.meta}:gps.pendingNav?{end:gps.pendingNav.point,meta:gps.pendingNav.meta}:null;sessionStorage.setItem('bear-penghu-resume',gps.on?JSON.stringify({gps:1,nav}):'1')}catch{}location.reload()};
 $('#world').addEventListener('webglcontextlost',e=>{e.preventDefault();glLost=true;persist();toast('地圖畫面重新整理中…')});
 $('#world').addEventListener('webglcontextrestored',reloadAfterLoss);
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&(glLost||engine?.gl?.isContextLost?.())){glLost=true;setTimeout(reloadAfterLoss,300)}if(document.visibilityState==='visible'&&gps.on){keepScreenOn(true);enforce.audio?.resume?.()}});
 /* 提示音需要先碰一下畫面才能播放：重新載入後第一次觸控時準備好 */
 window.addEventListener('pointerdown',()=>{if(enforce.on){ensureEnforceAudio();enforce.audio?.resume?.()}},{passive:true});
}
/* 問熊寶：本機文字查詢。只列原表地點；「前往」沿用 navigateTo（沿道路／港口搭船，不瞬移） */
const FERRY_AREAS=['望安鄉','七美鄉'];
function closeAsk(){const box=$('#ask-results');if(box){box.hidden=true;box.innerHTML='';box.classList.remove('region-info')}document.body.classList.remove('ask-open','region-open');if(!$('#ask-input')?.value.trim()&&document.activeElement!==$('#ask-input'))collapseAsk()}
/* 手機：問熊寶平時收成小膠囊，點一下才展開成輸入框 */
function collapseAsk(){document.body.classList.remove('ask-expanded')}
function expandAsk(){document.body.classList.add('ask-expanded')}
function renderAsk(text){
 const box=$('#ask-results');if(!box||!data)return;
 const lat=Math.cos(23.55*Math.PI/180),res=askPlaces(text,data.records,{distanceOf:r=>{const p=mapPosition(r);return p?Math.hypot(p.x-player.x,p.z-player.z):Infinity}});
 if(!res.raw){closeAsk();return}
 const km=d=>Number.isFinite(d)?`直線約 ${(d*WORLD_METRES*lat/1000).toFixed(d*WORLD_METRES*lat<10000?1:0)} 公里`:'無座標';
 const head=res.summary?`<div class="ask-area"><div><strong>${escape(res.area)}</strong><span>${Object.entries(KINDS).map(([k,v])=>`${v.label} ${res.summary[k]}`).join('・')}</span>${FERRY_AREAS.includes(res.area)?'<small>離島：會先沿路到馬公南海交通船碼頭，再搭船前往</small>':''}</div><button class="primary" data-ask-region="${escape(res.area)}">前往${escape(res.area)} <span>↗</span></button></div>`:'';
 const items=res.results.map(({record:r,reason,distance})=>{const photo=placeImages(r)[0],mapped=!!mapPosition(r);return `<li class="ask-item"><button class="ask-info" data-ask-detail="${r.id}">${photo?`<img data-place-photo src="${escape(photo.src)}" alt="" loading="lazy" decoding="async">`:`<span class="ask-symbol" style="--tag:${KINDS[r.kind].color}">${KINDS[r.kind].symbol}</span>`}<span class="ask-text"><b>${escape(r.name)}</b><small>${KINDS[r.kind].label} · ${escape(r.area)} · ${km(distance)}</small>${reason?`<em>${escape(reason)}</em>`:''}</span></button><button class="ask-go" data-ask-go="${r.id}" ${mapped?'':'disabled'}>${mapped?'前往':'缺座標'}</button></li>`}).join('');
 const more=res.total>res.results.length?`<button class="ask-more" data-ask-atlas>共 ${res.total} 筆，在圖鑑看全部 ↗</button>`:'';
 const empty=!res.results.length?`<p class="ask-empty">找不到符合「${escape(res.raw)}」的地點。可以試試地區（七美）、類別（美食、廟）、神明（玄天上帝、媽祖）或地點名稱。</p>`:'';
 box.innerHTML=`<div class="ask-head"><span>熊寶找到 ${res.total} 個地點</span><button class="ask-close" aria-label="關閉查詢結果">×</button></div>${head}${empty}<ul class="ask-list">${items}</ul>${more}`;
 box.classList.remove('region-info');box.hidden=false;document.body.classList.remove('region-open');document.body.classList.add('ask-open');expandAsk();bindPhotoErrors(box);
 box.querySelector('.ask-close').onclick=closeAsk;
 box.querySelector('[data-ask-region]')?.addEventListener('click',e=>{closeAsk();start();$('#region').value=e.currentTarget.dataset.askRegion;navigateRegion(e.currentTarget.dataset.askRegion)});
 bindAskItems(box);
 box.querySelector('[data-ask-atlas]')?.addEventListener('click',()=>{closeAsk();atlasQuery=res.keyword;atlasArea=res.area;atlasKind=res.kind;atlasLimit=24;openPanel('atlas')});
}
function setupAsk(){
 const form=$('#ask'),input=$('#ask-input');if(!form||!input)return;let timer=0;
 form.addEventListener('submit',e=>{e.preventDefault();clearTimeout(timer);if(!document.body.classList.contains('ask-expanded')&&!input.value.trim()){expandAsk();input.focus();return}renderAsk(input.value);input.blur()});
 form.addEventListener('click',e=>{if(!document.body.classList.contains('ask-expanded')){e.preventDefault();expandAsk();input.focus()}});
 input.addEventListener('focus',()=>{expandAsk();if($('#ask-results').classList.contains('region-info'))closeAsk()});
 input.addEventListener('blur',()=>setTimeout(()=>{if(!input.value.trim()&&$('#ask-results').hidden&&document.activeElement!==input)collapseAsk()},180));
 input.addEventListener('input',()=>{clearTimeout(timer);const v=input.value.trim();if(!v){closeAsk();return}if(v.length>=2)timer=setTimeout(()=>renderAsk(v),350)});
 input.addEventListener('keydown',e=>{if(e.key==='Escape'){closeAsk();input.blur()}});
 $('#world').addEventListener('pointerdown',()=>{if(!$('#ask-results').hidden)closeAsk()});
}
function bindAskItems(box){
 box.querySelectorAll('[data-ask-go]').forEach(b=>b.onclick=()=>{const r=data.records.find(x=>x.id===b.dataset.askGo);closeAsk();navigateTo(r)});
 box.querySelectorAll('[data-ask-detail]').forEach(b=>b.onclick=()=>showDetail(data.records.find(x=>x.id===b.dataset.askDetail)));
}
/* 點選鄉市後：清掉問熊寶的關鍵字，改顯示該鄉市資訊（地點數、交通方式、目前地圖類別的精選地點） */
function showRegionInfo(area){
 const input=$('#ask-input'),box=$('#ask-results');if(!box||!data)return;
 if(input){input.value='';input.blur?.()}collapseAsk();
 const recs=data.records.filter(r=>r.area===area),kind=$('#place-kind').value,label=KINDS[kind]?.label||'全部地點';
 const counts=Object.entries(KINDS).map(([k,v])=>`${v.label} ${recs.filter(r=>r.kind===k).length}`).join('・');
 const pool=recs.filter(r=>(kind==='all'||r.kind===kind)&&mapPosition(r)).sort((a,b)=>(placeImages(b).length?1:0)-(placeImages(a).length?1:0)),list=pool.slice(0,6);
 const lat=Math.cos(23.55*Math.PI/180),km=r=>{const p=mapPosition(r);return p?`直線約 ${(Math.hypot(p.x-player.x,p.z-player.z)*WORLD_METRES*lat/1000).toFixed(1)} 公里`:''};
 const ports=journey?.active?journey.plan.ports:[],going=journey?.active?(journey.meta.name||''):'';
 const route=ports.length?`熊寶沿路到港口搭船：${ports.map(escape).join(' → ')}`:going?`熊寶沿道路前往${escape(going)}`:'此區目前沒有可用的道路路線，熊寶留在原位';
 const items=list.map(r=>{const photo=placeImages(r)[0];return `<li class="ask-item"><button class="ask-info" data-ask-detail="${r.id}">${photo?`<img data-place-photo src="${escape(photo.src)}" alt="" loading="lazy" decoding="async">`:`<span class="ask-symbol" style="--tag:${KINDS[r.kind].color}">${KINDS[r.kind].symbol}</span>`}<span class="ask-text"><b>${escape(r.name)}</b><small>${KINDS[r.kind].label} · ${escape(r.category||r.area)} · ${km(r)}</small></span></button><button class="ask-go" data-ask-go="${r.id}">前往</button></li>`}).join('');
 box.innerHTML=`<div class="ask-head"><span>地區資訊</span><button class="ask-close" aria-label="關閉地區資訊">×</button></div><div class="ask-area region-card"><div><strong>${escape(area)}</strong><span>${counts}</span><small>${route}</small></div><div class="region-actions"><button class="region-toggle" aria-expanded="false">${escape(label)}精選 ▾</button><button class="region-close" aria-label="關閉地區資訊">×</button></div></div><h4 class="region-sub">${escape(label)}精選 · 共 ${pool.length} 處</h4>${items?`<ul class="ask-list">${items}</ul>`:'<p class="ask-empty">此類別在這個鄉市沒有可定位的地點，可用下方選單切換類別。</p>'}<button class="ask-more" data-region-atlas>在圖鑑看${escape(area)}全部 ↗</button>`;
 box.classList.add('region-info');box.classList.toggle('collapsed',innerWidth<700);box.hidden=false;document.body.classList.remove('ask-open');document.body.classList.add('region-open');bindPhotoErrors(box);
 /* 手機：地區資訊在下方卡片位置、預設收成一列；點「精選 ▾」才展開清單 */
 box.querySelector('.region-close').onclick=closeAsk;box.querySelector('.region-toggle').onclick=e=>{const open=box.classList.toggle('collapsed')===false;e.currentTarget.setAttribute('aria-expanded',String(open));e.currentTarget.textContent=`${label}精選 ${open?'▴':'▾'}`};
 box.querySelector('.ask-close').onclick=closeAsk;bindAskItems(box);
 box.querySelector('[data-region-atlas]').onclick=()=>{closeAsk();atlasQuery='';atlasArea=area;atlasKind=kind==='all'?'':kind;atlasLimit=24;openPanel('atlas')};
}
/* GPS 類導航：顯示使用者實際位置；熊寶沿收錄道路（離島經港口搭船）跟上，稍有延遲，不瞬移。
   使用者選了目的地時只顯示位置、不搶導航；關掉目的地後恢復跟隨。手動用搖桿／方向鍵時暫停跟隨，點位置膠囊恢復。 */
let gps={on:false,watch:null,fix:null,world:null,road:null,lastPlan:0,planned:null,follow:true,camera:true,warned:'',message:'',heading:null,speed:0,hist:[],pendingNav:null};
/* 「我的位置」導航：開著定位選目的地時，路線從你的實際位置規劃（gpsNav），熊寶不自己跑去目的地，
   而是沿道路跟著你、照你的速度前進；地圖跟著你並轉成行進方向朝上 */
let gpsNav=null,navRotateHold=0;
const GPS_ROAD_RANGE=1.5; // 世界單位，約 150 公尺內找道路
const metres=d=>Math.round(d*WORLD_METRES*Math.cos(23.55*Math.PI/180));
function closeMapMenu(){const t=$('#map-tools');if(t){t.classList.remove('open');$('#map-more')?.setAttribute('aria-expanded','false')}}
function gpsWarn(key,msg){gps.message=msg;if(gps.warned===key)return;gps.warned=key;toast(msg)}
function toggleGps(){
 if(gps.on){gpsStop('已關閉 GPS 位置追蹤，熊寶停在目前位置。');return}
 if(!('geolocation' in navigator)){toast('這個裝置或瀏覽器不支援定位。');return}
 if(!isSecureContext){toast('定位需要 https 網址才能使用。');return}
 if(enforce.on)ensureEnforceAudio();returnToMap();start();Object.assign(gps,{on:true,follow:true,camera:true,lastPlan:0,planned:null,warned:'',message:'正在取得你的位置…'});updateGpsUI();
 toast('正在取得你的位置；第一次使用請允許「位置」權限。');
 gps.watch=navigator.geolocation.watchPosition(onGps,onGpsError,{enableHighAccuracy:true,maximumAge:1000,timeout:30000});keepScreenOn(true);
}
/* 開「我的位置」當導航時，螢幕保持亮著（不支援的裝置略過）；回到 App 時重新申請 */
async function keepScreenOn(on){try{if(!on){await gps.wake?.release?.();gps.wake=null;return}if(gps.wake||!navigator.wakeLock||document.visibilityState!=='visible')return;gps.wake=await navigator.wakeLock.request('screen');gps.wake.addEventListener?.('release',()=>{gps.wake=null})}catch{gps.wake=null}}
function gpsStop(msg){if(gps.watch!==null)navigator.geolocation.clearWatch(gps.watch);keepScreenOn(false);if(gpsNav){gpsNav=null;engine?.setRoute(null);routeRevision=-1}Object.assign(gps,{on:false,watch:null,fix:null,world:null,road:null,planned:null,message:'',heading:null,speed:0,hist:[],pendingNav:null});if(journey?.active&&journey.meta.gps)stopWalking();updateGpsUI();if(msg)toast(msg)}
function onGps(pos){
 if(!gps.on)return;if(gps.warned==='error'){gps.warned='';gps.message=''}const {latitude:lat,longitude:lng,accuracy}=pos.coords;gps.fix={lat,lng,accuracy};gps.fixAt=Date.now();gps.world=mapPosition({lat,lng});
 if(!gps.world){gps.road=null;gpsWarn('outside','你目前不在澎湖圖資範圍內，熊寶留在原位。');updateGpsUI();return}
 gps.road=navigation?.snap(gps.world.x,gps.world.z,GPS_ROAD_RANGE)||null;
 if(!gps.road)gpsWarn('noroad','你附近約 150 公尺內沒有已收錄道路（或正在海上），熊寶先在原地等你。');else if(gps.warned==='outside'||gps.warned==='noroad'){gps.warned='';gps.message=''}
 gpsMotion(pos);gpsNavUpdate();enforceGpsCheck(pos);gpsFollowBear(true);updateGpsUI();
}
/* 你的行進方向與速度：方向用至少 30 公尺（定位誤差大時取誤差的 3 倍）以前的位置計算，避免定位飄移時方向顛倒；
   剛出發還不到這段距離時，改用手機回報的方向。速度取手機回報與位置推算的較大值 */
function gpsMotion(pos){
 const unit=realMetres(),now={x:gps.world.x,z:gps.world.z,t:pos.timestamp||Date.now()},hist=gps.hist;
 if(hist.length&&now.t<hist[hist.length-1].t)hist.length=0;gps.prevFix=hist[hist.length-1]||null;hist.push(now);while(hist.length&&now.t-hist[0].t>15000)hist.shift();
 const acc=Math.min(50,Number(pos.coords?.accuracy)||10),need=Math.max(30,3*acc);let base=null;
 for(let i=hist.length-2;i>=0;i--)if(Math.hypot(now.x-hist[i].x,now.z-hist[i].z)*unit>=need){base=hist[i];break}
 const dist=base?Math.hypot(now.x-base.x,now.z-base.z)*unit:0,own=Number(pos.coords?.speed),hd=Number(pos.coords?.heading);
 gps.speed=Math.max(Number.isFinite(own)?own:0,base?dist/Math.max(.5,(now.t-base.t)/1000):0);
 /* 方向：手機有回報行進方向（衛星都卜勒，移動中最準）就用它；否則用 30 公尺以前的位置。
    定位飄移偶爾會算出相反方向：和上一次方向相反時，要連續兩次都相反才採用 */
 const dev=Number.isFinite(hd)&&own>=2.5?{x:Math.sin(hd*Math.PI/180),z:-Math.cos(hd*Math.PI/180)}:null,calc=base?{x:(now.x-base.x)*unit/dist,z:(now.z-base.z)*unit/dist}:null;
 let h=gps.speed<5/3.6?null:dev||calc||(Number.isFinite(hd)&&own>=2?{x:Math.sin(hd*Math.PI/180),z:-Math.cos(hd*Math.PI/180)}:null);
 if(h&&gps.heading&&!dev&&h.x*gps.heading.x+h.z*gps.heading.z<0){gps.flip=(gps.flip||0)+1;if(gps.flip<2)h=gps.heading}else gps.flip=0;
 gps.heading=h||(gps.speed<5/3.6?null:gps.heading);
}
/* 你所在的道路點：有行進方向時取方向一致的道路（避免對到旁邊或交叉的路）；導航中且在路線上時取路線上的點 */
function gpsRoadPoint(){
 if(!gps.world||!navigation)return gps.road;
 if(gpsNav&&gpsNav.off===0&&gpsNav.lastLat<=40){const q=gpsNav.point(gpsNav.s);if(q.type==='walk'){const on=navigation.nearby(q.x,q.z,.05)[0];if(on)return on}}
 if(gps.heading){const h=gps.heading,c=navigation.nearby(gps.world.x,gps.world.z,.5).find(q=>Math.abs(q.axis.x*h.x+q.axis.z*h.z)>=.7);if(c)return c}
 return gps.road;
}
function startGpsNav(point,meta){
 const from=gpsRoadPoint();if(!from||!journey){gps.pendingNav={point:{...point},meta};toast('正在取得你的位置，定位後從你所在的位置開始導航。');return true}
 const plan=journey.planner.plan(from,point);if(!plan){toast('從你目前位置到目的地沒有已收錄道路或航線。');return false}
 gps.pendingNav=null;gps.navDone=false;gpsNav=new GpsNav(plan,point,meta);gpsNav.lastReroute=performance.now();
 if(journey.active&&!journey.meta.gps)journey.cancel();
 gps.follow=true;gps.camera=true;inspectPoint=null;mapOverview=false;navRotateHold=0;engine.setRoute(gpsNav.geometry());routeRevision=-1;updateGpsUI();persist();
 const km=gpsNav.total*realMetres()/1000;toast(`開始導航${meta.name?'到'+meta.name:''}：${plan.ports.length?'沿路到港口再搭船（'+plan.ports.join(' → ')+'），':'沿道路，'}約 ${km>=1?km.toFixed(1)+' 公里':Math.round(km*1000)+' 公尺'}。熊寶會跟著你走。`);return true;
}
function gpsNavUpdate(){
 if(gps.pendingNav&&!gpsNav&&gps.world){const p=gps.pendingNav;gps.pendingNav=null;startGpsNav(p.point,p.meta)}
 if(!gpsNav||!gps.world)return;const unit=realMetres();gpsNav.prevS=gpsNav.s;gpsNav.update(gps.world,unit,Math.max(40,Math.min(80,(gps.fix?.accuracy||10)*2)));
 if(gpsNav.arrived(unit)){const name=gpsNav.meta.name;gpsNav=null;gps.navDone=true;engine.setRoute(null);routeRevision=-1;toast(`已抵達${name||'目的地'}。`);return}
 if(gpsNav.off>=2&&performance.now()-gpsNav.lastReroute>5000){const from=gpsRoadPoint(),plan=from&&journey.planner.plan(from,gpsNav.end);gpsNav.lastReroute=performance.now();if(plan){const meta=gpsNav.meta;gpsNav=new GpsNav(plan,gpsNav.end,meta);gpsNav.lastReroute=performance.now();toast('已偏離路線，從你目前位置重新規劃。')}}
 engine.setRoute(gpsNav.geometry());
}
/* 熊寶跟著你時的速度：離你遠（約 280 公尺以上）先快速沿路趕上；靠近後照你的速度前進，不會跑到你前面或自己亂跑 */
function gpsBearSpeed(){const rem=journey.remaining(player);if(rem>3)return 3;return clamp(Math.max((gps.speed||0)/realMetres()*1.05,rem/1.2),.01,3)}
function onGpsError(err){
 if(err.code===1){gpsStop('沒有定位權限。請到瀏覽器或 App 設定允許「位置」後再按一次。');return}
 if(gps.fixAt&&Date.now()-gps.fixAt<15000)return; // 剛剛還有定位：偶發逾時不提示
 gpsWarn('error','暫時取得不到定位訊號，持續嘗試中…');updateGpsUI();
}
function gpsFollowBear(fresh=false){
 if(!gps.on||!gps.follow||!gps.road||!journey||!navigation||!mapMode()||!started)return;
 if(target&&!gpsNav&&!gps.navDone)return; // 沒開導航時，使用者自己選的目的地由熊寶自動前往（導航抵達後熊寶繼續跟著你）
 if(journey.active&&!journey.meta.gps)return; // 正在前往使用者選的鄉市／港口
 if(journey.inTransit)return; // 船上：靠港後再更新
 const road=gpsRoadPoint()||gps.road,now=performance.now(),gap=Math.hypot(road.x-player.x,road.z-player.z);
 if(gap<.2&&!journey.active)return; // 約 20 公尺內視為已跟上
 const moved=gps.planned?Math.hypot(road.x-gps.planned.x,road.z-gps.planned.z):Infinity,close=gap<5; // 約 460 公尺內：每次定位都更新，照你的速度跟
 if(journey.active&&journey.meta.gps&&moved<(close?.03:.3))return; // 你沒移動多少，維持原路線
 if(now-gps.lastPlan<(close?700:fresh?2500:6000))return;
 gps.lastPlan=now;gps.planned={...road};
 const result=journey.request(player,{...road},{recordId:'',area:$('#region').value,name:'你的位置',gps:true});
 if(!result){gpsWarn('noroute','從熊寶目前位置到你附近沒有已收錄道路或航線，熊寶留在原位。');return}
 if(gps.warned==='noroute'){gps.warned='';gps.message=''}
 routeRevision=-1;persist();
}
function gpsRecenter(){if(!gps.on)return;closeMapMenu();returnToMap();mapOverview=false;inspectPoint=null;gps.camera=true;gps.follow=true;navRotateHold=0;if(gpsNav){}else if(target)clearTarget();else if(journey?.active&&!journey.meta.gps)stopWalking();gps.lastPlan=0;gpsFollowBear(true);updateGpsUI();toast(journey?.inTransit?'畫面回到你的位置；熊寶在船上，靠港後沿路跟上。':'畫面回到你的位置，熊寶會沿路跟上。')}
function updateGpsUI(){
 const btn=$('#gps-toggle'),chip=$('#gps-chip');if(!btn||!chip)return;
 btn.classList.toggle('active',gps.on);btn.setAttribute('aria-pressed',String(gps.on));chip.hidden=!gps.on;document.body.classList.toggle('gps-on',gps.on);if(!gps.on)return;
 let text=gps.message||'定位中…';
 if(gps.fix&&gps.world&&gps.warned!=='error'){
  const acc=`±${Math.round(gps.fix.accuracy)}m`,gap=metres(Math.hypot(gps.world.x-player.x,gps.world.z-player.z));
  const km=d=>d>=1000?(d/1000).toFixed(1)+' 公里':d+' 公尺';
  if(gpsNav){const left=metres(gpsNav.remaining()),v=Math.round((gps.speed||0)*3.6);text=gps.message&&gps.warned?gps.message:`導航中 · 剩 ${km(left)} · 時速 ${v} 公里 · GPS ${acc}${gps.camera?'':'（點此回到你的位置）'}`;if(chip.textContent!==text)chip.textContent=text;return}
  const state=gps.navDone&&target?'已抵達目的地，熊寶跟著你':target||journey?.active&&!journey.meta.gps?'前往目的地中（點此改跟隨你）':!gps.follow?'自由移動（點此恢復跟隨）':journey?.inTransit?'搭船中，靠港後跟上':gap<40?'就在你身邊':'沿路跟上中';
  text=gps.message&&gps.warned?gps.message:`GPS ${acc} · 熊寶距你 ${gap>=1000?(gap/1000).toFixed(1)+' 公里':gap+' 公尺'} · ${state}`;
 }
 if(chip.textContent!==text)chip.textContent=text;
}
function placeGpsMarker(){
 const el=$('#gps-marker');if(!el)return;const show=gps.on&&!!gps.world&&mapMode();if(!show){el.hidden=true;return}
 const p=engine.project([gps.world.x,1.05,gps.world.z]);if(!p||p.x<-40||p.x>innerWidth+40||p.y<-40||p.y>innerHeight+40){el.hidden=true;return}
 el.hidden=false;el.style.left=p.x+'px';el.style.top=p.y+'px';
 const acc=(gps.fix?.accuracy||0)/WORLD_METRES/Math.cos(23.55*Math.PI/180),edge=engine.project([gps.world.x+acc,1.05,gps.world.z]),r=edge?Math.min(160,Math.max(10,Math.hypot(edge.x-p.x,edge.y-p.y))):10;
 el.style.setProperty('--acc',r*2+'px');
}
/* 測速照相與科技執法：資料來自試算表「測速與科技執法」（讀不到用內建檔，來源為澎湖縣警察局開放資料）。
   只顯示與提醒，不移動熊寶。圖層預設關閉；開關狀態另存（不寫入遊戲存檔格式）。 */
const ENFORCE_KEY='bear-penghu-enforce-layer';
let enforce={on:false,loading:false,points:[],from:'',meta:null,alerted:new Set(),gpsAlerted:new Set(),last:null,gpsLast:null,audio:null,alertTimer:0};
/* 提示音需在使用者點按時建立（瀏覽器限制）：開圖層或開 GPS 時建立 */
function ensureEnforceAudio(){if(enforce.audio)return;try{const A=window.AudioContext||window.webkitAudioContext;if(A)enforce.audio=new A()}catch{}}
const realMetres=()=>WORLD_METRES*Math.cos(23.55*Math.PI/180);
function setupEnforcement(){let saved=false;try{saved=localStorage.getItem(ENFORCE_KEY)==='1'}catch{}if(saved){$('#enforce-toggle').checked=true;toggleEnforce(true,true)}}
async function toggleEnforce(on,silent=false){
 enforce.on=on;try{localStorage.setItem(ENFORCE_KEY,on?'1':'0')}catch{}
 document.body.classList.toggle('enforce-on',on);
 if(on&&!silent)ensureEnforceAudio();
 if(!on){$('#enforce-labels').innerHTML='';hideEnforceAlert();if(!silent)toast('已關閉測速／科技執法圖層與提醒。');return}
 if(!enforce.points.length&&!enforce.loading){enforce.loading=true;const res=await loadEnforcement();enforce.loading=false;enforce.from=res.from;enforce.meta=res.meta||null;enforce.points=groupPoints(res.records);prepareEnforcePoints()}
 renderEnforceMarkers();
 if(!silent){const shown=enforce.points.filter(q=>!q.suspect),n=shown.length,nt=shown.filter(q=>q.tech).length;toast(n?`已顯示測速照相 ${shown.filter(q=>q.speed).length} 處${nt?`（其中 ${nt} 處路口另有科技執法）`:''}（澎湖縣警察局公布）。騎車請勿操作手機，以現場標誌與速限為準。`:'測速／科技執法資料暫時讀不到。')}
}
/* 世界座標與「提醒點」（附近收錄道路，只用來算距離；標記仍在原始座標） */
function prepareEnforcePoints(){for(const p of enforce.points){p.world=mapPosition({lat:p.lat,lng:p.lng});p.axis=null;if(!p.world){p.alertAt=null;continue}
 /* 路口附近有好幾條路時，測速點選「方向與受測方向一致」的那條（約 55 公尺內），不再一律取最近的路 */
 const near=navigation?.nearby?navigation.nearby(p.world.x,p.world.z,.6):[],aligned=p.dir&&near.find(q=>Math.abs(q.axis.x*p.dir.x+q.axis.z*p.dir.z)>=.7),pick=aligned||near[0];
 p.alertAt=pick?{x:pick.x,z:pick.z}:p.world;p.axis=pick?pick.axis:null}}
function renderEnforceMarkers(){
 const box=$('#enforce-labels');if(!box)return;if(!enforce.on){box.innerHTML='';return}
 box.innerHTML=enforce.points.filter(p=>p.world&&!p.suspect).map(p=>`<button class="enforce-marker${p.tech?' tech':''}${p.suspect?' suspect':''}" data-enf="${p.id}" hidden aria-label="${escape((p.speed?'測速照相':'')+(p.tech?(p.speed?'＋':'')+'路口科技執法':'')+' '+p.name)}"><b>${p.suspect?'?':escape(p.limit??'')}</b>${p.tech?'<i>科</i>':''}</button>`).join('');
 box.querySelectorAll('[data-enf]').forEach(b=>b.onclick=()=>showEnforceDetail(enforce.points.find(p=>p.id===b.dataset.enf)));
}
function placeEnforceMarkers(){
 if(!enforce.on||!engine)return;const box=$('#enforce-labels');if(!box)return;const show=mapMode()&&engine.zoom<=40&&!tideView; /* 拉遠看全區時不顯示，避免整片紅圈 */
 for(const el of [...(box.children||[])]){const p=enforce.points.find(q=>q.id===el.dataset.enf);if(!show||!p?.world){el.hidden=true;continue}const s=engine.project([p.world.x,1.05,p.world.z]);if(!s||s.x<-30||s.x>innerWidth+30||s.y<-30||s.y>innerHeight+30){el.hidden=true;continue}el.hidden=false;el.style.left=s.x+'px';el.style.top=s.y+'px'}
}
function showEnforceDetail(p){
 /* 同一路口合併成一張，共同欄位只列一次。固定測速照相只標「測速照相」；
    只有出現在警察局「科技執法地點」資料的路口才另標「科技執法」 */
 if(!p)return;keys.clear();const recs=p.records,first=recs[0],uniq=list=>[...new Set(list.filter(v=>v!==null&&v!==undefined&&v!==''))];
 const speed=recs.find(r=>r.type==='speed'),tech=recs.find(r=>r.type==='tech');
 const kind=[speed?'固定測速照相':'',tech?'路口科技執法（'+(tech.techKind||'路口')+'）':''].filter(Boolean).join('＋');
 const fields=[['類型',kind],['設置地點',uniq(recs.map(r=>r.name)).join('／')],['鄉市',first.area],['速限',uniq(recs.map(r=>r.limit)).map(v=>v+' 公里／小時').join('／')],['受測方向',uniq(recs.map(r=>r.direction)).join('／')],['測速照相取締',speed?.items||''],['科技執法取締',tech?.items||''],['管轄分局',uniq(recs.map(r=>r.dept)).join('／')],['座標',`${p.lat}, ${p.lng}`],['資料',[speed?`測速資料更新 ${speed.updated}`:'',tech?`科技執法資料更新 ${tech.updated}`:'',first.date?`整理 ${first.date}`:''].filter(Boolean).join('・')]].filter(x=>x[1]);
 const links=[speed&&safeURL(speed.source)?`<a href="${escape(safeURL(speed.source))}" target="_blank" rel="noopener noreferrer">固定測速照相設置地點表 ↗</a>`:'',tech&&safeURL(tech.source)?`<a href="${escape(safeURL(tech.source))}" target="_blank" rel="noopener noreferrer">科技執法地點 ↗</a>`:''].filter(Boolean).join('　');
 const tags=`${speed?'<span class="tag">測速照相</span>':''}${tech?'<span class="tag">路口科技執法</span>':''}`;
 $('#detail-body').innerHTML=`<div class="detail-tag">${tags}</div><h2>${escape(p.name)}</h2>${p.suspect?'<p class="enforce-warn">原始座標與地名不符，位置可能有誤，遊戲不以此點提醒。</p>':''}<dl class="detail-fields">${fields.map(([a,b])=>`<dt>${a}</dt><dd>${escape(b)}</dd>`).join('')}</dl>${links?`<p>${links}</p>`:''}<p class="small-note">澎湖縣警察局公布。實際設置與速限以現場標誌為準；騎車請勿操作手機。</p>`;
 if(!$('#details').open)$('#details').showModal();
}
function showEnforceAlert(list,{sound=false}={}){
 if(!list.length)return;const first=list[0];
 /* 提醒持續顯示並倒數距離，直到通過該點才收起（不是固定幾秒就消失） */
 enforce.active={point:first.point,sound,near:first.distance<=120,d:first.distance,miss:0};setEnforceText(first.distance);
 /* 同一點 60 秒內只響一次（重新顯示時不重複響） */
 if(sound){const id=first.point.id,t=Date.now(),last=(enforce.beeped||(enforce.beeped=new Map())).get(id);if(!last||t-last>60000){enforce.beeped.set(id,t);enforceBeep()}}
}
function setEnforceText(distance){
 const el=$('#enforce-alert'),a=enforce.active;if(!a)return;const t=alertText({point:a.point,distance});if(el.textContent!==t)el.textContent=t;el.hidden=false;document.body.classList.add('enforce-alerting');
 clearTimeout(enforce.alertTimer);enforce.alertTimer=setTimeout(hideEnforceAlert,8000); /* 8 秒沒有更新（停下、定位中斷）才收起 */
}
function hideEnforceAlert(){enforce.active=null;clearTimeout(enforce.alertTimer);const el=$('#enforce-alert');if(el)el.hidden=true;document.body.classList.remove('enforce-alerting')}
/* 每次檢查時更新提醒中的那一點：剩餘距離倒數；通過後收起。GPS 時剩 100 公尺再響一次 */
function trackEnforceAlert(pos,heading,opts,moved=0){
 const a=enforce.active;if(!a)return;let d=opts.route||opts.routes?distanceAhead(a.point,pos,heading,opts):null; // 這次對不到路就用移動距離往下扣，不用直線估算
 /* 這一次對不到路（定位飄移、路口）時，用移動距離往下扣，連續 3 次（還很遠時 6 次）對不到才收起；已經通過就收起 */
 if(d===null){a.miss=(a.miss||0)+1;d=(a.d??0)-moved;if(a.miss>=(d>30?6:3)){const id=a.point.id;hideEnforceAlert();if(d>30){enforce.alerted.delete(id);enforce.gpsAlerted.delete(id)}return}}else a.miss=0; // 還沒到就對不到路：之後再對到時重新顯示
 const at=a.point.alertAt||a.point.world;if(a.miss&&d<25&&heading&&at){const dx=at.x-pos.x,dz=at.z-pos.z;if((dx*heading.x+dz*heading.z)<0&&Math.hypot(dx,dz)*(opts.unit||1)>25)d=-10} // 對不到路、估計已到點附近，且點在你後方 25 公尺外：收起
 if(d<-5){hideEnforceAlert();return}
 if(a.d!=null&&a.miss===0)d=Math.min(a.d,Math.max(d,a.d-(moved*1.5+15))); // 顯示距離平順：不倒退、也不比實際移動跳得快（定位飄移時）
 a.d=Math.max(0,d);setEnforceText(a.d);if(a.sound&&!a.near&&a.d<=100){a.near=true;enforceBeep()}
}
function enforceBeep(){
 {try{navigator.vibrate?.([140,80,140])}catch{}try{const a=enforce.audio;if(a){a.resume?.();const t=a.currentTime;for(const [f,d] of [[880,0],[1175,.18]]){const o=a.createOscillator(),g=a.createGain();o.frequency.value=f;g.gain.setValueAtTime(.0001,t+d);g.gain.exponentialRampToValueAtTime(.25,t+d+.02);g.gain.exponentialRampToValueAtTime(.0001,t+d+.15);o.connect(g).connect(a.destination);o.start(t+d);o.stop(t+d+.16)}}}catch{}}

}
/* 熊寶行進：以 0.25 秒間的移動方向判斷前方（GPS 開啟時改用你的實際位置） */
function enforceBearTick(){
 if(!mapMode()||!enforce.points.length)return;const prev=enforce.last,wasTrip=enforce.lastTrip;enforce.last={x:player.x,z:player.z};enforce.lastTrip=!!journey?.active;if(!prev)return;
 const dx=player.x-prev.x,dz=player.z-prev.z,n=Math.hypot(dx,dz),heading=n>1e-4&&!journey?.inTransit?{x:dx/n,z:dz/n}:null;
 /* 自動前往時沿規劃道路判斷（不會被旁邊道路或路口另一條路的測速誤報）；搖桿時沿熊寶所在道路往前看。
    剛抵達（這次移動來自自動前往）或在港區／船上時只更新「可再提醒」狀態 */
 const ahead=journey?.active?journey.ahead(player):null;
 if((journey?.active&&!ahead)||(!journey?.active&&wasTrip)){checkAlerts(enforce.points,player,null,{unit:realMetres()},enforce.alerted);return}
 const unit=realMetres(),last=enforce.lastAhead,sameTrip=ahead&&last&&enforce.lastRev===journey.revision;enforce.lastAhead=ahead;enforce.lastRev=journey?.revision;
 /* 用上次檢查時的路線（從上次位置沿實際道路到現在），這段間隔裡經過的點也會檢查到 */
 let route=sameTrip?last:ahead,step=sameTrip?(alongRoute(last,player,unit,5,1e9)?.s??n*unit):0;
 if(!route&&heading&&n<2){const all=navigation?.lookaheadAll?navigation.lookaheadAll(prev.x,prev.z,heading,(350+n*unit)/unit,.2):[];step=n*unit;if(all.length){trackEnforceAlert(player,heading,{unit,routes:all,step},n*unit);showEnforceAlert(checkAlerts(enforce.points,player,heading,{unit,routes:all,step},enforce.alerted));return}} /* 搖桿：沿熊寶所在道路往前看（路口幾條直行方向都看） */
 if(!route){checkAlerts(enforce.points,player,null,{unit},enforce.alerted);return}
 trackEnforceAlert(player,heading,{unit,route,step},n*unit);showEnforceAlert(checkAlerts(enforce.points,player,heading,{unit,route,step},enforce.alerted));
}
/* GPS：用「至少 30 公尺（定位誤差大時取誤差的 3 倍）以前的位置」算行進方向，避免定位飄移時方向顛倒；
   時速低於 5 公里（步行、停車）不提醒。沿你目前所在的道路往前看（路口取最直的那條），只提醒這條路上同方向的測速 */
function enforceGpsCheck(pos){
 if(!enforce.on||!gps.world||!enforce.points.length)return;const unit=realMetres(),now={x:gps.world.x,z:gps.world.z,t:pos.timestamp||Date.now()},heading=gps.heading,moving=(gps.speed||0)>=5/3.6;
 const prev=gps.prevFix,moved=prev&&now.t-prev.t<=10000?Math.hypot(now.x-prev.x,now.z-prev.z)*unit:0;
 let route=null,step=0;
 /* 導航中且在路線上：直接看接下來要走的路線（不必等方向算出來，轉彎也算得準）；否則沿你所在的道路往前看（路口取最直的那條，道路本身轉彎會跟著彎） */
 if(moving&&gpsNav&&gpsNav.off===0&&gpsNav.lastLat<=40){const from=Math.max(0,Math.min(gpsNav.prevS??gpsNav.s,gpsNav.s));route=gpsNav.ahead(from,350/unit+(gpsNav.s-from));if(route)step=(gpsNav.s-from)*unit}
 if(!route&&moving&&heading){
  /* 從上一個定位點開始看：定位間隔較長（例如 3～5 秒一筆）時，中間經過的路口也不會漏；定位誤差大時找路範圍放寬 */
  const from=moved>2*(gps.fix?.accuracy||10)&&moved<200?prev:now;step=from===prev?moved:0; // 移動距離比定位誤差大很多時才從上一點看（慢速時直接從目前位置看，距離較準）
  const reach=Math.min(.6,Math.max(.35,(gps.fix?.accuracy||10)*3/unit));
  const all=navigation?.lookaheadAll?navigation.lookaheadAll(from.x,from.z,heading,(350+step)/unit,reach):[];
  if(all.length){if(enforce.active)trackEnforceAlert(now,heading,{unit,routes:all,step},moved);showEnforceAlert(checkAlerts(enforce.points,now,heading,{unit,routes:all,step},enforce.gpsAlerted),{sound:true});return}
 }
 if(enforce.active)trackEnforceAlert(now,heading,{unit,route,step},moving?moved:0);
 if(!route){checkAlerts(enforce.points,now,null,{unit},enforce.gpsAlerted);return}
 showEnforceAlert(checkAlerts(enforce.points,now,heading,{unit,route,step},enforce.gpsAlerted),{sound:true});
}
let coastLoading=false;
async function prepareCoastline(){
 if(coastLoading)return;coastLoading=true;$('#coast-retry').disabled=true;$('#coast-retry').hidden=true;$('.geo-status').classList.remove('error');$('#coast-state').textContent='載入道路與陸域資料…';
 try{
  const previousTrip=journey?.snapshot();const [{geo,grid},graph,ferries]=await Promise.all([loadTerrain(),loadRoads(),loadFerries()]);const coast=new Coastline(geo);navigation=new RoadNavigation(graph,coast);journey=new Journey(new TravelPlanner(navigation,ferries,grid.sourceSHA256));if(previousTrip)journey.restore(mapReturn?.player||player,previousTrip);engine.configureMap(MAP,coast);engine.setRoads(navigation.geometry());
  if(enforce.points.length){prepareEnforcePoints();renderEnforceMarkers()}
  $('#coast-state').textContent='沿道路移動已啟用';$('.geo-status').classList.add('ready');$('#coast-retry').hidden=true;
  if(!observingSea)setRegion($('#region').value,target?.record);if(started)toast('道路已就緒，熊寶會沿路線轉彎前進。');
 }catch(e){$('.geo-status').classList.add('error');$('#coast-state').textContent='道路或陸域未載入，請重試';$('#coast-retry').hidden=false;toast(e.message||'道路或陸域檔案未載入，請按重試。')}
 finally{coastLoading=false;$('#coast-retry').disabled=false}
}
async function init(){
 try{
  data=await loadSheetData();$('#intro-count').textContent=`${data.records.length} 筆美食、景點、廟宇、店家與公務單位`;
  let raw={};try{raw=JSON.parse(localStorage.getItem(SAVE_KEY)||'{}')}catch{saveAvailable=false}save=cleanSave(migrateSave(raw),data.records);
  engine=new Engine($('#world'));engine.configureMap(MAP);engine.tiles=new TileMap(engine,s=>{$('#tile-state').textContent=s;$('.geo-status').classList.toggle('has-map-error',s.includes('未載入'))});engine.zoom=44;loadBuildings(engine).then(b=>{if(b&&engine)engine.buildings=b});
  $('#region').innerHTML=AREAS.map(a=>`<option value="${a}">${a}</option>`).join('');bindControls();setRegion(save.area);
  scenicAnnotations=new ScenicAnnotations($('#scenic-annotations'),$('#world'),index=>{
   const n=nodes[index];if(n){start();setTarget(n);}
  });
  $('#map-layer').onchange=e=>{
   const scenic=e.target.value==='scenic';engine.setScenic(scenic);
   const layer=LAYERS[scenic?'nlsc':e.target.value];
   if(!scenic)engine.tiles.setLayer(e.target.value);
   if(scenic){$('#tile-state').textContent='';$('.geo-status').classList.remove('has-map-error');}
   $('#layer-credit').hidden=scenic;
   $('#layer-credit').textContent=layer.credit;$('#layer-credit').href=layer.href;
  };
  $('#coast-retry').onclick=()=>{engine.tiles.retry();prepareCoastline()};$('#map-retry').onclick=()=>engine.tiles.retry();
  $('#north-liao').onclick=()=>navigateTo(data.records.find(r=>r.id===migrateId('temple-76')));
  const sea=data.seaDays[tideDate]||Object.values(data.seaDays)[0];updateSimulation(sea);
  $('#loading').hidden=true;requestAnimationFrame(frame);prepareCoastline();
  /* 畫面被系統收回後自動重新載入：直接回到地圖，不再顯示開場 */
  try{const r=sessionStorage.getItem('bear-penghu-resume');if(r){sessionStorage.removeItem('bear-penghu-resume');start();const info=r.startsWith('{')?JSON.parse(r):null;if(info?.gps)setTimeout(()=>{if(!gps.on)toggleGps();const nav=info.nav;if(nav?.end){const n=nav.meta?.recordId&&nodes.find(x=>x.record.id===migrateId(nav.meta.recordId));if(n)setTarget(n);gps.pendingNav={point:nav.end,meta:nav.meta||{}}}},600)}}catch{} /* 原本開著定位：自動接續（已允許過權限，不會再詢問） */
 }catch(e){$('#loading').classList.add('error');$('#loading').innerHTML=`<div class="error-box"><h2>熊寶暫時無法出發</h2><p>${escape(e.message)}</p><button class="primary" onclick="location.reload()">重新載入</button></div>`;console.error(e)}
}
init();
