// The browser talks to the person's own Google Drive directly. The Worker only hands out a short-lived access token
// (/api/google/token) and signs share links; diagram files never pass through it, except a shared one read by a link visitor.
const api = 'https://www.googleapis.com/drive/v3/files';
const upload = 'https://www.googleapis.com/upload/drive/v3/files';
const query = "trashed = false and appProperties has { key='clfDiagram' and value='1' }";
const folderType = 'application/vnd.google-apps.folder';
const PIECE = 8 * 1024 * 1024; // a multiple of 256 KiB, as Drive requires for every piece but the last
import {readText} from './clf-progress.mjs';
const quote = text => "'" + String(text).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";

/** The Drive file id a share link names, read from the link token without trusting it (the Worker checks the signature). */
export function sharedFileId(token) {
  try {
    const payload = String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const id = JSON.parse(atob(payload)).f[0];
    return /^[A-Za-z0-9_-]{10,200}$/.test(id) ? id : null;
  } catch { return null; }
}

export function driveClient(request = (...a) => fetch(...a), {piece = PIECE} = {}) {
  async function session(route, method = 'GET', body) {
    const response = await request('/api/google/' + route, body === undefined ? {method} : {method, headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
    const data = await response.json();
    if (!response.ok) throw Error(data.error || 'Google Drive connection failed.');
    return data;
  }

  async function authorized() {
    const {accessToken} = await session('token', 'POST');
    return {Authorization: 'Bearer ' + accessToken};
  }

  async function list() {
    const headers = await authorized();
    const params = new URLSearchParams({q: query, orderBy:'modifiedTime desc', fields:'nextPageToken,files(id,name,size)',pageSize:'100'});
    const items = [];
    let more;
    do {
      if (more) params.set('pageToken', more);
      const response = await request(api + '?' + params, {headers});
      if (!response.ok) throw Error('Could not list Drive diagrams.');
      const page = await response.json();
      items.push(...page.files);
      more = page.nextPageToken;
    } while (more);
    return items;
  }

  async function open(id, onProgress, size) {
    const headers = await authorized();
    const response = await request(api + '/' + encodeURIComponent(id) + '?alt=media', {headers});
    if (!response.ok) throw Error('Could not open the selected Drive diagram.');
    return readText(response, onProgress, size);
  }

  // The app's own folder in the person's Drive ("CLF Diagrams"), and a folder inside it. Found by name, made when missing.
  // With the drive.file scope the app sees only folders it made itself.
  const folders = new Map();
  async function folder(headers, name, parent = 'root') {
    const key = parent + '/' + name;
    if (folders.has(key)) return folders.get(key);
    const q = 'name = ' + quote(name) + " and mimeType = '" + folderType + "' and trashed = false and " + quote(parent) + ' in parents';
    const found = await request(api + '?' + new URLSearchParams({q, fields:'files(id)', pageSize:'1'}), {headers});
    if (!found.ok) throw Error('Could not look in your Google Drive (' + found.status + ').');
    let id = (await found.json()).files?.[0]?.id;
    if (!id) {
      const made = await request(api + '?fields=id', {method:'POST', headers:{...headers, 'Content-Type':'application/json'}, body:JSON.stringify({name, mimeType:folderType, parents:[parent]})});
      if (!made.ok) throw Error('Could not make the ' + name + ' folder in your Google Drive (' + made.status + ').');
      id = (await made.json()).id;
    }
    folders.set(key, id);
    return id;
  }
  const appFolder = headers => folder(headers, 'CLF Diagrams');

  // One upload in pieces (Drive's resumable upload), so a diagram carrying large exhibits never has to fit in one request.
  async function send(headers, metadata, xml, id, onProgress) {
    const body = xml instanceof Blob ? xml : new Blob([xml], {type:'application/xml'});
    const total = body.size;
    // With a progress display, use smaller pieces (about 20 per file, at least 256 KiB) so the percentage moves smoothly.
    const step = onProgress ? Math.min(piece, Math.max(262144, Math.ceil(total / 20 / 262144) * 262144)) : piece;
    const params = '?uploadType=resumable&keepRevisionForever=true&fields=id,name';
    const start = await request(upload + (id ? '/' + encodeURIComponent(id) : '') + params, {method: id ? 'PATCH' : 'POST',
      headers:{...headers, 'Content-Type':'application/json; charset=UTF-8', 'X-Upload-Content-Type':'application/xml', 'X-Upload-Content-Length':String(total)},
      body:JSON.stringify(metadata)});
    if (!start.ok) return start;
    const target = start.headers.get('Location');
    if (!target) throw Error('Google Drive did not start the upload.');
    let offset = 0;
    for (;;) {
      const end = Math.min(total, offset + step);
      const response = await request(target, {method:'PUT', headers:{'Content-Range': total ? 'bytes ' + offset + '-' + (end - 1) + '/' + total : 'bytes */0'}, body: body.slice(offset, end)});
      if (response.status !== 308) { onProgress?.(1); return response; }
      const range = response.headers.get('Range');
      offset = range ? Number(range.split('-')[1]) + 1 : end;
      onProgress?.(total ? offset / total : 1);
    }
  }

  async function save(name, xml, id, onProgress) {
    const headers = await authorized();
    if (id) {
      const info = await request(api+'/'+encodeURIComponent(id)+'?fields=trashed', {headers});
      if (info.status === 404 || (info.ok && (await info.json()).trashed)) id = null;
      else if (!info.ok) throw Error('Could not verify the existing Drive file.');
    }
    const fresh = async () => send(headers, {name, mimeType:'application/xml', appProperties:{clfDiagram:'1'}, parents:[await appFolder(headers)]}, xml, undefined, onProgress);
    let response = id ? await send(headers, {name}, xml, id, onProgress) : await fresh();
    if (id && response.status === 404) response = await fresh();
    if (!response.ok) throw Error('Drive save failed ('+response.status+'). Earlier revisions are retained. If the revision limit is reached, save with a new name.');
    return response.json();
  }

  // Sharing puts a copy in "CLF Diagrams/Shared" in the sharer's own Drive, lets anyone with the link read that one copy,
  // and asks the Worker to sign a link naming it. The copy is not listed among the person's diagrams.
  async function share(name, xml, id, onProgress) {
    const headers = await authorized();
    if (id) {
      const info = await request(api+'/'+encodeURIComponent(id)+'?fields=trashed', {headers});
      if (!info.ok || (await info.json()).trashed) id = null;
    }
    const response = id ? await send(headers, {name}, xml, id, onProgress)
      : await send(headers, {name, mimeType:'application/xml', appProperties:{clfShared:'1'}, parents:[await folder(headers, 'Shared', await appFolder(headers))]}, xml, undefined, onProgress);
    if (!response.ok) throw Error('Could not put the shared copy in your Google Drive ('+response.status+').');
    const file = await response.json();
    const allowed = await request(api+'/'+encodeURIComponent(file.id)+'/permissions?fields=id', {method:'POST', headers:{...headers, 'Content-Type':'application/json'}, body:JSON.stringify({role:'reader', type:'anyone'})});
    if (!allowed.ok) throw Error('Google would not share the copy by link ('+allowed.status+'). Your Google account may not allow link sharing.');
    const signed = await session('share-token', 'POST', {id:file.id});
    return {id:file.id, name:file.name, token:signed.token, expiresAt:signed.expiresAt};
  }

  /** Stops a share: the copy is no longer readable by link and goes to the Drive trash. */
  async function unshare(id) {
    const headers = await authorized();
    const base = api+'/'+encodeURIComponent(id);
    const closed = await request(base+'/permissions/anyoneWithLink', {method:'DELETE', headers});
    if (!closed.ok && closed.status !== 404) throw Error('Could not stop sharing ('+closed.status+').');
    await request(base, {method:'PATCH', headers:{...headers, 'Content-Type':'application/json'}, body:JSON.stringify({trashed:true})});
  }

  /** Reads a diagram shared by link. Needs no sign-in: the Worker passes the one file the link names straight through. */
  async function openShared(token, onProgress) {
    const id = sharedFileId(token);
    if (!id) throw Error('This share link is not complete. Ask for it again.');
    const response = await request('/api/google/shared/' + id, {headers:{'x-clf-share':token}});
    if (!response.ok) throw Error((await response.json().catch(() => ({}))).error || 'This shared diagram could not be opened.');
    return readText(response, onProgress);
  }

  return {status:()=>session('status'),disconnect:()=>session('logout','POST'),list,open,save,share,unshare,openShared};
}
