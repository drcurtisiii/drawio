// Local preview only: serves the web app and stands in for /api/google/* with made-up answers. No Google, no secrets.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(process.argv[2]), port = Number(process.argv[3] || 8912);
const types = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.json':'application/json','.xml':'application/xml','.txt':'text/plain','.gif':'image/gif','.woff2':'font/woff2'};
const sample = '<mxfile host="preview"><diagram id="p1" name="Page-1"><mxGraphModel dx="800" dy="600" grid="1" gridSize="10"><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="a" value="Shared box A" style="rounded=1;whiteSpace=wrap;html=0;" vertex="1" parent="1"><mxGeometry x="120" y="120" width="160" height="60" as="geometry"/></mxCell><mxCell id="b" value="Shared box B" style="rounded=1;whiteSpace=wrap;html=0;" vertex="1" parent="1"><mxGeometry x="400" y="120" width="160" height="60" as="geometry"/></mxCell><mxCell id="e" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>';
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const json = (status, value) => { res.writeHead(status, {'Content-Type':'application/json','Cache-Control':'no-store'}); res.end(JSON.stringify(value)); };
  if (url.pathname.startsWith('/api/google/')) {
    const route = url.pathname.slice('/api/google/'.length);
    if (route === 'status') return json(200, {configured:true, missing:[], connected:true, email:'preview@example.com', sharing:true});
    if (route.startsWith('shared/')) {
      if (!req.headers['x-clf-share'] || route.endsWith('GONE0000000')) return json(route.endsWith('GONE0000000') ? 404 : 403, {error: route.endsWith('GONE0000000') ? 'This diagram is no longer shared. The person who shared it may have deleted it or turned sharing off.' : 'This link does not open that file.'});
      res.writeHead(200, {'Content-Type':'application/xml','Cache-Control':'no-store'}); return res.end(sample);
    }
    return json(401, {error:'Preview server: no Google here.'});
  }
  if (url.pathname.startsWith('/api/')) return json(404, {error:'Not in the preview.'});
  let file = path.join(root, decodeURIComponent(url.pathname)); if (url.pathname.endsWith('/')) file = path.join(file, 'index.html');
  if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, {'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control':'no-store'}); res.end(data);
  });
}).listen(port, '127.0.0.1', () => console.log('preview on', port));
