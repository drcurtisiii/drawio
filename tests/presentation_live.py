"""Run against a deployment using a disposable Chromium context and diagram."""
import sys
from pathlib import Path
from base64 import b64decode
from playwright.sync_api import sync_playwright

base = sys.argv[1].rstrip('/')
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(args=['--enable-unsafe-swiftshader'])
    page = browser.new_page(viewport={'width': 1200, 'height': 800})
    page.on('pageerror', lambda error: print('Page error:', error, flush=True))
    # Capture the actual editor instance at its existing initialization hook.
    def capture(route):
        response = route.fetch()
        source = response.text()
        assert 'module.attach(ui)' in source
        route.fulfill(response=response, body=source.replace('module.attach(ui)', 'module.attach(ui); window.testEditor=ui'))
    page.route('**/js/bootstrap.js*', capture)
    page.goto(base + '/?mode=device&splash=0', wait_until='domcontentloaded', timeout=90000)
    page.wait_for_function('window.testEditor && testEditor.getCurrentFile()', timeout=90000)
    page.wait_for_timeout(1200)
    page.evaluate("""() => {
      const g=testEditor.editor.graph, parent=g.getDefaultParent();
      const a=g.insertVertex(parent,'fixture-a','Evidence node',50,75,260,110);  // tall enough for a standard thumbnail, so presenting must not move anything
      const b=g.insertVertex(parent,'fixture-b','Empty node',440,280,100,60);
      const edge=g.insertEdge(parent,'fixture-edge','Connector',a,b);
      const geom=edge.geometry.clone();geom.points=[new mxPoint(300,90),new mxPoint(300,310)];g.model.setGeometry(edge,geom);
      g.setSelectionCell(a);
    }""")
    def btn(n): return page.get_by_role('button', name=n, exact=True)
    def workspace(n):
        btn('Workspace').click()
        btn(n).click()
    workspace('Attach or manage node exhibits')
    page.wait_for_timeout(250)

    page.locator('dialog[open] input[type=file]').set_input_files([
        {'name':'First.txt','mimeType':'text/plain','buffer':b'First exhibit'},
        {'name':'Second.png','mimeType':'image/png','buffer':b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2ioAAAAASUVORK5CYII=')}])
    page.locator('dialog[open]').get_by_text('Second.png',exact=False).first.wait_for()
    btn('Use as thumbnail').click()
    btn('Done').click()
    geom = """() => ['fixture-a','fixture-b','fixture-edge'].map(id=>JSON.stringify(testEditor.editor.graph.model.getCell(id).geometry))"""
    before = page.evaluate(geom)
    if len(sys.argv)>2:
        Path(sys.argv[2]).write_text(page.evaluate('testEditor.getFileData(true,false,false,null,true,false,null,null,null,true)'),encoding='utf-8')
    workspace('Present diagram')
    renderer=page.get_by_label('Diagram renderer')
    layout=page.get_by_label('Exhibit layout')
    node=page.get_by_label('Diagram node',exact=True)
    exhibit=page.get_by_label('Exhibit',exact=True)
    def verify():
        assert node.input_value()=='fixture-a'
        assert exhibit.input_value()=='1'
        assert page.get_by_role('img',name='Second.png').is_visible()
    btn('Open exhibit').click()
    exhibit.select_option('1')
    verify()
    btn('Close exhibit').click()
    def double_node(mode):
        if mode=='2D':
            page.locator('.projection svg').get_by_text('Evidence node',exact=True).first.dblclick(force=True)
        else:
            box=page.locator('.stage').bounding_box()
            page.mouse.dblclick(box['x']+box['width']/2,box['y']+box['height']/2)
    for mode in ['2D','3D']:
        renderer.select_option(mode)
        if mode=='3D':
            page.locator('.projection canvas').wait_for(timeout=30000)
            assert page.locator('canvas').last.evaluate("(c)=>!!c.getContext('webgl2')")
            stage=page.locator('.stage').bounding_box()
            x,y=stage['x']+20,stage['y']+20
            def transform(): return page.locator('.projection canvas').screenshot()
            orig=transform()
            for key in ['left','right']:
                page.mouse.move(x,y);page.mouse.down(button=key);page.mouse.move(x+70,y+40,steps=6);page.mouse.up(button=key)
                assert transform()!=orig
                orig=transform()
            page.mouse.wheel(0,100);page.wait_for_timeout(150);assert transform()!=orig
            btn('Fit').click()
            node.select_option('fixture-a')
        page.evaluate("""async()=>{
          const run=(action,input)=>DiagramAgent.execute({action,input});
          const revision=(await run('diagram-status')).revision;
          const nodeId='fixture-a';
          const cleared=await run('set-node-thumbnail',{revision,nodeId,filename:null});
          const marker=document.querySelector('svg image[aria-label="2 attached exhibits"]');
          const small=Number(marker.getAttribute('width'));
          for(const invalid of [{revision,filename:'Second.png'},{revision:cleared.revision,filename:'First.txt'}]){
            let rejected=false;
            try{await run('set-node-thumbnail',{nodeId,...invalid});}catch{rejected=true;}
            if(!rejected)throw Error('Invalid thumbnail edit accepted');
          }
          await run('set-node-thumbnail',{revision:cleared.revision,nodeId,filename:'Second.png'});
          if(Number(marker.getAttribute('width'))<=small)throw Error('Marker size did not update');
          const g=testEditor.editor.graph,files=JSON.parse(g.getAttributeForCell(g.model.getCell(nodeId),'clfExhibits','[]'));
          if(files[0].preview||!files[1].preview)throw Error('Wrong preview flag');
        }""")
        double_node(mode)
        assert page.locator('.exhibit-dialog').is_visible()
        verify()
        btn('Close exhibit').click()
        layout.select_option('Split')
        double_node(mode)
        assert not page.locator('.exhibit-dialog').is_visible()
        verify()
        divider=page.get_by_role('separator')
        for target in [840,360,0,1199]:
            box=divider.bounding_box()
            page.mouse.move(box['x']+6,300);page.mouse.down();page.mouse.move(target,340,steps=8);page.mouse.up()
            print(target,box,page.locator('.stage').bounding_box(),divider.get_attribute('aria-valuenow'),flush=True)
            expected=max(15,min(85,target/12))*12-6
            page.wait_for_function('(w)=>Math.abs(document.querySelector(".clf-present .stage").clientWidth-w)<3',arg=expected,timeout=3000)
            verify()
        divider.focus();page.keyboard.press('ArrowLeft');verify()
        layout.select_option('Regular');btn('Open exhibit').click();verify();btn('Close exhibit').click()
        print(mode,'regular and split verified',flush=True)
    renderer.select_option('2D');layout.select_option('Split')
    node.select_option('fixture-b');assert page.get_by_text('No exhibits attached.').is_visible()
    assert not page.get_by_role('img',name='Second.png').is_visible()
    btn('Exit presentation').click()
    assert before==page.evaluate(geom)
    print('Original node coordinates and both connector bends verified at',base)
    browser.close()
