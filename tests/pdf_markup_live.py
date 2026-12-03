"""Exercise legacy PDF markup and whole-file serialization in a disposable Chromium editor."""
import base64
import sys
from pathlib import Path

import fitz
from playwright.sync_api import sync_playwright


def exercise(page, base):
    def capture(route):
        response = route.fetch()
        source = response.text().replace('module.attach(ui)', 'module.attach(ui);window.testEditor=ui')
        route.fulfill(response=response, body=source)
    page.route('**/js/bootstrap.js*', capture)
    page.goto(base + '/?mode=device&splash=0')
    page.wait_for_function('window.testEditor && testEditor.getCurrentFile()')
    pdf = fitz.open()
    for text in ('First page', 'Second page'):
        pdf.new_page().insert_text((30, 60), text)
    data = 'data:application/pdf;base64,' + base64.b64encode(pdf.tobytes()).decode()
    page.evaluate("""data=>{
      const g=testEditor.editor.graph,a=g.insertVertex(g.getDefaultParent(),'a','Evidence',40,40,120,55);
      const f={name:'Opinion.pdf',type:'application/pdf',data};
      g.setAttributeForCell(a,'clfExhibits',JSON.stringify([f,f]));g.setSelectionCell(a);
    }""", data)

    def btn(name):
        return page.get_by_role('button', name=name, exact=True)
    def state():
        return page.evaluate("""()=>{
          const g=testEditor.editor.graph,c=g.model.getCell('a');
          return ['clfExhibits','clfExhibitAnnotations'].map(k=>JSON.parse(g.getAttributeForCell(c,k,'[]')));
        }""")
    def present(node='a', exhibit='1'):
        btn('Workspace').click()
        btn('Present diagram').click()
        btn('2D (S)').click()
        page.get_by_label('Diagram node', exact=True).select_option(node)
        page.get_by_label('Exhibit', exact=True).select_option(exhibit)
    present()
    btn('Mark up PDF').click()
    btn('Next page').click()
    ink = page.locator('.pdf-ink')
    ink.wait_for()
    assert all('id' not in f for f in state()[0])
    btn('Pen').click()
    rect = ink.bounding_box()
    x, y = rect['x'] + 50, rect['y'] + 80
    page.mouse.move(x, y); page.mouse.down()
    page.mouse.move(x+40, y+25, steps=5); page.mouse.up()
    files, marks = state()
    assert len(marks)==1 and marks[0]['page']==2 and marks[0]['attachmentId']==files[1]['id']
    assert files[0]['id']!=files[1]['id'] and all(f['data']==data for f in files)
    btn('Clear page').click()
    assert not state()[1]
    page.evaluate('testEditor.editor.undoManager.undo()')
    assert state()[1]==marks
    btn('Exit presentation').click()
    page.evaluate("""()=>{
      const xml=testEditor.getFileData(true,false,false,null,true,false,null,null,null,true);
      testEditor.fileLoaded(new LocalFile(testEditor,xml,'Markup test.drawio'));
    }""")
    present()
    btn('Next page').click(); ink.wait_for()
    assert state()==[files, marks]
    assert ink.evaluate("(c)=>c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===3&&v>0)")
    if len(sys.argv)>2:
        folder=Path(sys.argv[2])
        page.screenshot(path=folder/'Marked PDF light.png')
        btn('Exit presentation').click()
        page.get_by_text('Extras',exact=True).click()
        page.get_by_text('Appearance',exact=True).hover()
        page.get_by_text('Dark',exact=True).click()
        present();btn('Next page').click();ink.wait_for()
        page.screenshot(path=folder/'Marked PDF dark.png')
    btn('Exit presentation').click()
    clone_id=page.evaluate("""()=>{
      const g=testEditor.editor.graph,c=g.model.getCell('a');
      const copy=g.moveCells([c],200,50,true)[0];
      const exhibits=JSON.parse(g.getAttributeForCell(copy,'clfExhibits','[]')).reverse();
      exhibits[0].name='Renamed opinion.pdf';
      g.setAttributeForCell(copy,'clfExhibits',JSON.stringify(exhibits));
      return copy.id;
    }""")
    present(clone_id,'0')
    btn('Next page').click();ink.wait_for()
    assert ink.evaluate("(c)=>c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===3&&v>0)")
    btn('Clear page').click()
    assert state()==[files,marks]
    btn('Exit presentation').click()
    def inject(records):
        page.evaluate("""rows=>{
          const g=testEditor.editor.graph;
          g.setAttributeForCell(g.model.getCell('a'),'clfExhibitAnnotations',JSON.stringify(rows));
        }""",records)
    for bad in ([dict(marks[0],strokes=[{'w':30,'p':[-1,100]}])], marks*2):
        inject(bad);present()
        assert page.get_by_text('Invalid exhibit markup.',exact=True).is_visible()
        assert state()==[files,bad]
        btn('Exit presentation').click()
    full=[dict(marks[0],strokes=[{'w':30,'p':[10,10]}]*500)]
    inject(full);present();btn('Next page').click();ink.wait_for();btn('Pen').click()
    ink.click(position={'x':20,'y':20})
    assert page.get_by_text('This page already has 500 strokes.',exact=True).is_visible()
    assert state()==[files,full]
    btn('Exit presentation').click();inject(marks);present();btn('Next page').click();ink.wait_for()
    btn('Undo stroke').click()
    assert not state()[1]
    print('Legacy IDs, duplicate filenames, page-two stroke, clear/undo, PDF bytes and whole-file reopen passed.')


if __name__=='__main__':
    with sync_playwright() as p:
        browser=p.chromium.launch(args=['--enable-unsafe-swiftshader'])
        exercise(browser.new_page(viewport={'width':1200,'height':800}),sys.argv[1].rstrip('/'))
        browser.close()
