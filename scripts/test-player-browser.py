"""Run after npm ci with Python Playwright and Chromium installed.

The page and CSS come from the local build. Only the in-memory response
exposes app state for deterministic fixtures. All other requests are blocked.
"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
URL = 'http://localhost/radio.html'


class PlayerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with tempfile.TemporaryDirectory() as tmp:
            css = Path(tmp) / 'app.css'
            subprocess.run(['node', 'node_modules/tailwindcss/lib/cli.js', '-i', '-', '-o',
                            str(css), '--content', './radio.html', '--minify'], cwd=ROOT,
                           input=b'@tailwind base; @tailwind components; @tailwind utilities;', check=True)
            cls.css = css.read_text()
        html = (ROOT / 'radio.html').read_text()
        entry = "document.addEventListener('DOMContentLoaded', bootstrap);"
        assert html.count(entry) == 1
        cls.html = html.replace(entry, """
          window.fixture = { state, nativeAudioState, setLibraryTab, closeAllBottomSheets,
            showTrackMetadata, updateCanvasTransportProgress, parseLrcText, renderLyricsList,
            getLyricNoteKey, setNowPlayingTab, syncActiveLyric, syncActiveLyricWordSweepLoop,
            syncLandscapeStageMode, sweeping: () => Boolean(_npWordSweepRaf) };
          document.addEventListener('DOMContentLoaded', async () => {
            await bootstrap();
            window.readyForTest = true;
          });
        """)
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(executable_path=shutil.which('chromium'))

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()

    def setUp(self):
        self.page = self.browser.new_page(viewport={'width': 390, 'height': 844},
                                          service_workers='block')
        self.page.set_default_timeout(6000)
        self.errors = []
        self.page.on('pageerror', lambda err: self.errors.append(str(err)))

        def route(req):
            url = req.request.url
            if url == URL:
                req.fulfill(body=self.html, content_type='text/html')
            elif url == 'https://cdn.tailwindcss.com/':
                req.fulfill(body="const sheet=document.createElement('style');sheet.textContent=" +
                            json.dumps(self.css) + ";document.head.appendChild(sheet)",
                            content_type='application/javascript')
            elif url == URL.replace('radio.html', 'app.css'):
                req.fulfill(body=self.css, content_type='text/css')
            else:
                req.abort()
        self.page.route('**/*', route)
        self.page.goto(URL)
        self.page.wait_for_function('window.readyForTest')
        self.page.evaluate("""() => {
          const {state, showTrackMetadata, setLibraryTab} = fixture;
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 50;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#0e7490';
          ctx.fillRect(0,0,50,50);
          ctx.fillStyle = '#99f6e4';
          ctx.beginPath();
          ctx.arc(28,20,16,0,Math.PI*2);
          ctx.fill();
          const cover = canvas.toDataURL();
          state.tracks = Array.from({length: 28}, (_, i) => ({
            id: 't' + i, title: 'Glass orbit ' + i + ' / a very long sample title',
            artist: 'Studio', album: 'Test', duration: 120, fileName: i + '.mp3',
            cover
          }));
          state.currentTrackId = 't0';
          state.libViewMode = 'list';
          setLibraryTab('songs');
          showTrackMetadata(state.tracks[0]);
        }""")

    def tearDown(self):
        self.page.close()
        self.assertEqual(self.errors, [])

    def capture(self, name):
        if os.getenv('PLAYER_SHOTS'):
            self.page.screenshot(path=Path(os.environ['PLAYER_SHOTS']) / (name + '.png'))

    def test_dock(self):
        p = self.page
        p.wait_for_timeout(400)
        self.capture('home')
        home = p.locator('#mini-progress-fill').get_attribute('d')
        p.evaluate("fixture.state.libViewMode='coverflow'; fixture.setLibraryTab('songs')")
        p.locator('#cf-bottom-dock').wait_for()
        for w, h, inset in [(390, 844, 0), (320, 640, 20), (430, 932, 34), (375, 812, 0)]:
            p.set_viewport_size({'width': w, 'height': h})
            p.evaluate("n=>document.documentElement.style.setProperty('--safe-bottom',n+'px')", inset)
            p.wait_for_timeout(200)
            for pct in (0, 1, 50, 99, 100):
                p.evaluate('pct=>fixture.updateCanvasTransportProgress(pct)', pct)
                self.assertEqual(p.eval_on_selector('#cf-dock-progress-tip','t=>t.style.opacity'),
                                 '1' if pct else '0')
            self.assertTrue(p.evaluate("""()=>{
              const bar=document.getElementById('cf-bottom-dock-inner').getBoundingClientRect();
              const cover=document.getElementById('cf-np-cover');
              const buttons=[...document.querySelectorAll('.cf-dock-btn')];
              const title=document.getElementById('cf-np-title').getBoundingClientRect();
              return cover.offsetWidth===44 && getComputedStyle(cover).borderRadius==='16px' &&
                buttons.length===3 && buttons.every(b=>b.offsetWidth>=44 && b.offsetHeight>=44 &&
                  getComputedStyle(b).backgroundImage==='none' && b.getBoundingClientRect().right<=bar.right) &&
                title.width>0 && title.right<=buttons[0].getBoundingClientRect().left &&
                document.getElementById('cf-dock-progress-taper-shape').getAttribute('d').length>100;
            }"""))
            self.assertLessEqual(p.locator('#cf-bottom-dock-inner').bounding_box()['y']+66, h-inset)
            if w == 390:
                self.assertTrue(home)
                self.assertEqual(home, p.locator('#cf-dock-progress-fill').get_attribute('d'))
                p.evaluate('fixture.updateCanvasTransportProgress(50)')
                self.capture('ipod')
        p.set_viewport_size({'width': 844, 'height': 390})
        p.locator('#cf-bottom-dock').wait_for(state='hidden')
        p.set_viewport_size({'width': 390, 'height': 844})
        for button, sheet in [('view-sort','sort-menu'), ('playlists','canvas-subview'), ('diy','canvas-subview')]:
            p.locator('#btn-cf-dock-' + button).click(timeout=3000)
            self.assertNotIn('translate-y-[115%]', p.locator('#sheet-'+sheet).get_attribute('class'))
            p.evaluate('fixture.closeAllBottomSheets()')
        p.locator('#cf-now-pill').click(timeout=3000)
        self.assertNotIn('translate-y-full', p.locator('#now-playing-modal').get_attribute('class'))

    def test_landscape(self):
        p = self.page
        self.assertEqual(p.eval_on_selector('#bottom-dock-scrim','e=>e.offsetHeight'), 156)
        for h, inset, tone in [(320, 0, '#d9faff'), (390, 20, '#203641'), (520, 34, '#cde7ef')]:
            p.set_viewport_size({'width': 844, 'height': h})
            p.evaluate("""([n,tone])=>{
              document.documentElement.style.setProperty('--safe-bottom',n+'px');
              document.querySelector('.full-bleed-bg').style.background=tone;
              document.getElementById('library-list-container').scrollTop=300;
            }""", [inset, tone])
            p.wait_for_timeout(400)
            self.capture('landscape-'+str(h))
            self.assertTrue(56 <= p.locator('#bottom-dock-scrim').bounding_box()['height']-inset <= 72)
            self.assertTrue(p.evaluate("""()=>{
              const bars=document.querySelectorAll('.app-view .collapsible-compact-bar,.app-view .editing-floating-bar');
              return bars.length>=9 && [...bars].every(el=>{
                const s=getComputedStyle(el);
                return s.backgroundImage.includes('0.44') && parseFloat(s.paddingBottom)<12;
              });
            }"""))

    def test_lyrics(self):
        p = self.page
        p.locator('#mini-player-bar').click()
        p.evaluate("""()=>{
          const f=fixture,s=f.state;
          Object.assign(f.nativeAudioState,{active:true,paused:true,currentTime:1.5});
          s.parsedLyrics=f.parseLrcText('[00:01.00]Moon light\\n[00:04.00]Blue ink\\n[00:08.00]Cloud',
            '[00:01.00]Translation','[00:01.00]Reading','[1000,2000](1000,1000,0)Moon (2000,1000,0)light');
          s.lyricNotes.t0={[f.getLyricNoteKey(s.parsedLyrics[0])]:{text:'sample'}};
          f.setNowPlayingTab('lyrics'); f.renderLyricsList();
        }""")
        self.assertFalse(p.evaluate("""fixture.parseLrcText('[00:01]One','','','[1000,900](1000,900,0)Other')[0].words"""))
        for mode, animation in [('focus','none'), ('karaoke','lyricShimmerSweep'),
                                ('neon','neonBreathPulse'), ('bounce','none'), ('karaoke','lyricShimmerSweep')]:
            p.eval_on_selector('[data-lyric-style='+mode+']','b=>b.click()')
            for t in [4.25, 1.5]:
                p.evaluate('t=>{fixture.nativeAudioState.currentTime=t;fixture.syncActiveLyric(true)}', t)
                self.assertEqual(p.locator('.lyric-active').count(), 1)
                self.assertEqual(p.locator('.lyric-note-pill-tag').count(), 1)
                self.assertEqual(p.locator('.lyric-near .lyric-w,.lyric-far .lyric-w').count(), 0)
                self.assertEqual(p.eval_on_selector('.lyric-active','a=>getComputedStyle(a).animationName'), animation)
                if t == 1.5 and mode != 'bounce':
                    self.assertEqual(p.locator('.lyric-w').first.evaluate("e=>e.style.getPropertyValue('--wp')"), '0.500')
                if mode == 'bounce':
                    self.assertEqual(p.locator('.lyric-active .lyric-char').first.evaluate('e=>getComputedStyle(e).animationName'), 'charBounceRise')
            p.wait_for_timeout(500)
            self.capture(mode)
        self.assertEqual(p.locator('.lyric-active .lyric-sub-line').inner_text(), 'Translation')
        p.evaluate("fixture.state.diy.lyricTransMode='roma';fixture.renderLyricsList()")
        self.assertEqual(p.locator('.lyric-active .lyric-sub-line').inner_text(), 'Reading')
        p.evaluate("fixture.state.isPlaying=true; fixture.syncActiveLyricWordSweepLoop()")
        self.assertTrue(p.evaluate('fixture.sweeping()'))
        self.assertEqual(p.eval_on_selector('.lyric-active','a=>getComputedStyle(a).animationPlayState'), 'running')
        p.evaluate('fixture.state.stageLyricsManualOpen=true;fixture.syncLandscapeStageMode()')
        self.assertFalse(p.evaluate('fixture.sweeping()'))
        p.evaluate('fixture.state.stageLyricsManualOpen=false;fixture.syncLandscapeStageMode()')
        self.assertTrue(p.evaluate('fixture.sweeping()'))
        p.evaluate('fixture.state.isPlaying=false;fixture.syncActiveLyricWordSweepLoop()')
        self.assertFalse(p.evaluate('fixture.sweeping()'))
        self.assertEqual(p.eval_on_selector('.lyric-active','a=>getComputedStyle(a).animationPlayState'), 'paused')


if __name__ == '__main__':
    unittest.main(verbosity=2)
