const api = 'https://www.googleapis.com/drive/v3/files';
const upload = 'https://www.googleapis.com/upload/drive/v3/files';
const query = "trashed = false and appProperties has { key='clfDiagram' and value='1' }";

export function driveClient(request = fetch) {
  async function session(route, method = 'GET') {
    const response = await request('/api/google/' + route, {method});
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
    const params = new URLSearchParams({q: query, orderBy:'modifiedTime desc', fields:'nextPageToken,files(id,name)',pageSize:'100'});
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

  async function open(id) {
    const headers = await authorized();
    const response = await request(api + '/' + encodeURIComponent(id) + '?alt=media', {headers});
    if (!response.ok) throw Error('Could not open the selected Drive diagram.');
    return response.text();
  }

  async function save(name, xml, id) {
    const headers = await authorized();
    const boundary = 'clf-' + crypto.randomUUID();
    const metadata = {name, mimeType:'application/xml', appProperties:{clfDiagram:'1'}};
    const body = new Blob(['--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',JSON.stringify(metadata),'\r\n--'+boundary+'\r\nContent-Type: application/xml\r\n\r\n',xml,'\r\n--'+boundary+'--\r\n']);
    if (id) {
      const info = await request(api+'/'+encodeURIComponent(id)+'?fields=trashed', {headers});
      if (info.status === 404 || (info.ok && (await info.json()).trashed)) id = null;
      else if (!info.ok) throw Error('Could not verify the existing Drive file.');
    }
    const options = {headers:{...headers,'Content-Type':'multipart/related; boundary='+boundary},body};
    const params = '?uploadType=multipart&keepRevisionForever=true&fields=id,name';
    let response = await request(upload+(id?'/'+encodeURIComponent(id):'')+params,{...options,method:id?'PATCH':'POST'});
    if (id && response.status===404) response=await request(upload+params,{...options,method:'POST'});
    if (!response.ok) throw Error('Drive save failed ('+response.status+'). Earlier revisions are retained. If the revision limit is reached, save with a new name.');
    return response.json();
  }

  return {status:()=>session('status'),disconnect:()=>session('logout','POST'),list,open,save};
}
