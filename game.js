const canvas=document.getElementById('game'),ctx=canvas.getContext('2d');
const mapCanvas=document.getElementById('map'),mctx=mapCanvas.getContext('2d');
let W,H,dpr;
function resize(){dpr=Math.min(devicePixelRatio||1,2);W=innerWidth;H=innerHeight;canvas.width=W*dpr;canvas.height=H*dpr;canvas.style.width=W+'px';canvas.style.height=H+'px';ctx.setTransform(dpr,0,0,dpr,0,0)}addEventListener('resize',resize);resize();


const keys={};
addEventListener('keydown',e=>{keys[e.key.toLowerCase()]=true;if(e.key==='Enter')enterExit();if(e.key.toLowerCase()==='p')togglePause();});
addEventListener('keyup',e=>{keys[e.key.toLowerCase()]=false});
document.querySelectorAll('#mobile button').forEach(b=>{const k=b.dataset.key.toLowerCase();const on=e=>{e.prevent.preventDefault();keys[k]=true},off=e=>{e.preventDefault();keys[k]=false};b.addEventListener('pointerdown',on);b.addEventListener('pointerup',off);b.addEventListener('pointercancel',off);});

const world={w:2600,h:2600};
const player={x:1300,y:1300,angle:-Math.PI/2,speed:0,inCar:false,health:100,radius:12};
let cam={x:player.x,y:player.y};
let paused=true,money=250,mission=0,wanted=0,wantedTimer=0;
const cars=[];
for(let i=0;i<18;i++) cars.push(makeTraffic(i));
function makeTraffic(i){let vertical=i%2===0;let lane=(i%4+1)*220;return{x:vertical?lane:150+((i*411)%2300),y:vertical?150+((i*377)%2300):lane,angle:vertical?(i%4<2?Math.PI/2:-Math.PI/2):(i%4<2?0:Math.PI),speed:1.2+(i%4)*.3,traffic:true,vertical,color:['#ef5c78','#55bfc8','#f1b44d','#b66bc9','#9ad15b'][i%5]}}
const coins=[{x:950,y:840,got:false},{x:1840,y:1050,got:false},{x:420,y:1960,got:false},{x:2050,y:2220,got:false}];

document.getElementById('play').onclick=()=>{document.getElementById('start').classList.add('hidden');paused=false;document.getElementById('mission').classList.add('show')};
document.getElementById('resume').onclick=()=>togglePause();
function togglePause(){if(document.getElementById('start').classList.contains('hidden')){paused=!paused;document.getElementById('pause').classList.toggle('hidden',!paused)}}
function enterExit(){if(player.inCar){player.inCar=false;document.getElementById('speedometer').classList.remove('show');player.x+=Math.cos(player.angle+Math.PI/2)*28;player.y+=Math.sin(player.angle+Math.PI/2)*28;return}for(const c of cars){if(!c.traffic&&Math.hypot(c.x-player.x,c.y-player.y)<45){player.inCar=true;document.getElementById('speedometer').classList.add('show');break}}}

function roadAt(x,y){const roads=[];for(let p=220;p<2600;p+=220){roads.push(p)}return roads.some(p=>Math.abs(x-p)<48)||roads.some(p=>Math.abs(y-p)<48)}
function clamp(v,a,b){return Math.max(a,Math.min(b,v))}
function update(dt){if(paused)return;
  if(!player.inCar){let dx=(keys.d||keys.arrowright?1:0)-(keys.a||keys.arrowleft?1:0),dy=(keys.s||keys.arrowdown?1:0)-(keys.w||keys.arrowup?1:0);let l=Math.hypot(dx,dy)||1;dx/=l;dy/=l;player.x=clamp(player.x+dx*150*dt,20,world.w-20);player.y=clamp(player.y+dy*150*dt,20,world.h-20);if(dx||dy)player.angle=Math.atan2(dy,dx)}
  else{let car=playerCar();if(!car)return;let throttle=(keys.w||keys.arrowup?1:0)-(keys.s||keys.arrowdown?1:0);car.speed+=throttle*220*dt;car.speed*=Math.pow(.985,dt*60);car.speed=clamp(car.speed,-90,260);let steer=(keys.d||keys.arrowright?1:0)-(keys.a||keys.arrowleft?1:0);if(Math.abs(car.speed)>8)car.angle+=steer*1.7*dt*(car.speed/180);let nx=clamp(car.x+Math.cos(car.angle)*car.speed*dt,30,world.w-30),ny=clamp(car.y+Math.sin(car.angle)*car.speed*dt,30,world.h-30);car.x=nx;car.y=ny;player.x=car.x;player.y=car.y;player.angle=car.angle;document.getElementById('speed').textContent=String(Math.round(Math.abs(car.speed)*.75)).padStart(3,'0')}
  cars.forEach(c=>{if(!c.traffic)return;if(c.vertical){c.y+=Math.cos(c.angle)*c.speed*dt*20;if(c.y>2600)c.y=0;if(c.y<0)c.y=2600}else{c.x+=Math.cos(c.angle)*c.speed*dt*20;if(c.x>2600)c.x=0;if(c.x<0)c.x=2600}});
  coins.forEach((c,i)=>{if(!c.got&&Math.hypot(c.x-player.x,c.y-player.y)<35){c.got=true;money+=250;mission=i+1;if(i===3){mission=4;document.getElementById('missionCopy').textContent='All briefcases collected — bonus $1000';money+=1000}else document.getElementById('missionCopy').textContent='Collect the briefcase ('+(i+1)+' / 4)'}document.getElementById('money').textContent='$'+String(money).padStart(6,'0')});
  cam.x+=(player.x-cam.x)*.08;cam.y+=(player.y-cam.y)*.08;
}
function playerCar(){return cars.find(c=>c===player.car)}

