import * as T from './three.mjs';

let pipeScale=1;

function color(value,fallback){return value&&CSS.supports('color',value)?value:fallback;}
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

export function makeCamera(host,width,height,nodes,edges){
  const renderer=new T.WebGLRenderer({antialias:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.setClearColor(0xe4edf2);
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(45,1,.1,1e8);
  const labels=new T.CSS3DRenderer(),labelScene=new T.Scene();
  labels.domElement.style.cssText='position:absolute;inset:0;pointer-events:none;overflow:hidden';
  host.append(renderer.domElement,labels.domElement);
  const controls=new T.OrbitControls(camera,renderer.domElement);
  scene.add(new T.HemisphereLight(0xffffff,0x738797,1.65));
  const sun=new T.DirectionalLight(0xffffff,2.1);sun.position.set(-2,4,6);scene.add(sun);
  const point=(x,y,z)=>new T.Vector3(x-width/2,height/2-y,z);
  const pickable=[],items=new Map(),materials=new Map();
  function material(c){if(!materials.has(c))materials.set(c,new T.MeshStandardMaterial({color:c,roughness:.7}));return materials.get(c);}
  function label(text,w,h,position,style={}){
    if(!text)return;
    const e=document.createElement('div');e.textContent=text;
    e.style.cssText='box-sizing:border-box;display:grid;align-content:center;white-space:pre-wrap;overflow:hidden;overflow-wrap:anywhere;padding:3px;pointer-events:none;font-family:Arial,sans-serif;line-height:1.12;';
    Object.assign(e.style,{width:w+'px',height:h+'px',fontSize:(Number(style.fontSize)||12)+'px',color:color(style.fontColor,'#162532'),textAlign:style.align||'center',fontWeight:Number(style.fontStyle)&1?'bold':'normal'});
    const obj=new T.CSS3DObject(e);e.style.pointerEvents='none';obj.position.copy(position);labelScene.add(obj);
  }
  const pipes=[],joints=[];
  for(const edge of edges){
    const radius=Math.max(2,Number(edge.style.strokeWidth)||1),mat=material(color(edge.style.strokeColor,'#547186'));
    const pts=edge.points.map(p=>point(p.x,p.y,0));
    for(let i=1;i<pts.length;i++){
      const delta=pts[i].clone().sub(pts[i-1]),length=delta.length();if(length<.001)continue;
      const pipe=new T.Mesh(new T.CylinderGeometry(radius,radius,length,10),mat);
      pipes.push(pipe);pipe.scale.set(pipeScale,1,pipeScale);
      pipe.position.copy(pts[i-1]).addScaledVector(delta,.5);
      pipe.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),delta.normalize());scene.add(pipe);
      if(i<pts.length-1){const joint=new T.Mesh(new T.SphereGeometry(radius,10,8),mat);joints.push(joint);joint.scale.setScalar(pipeScale);joint.position.copy(pts[i]);scene.add(joint);}
    }
    if(edge.label&&edge.labelPoint)label(edge.label,160,36,point(edge.labelPoint.x,edge.labelPoint.y,4),edge.style);
  }
  for(const n of nodes){
    const depth=4*Math.max(6,Math.min(28,Math.min(n.w,n.h)*.22));
    const front=new T.MeshStandardMaterial({color:color(n.style.fillColor,'#edf4fa'),roughness:.8});
    const side=material(color(n.style.strokeColor,'#536e80'));
    const mesh=new T.Mesh(bodyGeometry(n,depth),[front,side]);
    mesh.position.copy(point(n.x+n.w/2,n.y+n.h/2,-depth/2));
    mesh.rotation.z=-(Number(n.style.rotation)||0)*Math.PI/180;mesh.userData.node=n;
    scene.add(mesh);pickable.push(mesh);items.set(n.id,{mesh,front,depth});
    label(n.label,n.w,n.h,point(n.x+n.w/2,n.y+n.h/2,depth/2+.15),n.style);
    if(n.label)labelScene.children.at(-1).rotation.z=mesh.rotation.z;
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
  function render(){renderer.render(scene,camera);labels.render(labelScene,camera);}
  function resize(){const w=host.clientWidth,h=host.clientHeight;if(!w||!h)return;
    camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h);labels.setSize(w,h);render();}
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
    render();
  }
  renderer.domElement.addEventListener('wheel',adjustPipes,{capture:true,passive:false});
  controls.addEventListener('change',render);resize();fit();
  return {resize,fit,zoom,pick,focus,status:()=>({orbitNode:focused,solids:items.size,connectors:edges.length}),
    dispose(){renderer.domElement.removeEventListener('wheel',adjustPipes,true);outline(null);railGeometry.dispose();railMaterial.dispose();controls.dispose();scene.traverse(o=>o.geometry?.dispose());for(const v of materials.values())v.dispose();
      for(const v of items.values())v.front.dispose();renderer.dispose();renderer.forceContextLoss();host.replaceChildren();}};
}