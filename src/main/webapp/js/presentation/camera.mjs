import * as T from './three.mjs';

let pipeScale=Math.exp(.33);

function color(value,fallback){return value&&CSS.supports('color',value)?value:fallback;}
// WCAG contrast ratio of two CSS colors (a 2D context normalizes them to #rrggbb).
function contrast(ctx,a,b){
  const lum=c=>{ctx.fillStyle='#000';ctx.fillStyle=c;const h=String(ctx.fillStyle);if(!/^#[0-9a-f]{6}$/i.test(h))return 0;
    const [r,g,bl]=[1,3,5].map(i=>{const v=parseInt(h.slice(i,i+2),16)/255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4;});
    return .2126*r+.7152*g+.0722*bl;};
  const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
}
function bodyGeometry(n,depth){
  const w=Math.max(1,n.w),h=Math.max(1,n.h),shape=new T.Shape();
  if(n.style.shape==='ellipse')shape.absellipse(0,0,w/2,h/2,0,2*Math.PI,false,0);
  else if(n.style.shape==='rhombus'){
    shape.moveTo(0,h/2);shape.lineTo(w/2,0);shape.lineTo(0,-h/2);shape.lineTo(-w/2,0);shape.closePath();
  }else{
    const r=n.style.rounded==='1'?Math.min(12,w/6,h/6):0;
    shape.moveTo(-w/2+r,-h/2);shape.lineTo(w/2-r,-h/2);shape.quadraticCurveTo(w/2,-h/2,w/2,-h/2+r);
    shape.lineTo(w/2,h/2-r);shape.quadraticCurveTo(w/2,h/2,w/2-r,h/2);
    shape.lineTo(-w/2+r,h/2);shape.quadraticCurveTo(-w/2,h/2,-w/2,h/2-r);
    shape.lineTo(-w/2,-h/2+r);shape.quadraticCurveTo(-w/2,-h/2,-w/2+r,-h/2);shape.closePath();
  }
  return new T.ExtrudeGeometry(shape,{depth,bevelEnabled:false,curveSegments:16});
}

export function makeCamera(host,width,height,nodes,edges,background='rgb(255, 255, 255)'){
  const renderer=new T.WebGLRenderer({antialias:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.setClearColor(background);
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(45,1,.1,1e8);
  host.append(renderer.domElement);
  const decals=[];
  const controls=new T.OrbitControls(camera,renderer.domElement);
  scene.add(new T.HemisphereLight(0xffffff,0x738797,1.65));
  const sun=new T.DirectionalLight(0xffffff,2.1);sun.position.set(-2,4,6);scene.add(sun);
  const point=(x,y,z)=>new T.Vector3(x-width/2,height/2-y,z);
  const pickable=[],items=new Map(),materials=new Map();
  function material(c){if(!materials.has(c))materials.set(c,new T.MeshStandardMaterial({color:c,roughness:.7}));return materials.get(c);}
  function label(text,w,h,position,style={}){
    if(!text)return;
    const canvas=document.createElement('canvas');
    const scale=Math.min(3,4096/w,4096/h);
    canvas.width=Math.max(1,Math.ceil(w*scale));canvas.height=Math.max(1,Math.ceil(h*scale));
    const ctx=canvas.getContext('2d');ctx.scale(scale,scale);
    const size=Number(style.fontSize)||12;
    ctx.font=((Number(style.fontStyle)&1)?'bold ':'')+size+'px Arial';
    ctx.fillStyle=color(style.fontColor,'#162532');ctx.textBaseline='middle';
    ctx.textAlign=style.align||'center';
    const lines=[];
    for(const paragraph of text.split('\n')){
      let line='';
      for(const word of paragraph.split(/\s+/)){
        if(line&&ctx.measureText(line+' '+word).width>w-6){lines.push(line);line='';}
        line+=(line?' ':'')+word;
      }
      lines.push(line);
    }
    const x=ctx.textAlign==='left'?3:ctx.textAlign==='right'?w-3:w/2;
    lines.forEach((line,i)=>ctx.fillText(line,x,h/2+(i-(lines.length-1)/2)*size*1.12));
    return decal(canvas,w,h,position);
  }
  function decal(canvas,w,h,position){
    const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
    // Sharper text when the face is seen at a slant.
    map.anisotropy=renderer.capabilities.getMaxAnisotropy();
    // Labels sit a hair in front of their block face. Pull them forward in depth as well, so the two never flicker through each other.
    const material=new T.MeshBasicMaterial({map,transparent:true,depthWrite:false,toneMapped:false,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-4});
    const mesh=new T.Mesh(new T.PlaneGeometry(w,h),material);
    mesh.position.copy(position);scene.add(mesh);decals.push(mesh);return mesh;
  }
  // Marker on the block's front face (block-local: the face is at z = depth), sized and placed by n.box.
  function placeMark(mark,n,depth){mark.scale.set(n.box.w,n.box.h,1);mark.position.set(n.box.x,n.box.y,depth+.2);}
  const pipes=[],joints=[],tags=[],arrows=[],TAG_DEPTH=5;
  // An arrowhead in 2D (draw.io's startArrow/endArrow, anything but none) is a cone in 3D, tip on the box.
  const coneGeometry=new T.CylinderGeometry(0,1,1,16);
  const hasArrow=v=>!!v&&v!=='none';
  for(const edge of edges){
    const radius=Math.max(2,Number(edge.style.strokeWidth)||1),mat=material(color(edge.style.strokeColor,'#547186'));
    const pts=edge.points.map(p=>point(p.x,p.y,0)),segs=[];
    for(let i=1;i<pts.length;i++){
      const delta=pts[i].clone().sub(pts[i-1]),length=delta.length();if(length<.001)continue;
      const pipe=new T.Mesh(new T.CylinderGeometry(radius,radius,length,10),mat);
      pipes.push(pipe);pipe.scale.set(pipeScale,1,pipeScale);
      pipe.position.copy(pts[i-1]).addScaledVector(delta,.5);
      const dir=delta.clone().normalize();
      pipe.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),dir);scene.add(pipe);
      segs.push({pipe,from:pts[i-1],to:pts[i],dir,length});
      if(i<pts.length-1){const joint=new T.Mesh(new T.SphereGeometry(radius,10,8),mat);joints.push(joint);joint.scale.setScalar(pipeScale);joint.position.copy(pts[i]);scene.add(joint);}
    }
    if(segs.length){
      if(hasArrow(edge.style.endArrow))arrows.push({seg:segs.at(-1),end:true,radius,cone:new T.Mesh(coneGeometry,mat)});
      if(hasArrow(edge.style.startArrow))arrows.push({seg:segs[0],end:false,radius,cone:new T.Mesh(coneGeometry,mat)});
    }
    if(edge.label&&edge.labelPoint)tag(edge,radius);
  }
  // Size each cone to the pipe's current thickness and shorten its pipe so the cone, not the pipe, meets the box.
  function placeArrows(){
    for(const s of new Set(arrows.map(a=>a.seg)))s.cutStart=s.cutEnd=0;
    for(const a of arrows){
      const r=a.radius*pipeScale,len=Math.min(a.seg.length*.35,Math.max(10,r*4.5)),tip=a.end?a.seg.to:a.seg.from;
      const back=a.end?a.seg.dir.clone().negate():a.seg.dir.clone();
      a.cone.scale.set(r*2.1,len,r*2.1);
      a.cone.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),back.clone().negate());
      a.cone.position.copy(tip).addScaledVector(back,len/2);
      if(!a.cone.parent)scene.add(a.cone);
      if(a.end)a.seg.cutEnd=len*.6;else a.seg.cutStart=len*.6;
    }
    for(const s of new Set(arrows.map(a=>a.seg))){
      const keep=Math.max(.001,s.length-s.cutStart-s.cutEnd);
      s.pipe.scale.y=keep/s.length;
      s.pipe.position.copy(s.from).addScaledVector(s.dir,s.cutStart+keep/2);
    }
  }
  placeArrows();
  // A connector's words sit on a small raised tag in front of the pipe, so the pipe never covers them.
  // The tag is sized to its text and moves forward when the pipes are thickened (Shift+wheel).
  function tag(edge,radius){
    const style=edge.style,size=Number(style.fontSize)||12,ctx=document.createElement('canvas').getContext('2d');
    ctx.font=((Number(style.fontStyle)&1)?'bold ':'')+size+'px Arial';
    const words=edge.label.split('\n'),wide=Math.max(...words.map(t=>ctx.measureText(t).width));
    const w=Math.min(260,Math.ceil(wide)+18),rows=Math.max(words.length,Math.ceil(wide/(w-18)));
    const h=Math.ceil(rows*size*1.12+12);
    const fill=color(style.labelBackgroundColor!=='none'&&style.labelBackgroundColor,'#ffffff');
    const block=new T.Mesh(bodyGeometry({w,h,style:{rounded:'1'}},TAG_DEPTH),
      [new T.MeshStandardMaterial({color:fill,roughness:.8}),material(color(style.strokeColor,'#547186'))]);
    // Keep the words readable on the tag: a pale label color on a pale tag switches to dark ink.
    const ink=color(style.fontColor,'#162532'),fontColor=contrast(ctx,ink,fill)<3?(contrast(ctx,'#162532',fill)>=3?'#162532':'#ffffff'):ink;
    const text=label(edge.label,w,h,new T.Vector3(0,0,TAG_DEPTH+.15),{...style,fontColor,align:'center'});
    if(text){scene.remove(text);block.add(text);}
    const p=point(edge.labelPoint.x,edge.labelPoint.y,0);block.position.set(p.x,p.y,0);
    scene.add(block);tags.push({block,radius});placeTag(tags.at(-1));
  }
  function placeTag(t){t.block.position.z=t.radius*pipeScale+1;}
  // A box drawn inside a bigger box (a lane, a group) would share its front face and flicker through it.
  // Each box comes forward a step for every box that contains it, so the inner one always sits in front.
  const STEP=6,inside=(a,b)=>a!==b&&b.w*b.h>a.w*a.h&&a.x>=b.x-.5&&a.y>=b.y-.5&&a.x+a.w<=b.x+b.w+.5&&a.y+a.h<=b.y+b.h+.5;
  const lift=new Map(nodes.map(n=>[n,nodes.filter(o=>inside(n,o)).length*STEP]));
  const maxLift=Math.max(0,...lift.values());
  for(const n of nodes){
    const depth=80,up=lift.get(n);
    const front=new T.MeshStandardMaterial({color:color(n.style.fillColor,'#edf4fa'),roughness:.8});
    const side=material(color(n.style.strokeColor,'#536e80'));
    const mesh=new T.Mesh(bodyGeometry(n,depth),[front,side]);
    mesh.position.copy(point(n.x+n.w/2,n.y+n.h/2,-depth/2+up));
    mesh.rotation.z=-(Number(n.style.rotation)||0)*Math.PI/180;mesh.userData.node=n;
    scene.add(mesh);pickable.push(mesh);items.set(n.id,{mesh,front,depth});
    // The face text keeps clear of an attachment marker at the right edge, as in 2D.
    const room=n.box?.reserve||0;
    const face=label(n.label,Math.max(1,n.w-room),n.h,new T.Vector3(-room/2,0,depth+.15),n.style);
    if(face){scene.remove(face);mesh.add(face);}
    if(n.badge){
      const mark=decal(n.badge,1,1,new T.Vector3());scene.remove(mark);mesh.add(mark);
      items.get(n.id).mark=mark;placeMark(mark,n,depth);
    }
  }
  // One reusable frame: four rails parallel to each local axis.
  const railGeometry=new T.CylinderGeometry(1,1,1,8);
  const railMaterial=new T.MeshStandardMaterial({color:0xff1826,emissive:0xd50816,emissiveIntensity:.85,toneMapped:false});
  const rails=Array.from({length:12},()=>new T.Mesh(railGeometry,railMaterial));
  function outline(item,n){
    for(const rail of rails)rail.removeFromParent();
    if(!item)return;
    const radius=Math.max(.75,Math.min(2.4,Math.min(n.w,n.h)*.021));
    const lengths=[Math.max(1,n.w),Math.max(1,n.h),item.depth];
    // Place the rails outside the node face to keep edge-aligned labels clear.
    const frameLengths=lengths.map(length=>length+2*radius);
    let index=0;
    for(let axis=0;axis<3;axis++){
      const a=(axis+1)%3,b=(axis+2)%3;
      for(const signA of [-1,1])for(const signB of [-1,1]){
        const rail=rails[index++];
        rail.position.set(0,0,item.depth/2);
        rail.position.setComponent(a,rail.position.getComponent(a)+signA*frameLengths[a]/2);
        rail.position.setComponent(b,rail.position.getComponent(b)+signB*frameLengths[b]/2);
        rail.rotation.set(axis===2?Math.PI/2:0,0,axis===0?Math.PI/2:0);
        rail.scale.set(radius,frameLengths[axis]+radius,radius);
        item.mesh.add(rail);
      }
    }
  }
  const ray=new T.Raycaster();let focused=null;
  // The depth range is fitted to the diagram on every frame. A fixed range of 0.1 to 1e8 left too little depth precision
  // to separate a label from the face under it, which showed as washed-out, streaky blocks at some angles.
  // The diagram fills width x height around the origin, and blocks reach 80 deep behind it (frames and labels a little in front).
  const center=new T.Vector3(0,0,-40),reach=Math.max(50,Math.hypot(width,height,120+maxLift)/2)*1.1;
  function fitDepth(){
    const distance=camera.position.distanceTo(center);
    camera.near=Math.max(1,distance-reach,distance/2000);camera.far=distance+reach+1;camera.updateProjectionMatrix();
  }
  function render(){fitDepth();renderer.render(scene,camera);}
  function resize(){const w=host.clientWidth,h=host.clientHeight;if(!w||!h)return;
    camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h);render();}
  function fit(){const span=Math.max(height,width/camera.aspect,50);controls.target.set(0,0,0);
    camera.position.set(.20,-.40,1).normalize().multiplyScalar(span*1.55);controls.update();render();}
  function focus(n,frame=false){
    outline(n&&items.get(n.id),n);
    focused=n?.id||null;
    if(!n){render();return;}
    const item=items.get(n.id),target=item.mesh.position.clone();target.z+=item.depth/2;
    const offset=camera.position.clone().sub(controls.target);
    if(frame)offset.setLength(Math.max(n.h,n.w/camera.aspect,30)*2.8);
    controls.target.copy(target);camera.position.copy(target).add(offset);controls.update();render();
  }
  function pick(x,y){const r=renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2(2*(x-r.left)/r.width-1,1-2*(y-r.top)/r.height),camera);
    return ray.intersectObjects(pickable,false)[0]?.object.userData.node;}
  function zoom(f){camera.position.sub(controls.target).multiplyScalar(f).add(controls.target);controls.update();render();}
  function adjustPipes(event){
    if(!event.shiftKey)return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const delta=event.deltaY||event.deltaX;
    const sensitivity=event.deltaMode===1?.035:event.deltaMode===2?1:.002;
    pipeScale=Math.max(.25,Math.min(8,pipeScale*Math.exp(-delta*sensitivity)));
    for(const pipe of pipes)pipe.scale.set(pipeScale,1,pipeScale);
    for(const joint of joints)joint.scale.setScalar(pipeScale);
    for(const t of tags)placeTag(t);
    placeArrows();
    render();
  }
  renderer.domElement.addEventListener('wheel',adjustPipes,{capture:true,passive:false});
  controls.addEventListener('change',render);resize();fit();
  return {refreshBadge(n){
    const item=items.get(n.id);if(!item)return;
    if(!n.badge){if(item.mark)item.mark.visible=false;render();return;}
    if(!item.mark){item.mark=decal(n.badge,1,1,new T.Vector3());scene.remove(item.mark);item.mesh.add(item.mark);}
    item.mark.visible=true;placeMark(item.mark,n,item.depth);
    item.mark.material.map.dispose();item.mark.material.map=new T.CanvasTexture(n.badge);
    item.mark.material.map.colorSpace=T.SRGBColorSpace;item.mark.material.map.anisotropy=renderer.capabilities.getMaxAnisotropy();
    item.mark.material.needsUpdate=true;render();
  },resize,fit,zoom,pick,focus,status:()=>({orbitNode:focused,solids:items.size,connectors:edges.length}),
    dispose(){renderer.domElement.removeEventListener('wheel',adjustPipes,true);outline(null);for(const m of decals){m.material.map.dispose();m.material.dispose();}railGeometry.dispose();railMaterial.dispose();controls.dispose();scene.traverse(o=>o.geometry?.dispose());for(const v of materials.values())v.dispose();
      for(const v of items.values())v.front.dispose();renderer.dispose();renderer.forceContextLoss();host.replaceChildren();}};
}