function drawBuilding(x,y,w,h,color){ctx.fillStyle='#181b3e';ctx.fillRect(x,y,w,h);ctx.fillStyle=color;ctx.fillRect(x,y,w,h*.55);ctx.fillStyle='#c46fd1';ctx.fillRect(x,y,w,5);ctx.fillStyle='#fff6ae';for(let yy=y+14;yy<y+h*.45;yy+=18)for(let xx=x+10;xx<x+w-8;xx+=16)ctx.fillRect(xx,yy,7,4)}
function draw(){ctx.clearRect(0,0,W,H);ctx.fillStyle='#222c68';ctx.fillRect(0,0,W,H);ctx.save();ctx.translate(W/2-cam.x,H/2-cam.y);
  // water and beach
  ctx.fillStyle='#171b49';ctx.fillRect(-500,-500,3600,3600);
  ctx.fillStyle='#34b7b2';ctx.fillRect(-500,-500,300,3600);ctx.fillStyle='#70d2bd';ctx.fillRect(-500,-500,220,3600);
  ctx.fillStyle='#e7bd8a';ctx.fillRect(-180,-500,100,3600);
  // roads
  ctx.fillStyle='#343a64';for(let p=220;p<2600;p+=220){ctx.fillRect(p-48,-500,96,3600);ctx.fillRect(-500,p-48,3600,96)}
  ctx.fillStyle='#aeb2cd';ctx.globalAlpha=.7;for(let p=220;p<2600;p+=220){for(let y=-400;y<2900;y+=45){ctx.fillRect(p-2,y,4,22);ctx.fillRect(y,p-2,22,4)}}ctx.globalAlpha=1;
  // blocks/buildings
  for(let bx=120;bx<2500;bx+=220)for(let by=120;by<2500;by+=220){if((bx+by)%440===240)continue;let w=82+((bx*3+by)%60),h=82+((bx+by*2)%58);drawBuilding(bx,by,w,h,['#c75a91','#6177b8','#b8a55f','#4e9b96','#8d55a5'][((bx+by)/220|0)%5]);}
  // palms
  ctx.fillStyle='#245b55';for(let i=0;i<50;i++){let x=(i*437)%2500,y=(i*283)%2500;if(!roadAt(x,y)){ctx.fillStyle='#775035';ctx.fillRect(x-3,y-12,6,25);ctx.fillStyle='#3ca29a';for(let a=0;a<6;a++){ctx.save();ctx.translate(x,y);ctx.rotate(a*Math.PI/3);ctx.fillRect(0,-3,18,6);ctx.restore()}}}
  // briefcases
  coins.forEach(c=>{if(c.got)return;ctx.fillStyle='#ffe169';ctx.fillRect(c.x-12,c.y-9,24,18);ctx.fillStyle='#a46627';ctx.fillRect(c.x-4,c.y-13,8,5)});
  // traffic
  cars.forEach(c=>drawCar(c));
  // player
  if(!player.inCar)drawPlayer();
  ctx.restore();drawMinimap();
}
function drawCar(c){ctx.save();ctx.translate(c.x,c.y);ctx.rotate(c.angle);ctx.fillStyle='#15162d';ctx.fillRect(-20,-11,40,22);ctx.fillStyle=c.color||'#ff4f9a';ctx.fillRect(-17,-10,34,20);ctx.fillStyle='#82b3c8';ctx.fillRect(4,-8,9,16);ctx.fillStyle='#ffe8a1';ctx.fillRect(17,-7,3,5);ctx.fillRect(17,2,3,5);ctx.fillStyle='#b91f50';ctx.fillRect(-19,-7,3,5);ctx.fillRect(-19,2,3,5);ctx.restore()}
function drawPlayer(){ctx.save();ctx.translate(player.x,player.y);ctx.rotate(player.angle);ctx.fillStyle='#1d1742';ctx.fillRect(-7,-10,14,20);ctx.fillStyle='#f2a67a';ctx.beginPath();ctx.arc(0,-7,5,0,Math.PI*2);ctx.fill();ctx.fillStyle='#ff67ba';ctx.fillRect(-8,-2,16,13);ctx.fillStyle='#4d8aa4';ctx.fillRect(-7,8,5,8);ctx.fillRect(2,8,5,8);ctx.restore()}
function drawMinimap(){mctx.clearRect(0,0,190,190);mctx.save();mctx.translate(95,95);mctx.fillStyle='#29356a';mctx.fillRect(-95,-95,190,190);mctx.scale(.055,.055);mctx.translate(-player.x,-player.y);mctx.fillStyle='#454d80';for(let p=220;p<2600;p+=220){mctx.fillRect(p-48,-500,96,3600);mctx.fillRect(-500,p-48,3600,96)}mctx.fillStyle='#ffe169';coins.forEach(c=>{if(!c.got)mctx.fillRect(c.x-25,c.y-25,50,50)});mctx.fillStyle='#ff68be';mctx.beginPath();mctx.arc(player.x,player.y,28,0,Math.PI*2);mctx.fill();mctx.restore();mctx.strokeStyle='#fff';mctx.beginPath();mctx.moveTo(95,78);mctx.lineTo(88,103);mctx.lineTo(95,98);mctx.lineTo(102,103);mctx.closePath();mctx.fillStyle='#fff';mctx.fill()}

let playerOwned=false;
function spawnPlayerCar(){let c={x:player.x+35,y:player.y,angle:player.angle,speed:0,traffic:false,color:'#ff5db5'};cars.push(c);player.car=c}
spawnPlayerCar();
let last=performance.now();function loop(t){let dt=Math.min((t-last)/1000,.033);last=t;update(dt);draw();requestAnimationFrame(loop)}requestAnimationFrame(loop);
