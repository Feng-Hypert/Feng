"""Exercise the real Pages entry, worker upgrade and cold reload in Chromium."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import tempfile
from threading import Thread

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]


def check(browser, root, url):
    context = browser.new_context()
    page = context.new_page()
    page.goto(url)
    page.evaluate('navigator.serviceWorker.ready.then(()=>true)')
    page.wait_for_function('navigator.serviceWorker.controller !== null')
    assert page.locator('#file-import-input').is_hidden()
    assert page.locator('#view-library').is_visible()
    # Install the exact current worker over a staged older cache revision.
    shutil.copyfile(ROOT / 'sw.js', root / 'sw.js')
    page.evaluate("""async()=>{
      const change = new Promise(resolve=>navigator.serviceWorker.addEventListener(
        'controllerchange',()=>resolve(true),{once:true}));
      const registration=await navigator.serviceWorker.ready;
      await registration.update();
      return Promise.race([change,new Promise((_,reject)=>setTimeout(()=>reject(Error('upgrade timeout')),10000))]);
    }""")
    page.wait_for_function("navigator.serviceWorker.controller?.state === 'activated'")
    assert page.evaluate("""async()=>{
      const keys=await caches.keys();
      if (keys.length!==1 || keys[0].endsWith(':previous')) return false;
      const cache=await caches.open(keys[0]);
      return Boolean(await cache.match('./app.css')) && Boolean(await cache.match('./radio.html'));
    }""")
    page.close()
    context.set_offline(True)
    page = context.new_page()
    response = page.goto(url + '?cold=1')
    assert response.status == 200 and response.from_service_worker
    assert page.evaluate("""()=>['file-import-input','view-playlists','view-diy','view-library']
      .map(id=>getComputedStyle(document.getElementById(id)).display)""") == ['none','none','none','flex']
    assert page.evaluate('document.querySelectorAll("script[src]").length') == 0
    page.locator('[data-nav="playlists"]').click(timeout=5000)
    assert page.locator('#view-playlists').is_visible()
    context.close()


with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    root = Path(tmp)
    for name in ['radio.html','app.css','manifest.json','icon-512.png']:
        shutil.copyfile(ROOT / name, root / name)
    lines = (ROOT / 'sw.js').read_text().splitlines()
    (root / 'sw.js').write_text('\n'.join(
        "const CACHE_NAME = CACHE_PREFIX + 'previous';" if line.startswith('const CACHE_NAME =') else line
        for line in lines))
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=tmp)) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(executable_path=shutil.which('chromium'))
        try:
            check(browser, root, f'http://127.0.0.1:{server.server_port}/radio.html')
            print('PASS: install, update, offline navigation, local CSS and tab switching')
        finally:
            browser.close()
            server.shutdown()
