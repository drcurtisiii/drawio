import * as T from './three.mjs';

export async function makeCamera(host, svg, width, height) {
  const renderer = new T.WebGLRenderer({antialias:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));
  renderer.setClearColor(0xe7edf1);
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(45,1,.01,1e8);
  const material = new T.MeshBasicMaterial({color:0xffffff,side:T.DoubleSide});
  const plane = new T.Mesh(new T.PlaneGeometry(width,height),material);
  scene.add(plane);
  // Render vector paths on the WebGL plane. Keep rich SVG/HTML typography at
  // full resolution in a second pass using the very same perspective camera.
  const paths = svg.cloneNode(true);
  paths.querySelectorAll('foreignObject, switch, text, image').forEach(el=>el.remove());
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(paths)],{type:'image/svg+xml'}));
  const img = new Image();
  let texture;
  try {
    img.src=url;
    await img.decode();
    texture=new T.Texture(img);
    texture.colorSpace=T.SRGBColorSpace;
    texture.needsUpdate=true;
    material.map=texture;
  } finally {URL.revokeObjectURL(url);}
  const labels = new T.CSS3DRenderer(), overlayScene = new T.Scene();
  const detail = svg.cloneNode(true);
  // Preserve complete stacking order, including opaque shapes in front of labels.
  const wrapper=document.createElement('div');
  wrapper.style.cssText='pointer-events:none;background:transparent;width:'+width+'px;height:'+height+'px';
  wrapper.append(detail);
  overlayScene.add(new T.CSS3DObject(wrapper));
  labels.domElement.style.cssText='position:absolute;inset:0;pointer-events:none;overflow:hidden';
  wrapper.style.pointerEvents='none';
  host.append(renderer.domElement,labels.domElement);
  const controls=new T.OrbitControls(camera,renderer.domElement);
  controls.maxPolarAngle=Math.PI;
  const ray=new T.Raycaster();
  function render(){renderer.render(scene,camera);labels.render(overlayScene,camera);}
  function resize(){const w=host.clientWidth,h=host.clientHeight;if(!w||!h)return;
    camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h);labels.setSize(w,h);render();}
  function fit(){controls.target.set(0,0,0);camera.position.set(0,0,1.1*Math.max(height,width/camera.aspect)/(2*Math.tan(Math.PI/8)));controls.update();render();}
  function zoom(f){camera.position.sub(controls.target).multiplyScalar(f).add(controls.target);controls.update();render();}
  function pick(x,y){const r=renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2(2*(x-r.left)/r.width-1,1-2*(y-r.top)/r.height),camera);
    const hit=ray.intersectObject(plane)[0];return hit && [hit.uv.x*width,(1-hit.uv.y)*height];}
  controls.addEventListener('change',render);resize();fit();
  return {resize,fit,zoom,pick,dispose(){controls.dispose();plane.geometry.dispose();material.dispose();texture?.dispose();renderer.dispose();renderer.forceContextLoss();host.replaceChildren();}};
}