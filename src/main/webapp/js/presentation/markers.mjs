const clipPath = new Path2D('M8 16l7-7a2 2 0 0 1 3 3l-8 8a4 4 0 0 1-6-6l9-9a6 6 0 0 1 9 8l-9 9');
export function badge(){
  const canvas=document.createElement('canvas');canvas.width=canvas.height=96;
  const ctx=canvas.getContext('2d');ctx.scale(4,4);
  ctx.fillStyle='#fff';ctx.fillRect(0,0,24,24);
  ctx.strokeStyle='#21465c';ctx.lineWidth=1.8;ctx.lineCap='round';ctx.stroke(clipPath);
  return canvas;
}
export function canPreview(f){return /^(image\/(png|jpeg|webp|gif)|application\/pdf|video\/mp4)$/i.test(f.type);}
export async function thumbnail(f){
  const canvas=document.createElement('canvas');
  if(f.type==='application/pdf'){
    const pdfjs=await import('./pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc=new URL('./pdf.worker.min.mjs',import.meta.url).href;
    const task=pdfjs.getDocument({data:Uint8Array.from(atob(f.data.split(',')[1]),c=>c.charCodeAt(0)),isEvalSupported:false});
    try{
      const page=await (await task.promise).getPage(1),base=page.getViewport({scale:1});
      const viewport=page.getViewport({scale:160/Math.max(base.width,base.height)});
      canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
    }finally{await task.destroy();}
  }else{
    const video=f.type==='video/mp4',media=document.createElement(video?'video':'img');
    try{
      await new Promise((resolve,reject)=>{media[video?'onloadeddata':'onload']=resolve;media.onerror=()=>reject(Error('Preview unavailable'));media.src=f.data;});
      const w=video?media.videoWidth:media.naturalWidth,h=video?media.videoHeight:media.naturalHeight;
      const scale=Math.min(1,160/Math.max(w,h));
      canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
      canvas.getContext('2d').drawImage(media,0,0,canvas.width,canvas.height);
    }finally{media.removeAttribute('src');if(video)media.load();}
  }
  return canvas;
}
