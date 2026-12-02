// Build maximal forward runs, exhausting one weakly connected component
// before the next. Shared descendants and cycles are visited only once.
export function planRoutes(nodes,edges){
  const order=(a,b)=>a.y-b.y||a.x-b.x||String(a.id).localeCompare(String(b.id));
  const sorted=[...nodes].sort(order);
  const byId=new Map(sorted.map(n=>[n.id,n]));
  const out=new Map(),neighbors=new Map(),incoming=new Set();
  for(const n of sorted){out.set(n.id,[]);neighbors.set(n.id,[]);}
  for(const {source,target} of edges){
    if(!byId.has(source)||!byId.has(target))continue;
    out.get(source).push(byId.get(target));incoming.add(target);
    neighbors.get(source).push(target);neighbors.get(target).push(source);
  }
  for(const children of out.values())children.sort(order);
  const grouped=new Set(),visited=new Set(),routes=[];
  let tree=0;
  for(const seed of sorted){
    if(grouped.has(seed.id))continue;
    const component=[],stack=[seed.id];grouped.add(seed.id);
    while(stack.length){
      const id=stack.pop();component.push(byId.get(id));
      for(const other of neighbors.get(id))if(!grouped.has(other)){grouped.add(other);stack.push(other);}
    }
    component.sort(order);tree++;
    let branch=0;
    for(const root of [...component.filter(n=>!incoming.has(n.id)),...component]){
      const pending=[root];
      while(pending.length){
        let n=pending.pop();if(visited.has(n.id))continue;
        const route={tree,branch:++branch,nodes:[]};routes.push(route);
        while(n&&!visited.has(n.id)){
          visited.add(n.id);route.nodes.push(n);
          const children=out.get(n.id).filter(child=>!visited.has(child.id));
          for(let i=children.length-1;i>0;i--)pending.push(children[i]);
          n=children[0];
        }
      }
    }
  }
  return routes;
}