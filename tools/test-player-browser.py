"""Run after npm ci with Python Playwright and Chromium installed.

The page and CSS come from the local build. Only the in-memory response
exposes app state for deterministic fixtures. All other requests are blocked.
"""
import os
from pathlib import Path
import shutil
import unittest

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
URL = 'http://localhost/radio.html'


class PlayerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.css = (ROOT / "app.css").read_text()
        html = (ROOT / 'radio.html').read_text()
        entry = "document.addEventListener('DOMContentLoaded', bootstrap);"
        assert html.count(entry) == 1
        cls.html = html.replace(entry, """
          window.fixture = { state, nativeAudioState, setLibraryTab, closeAllBottomSheets,
            switchView, enterMultiSelectMode, enterPlaylistMultiSelectMode, openPlaylistDetail,
            syncLandscapeStagePlayIcon, loadRibbonInspectLyricsForItem, cfState,
            showTrackMetadata, updateCanvasTransportProgress, parseLrcText, renderLyricsList,
            getLyricNoteKey, setNowPlayingTab, syncActiveLyric, syncActiveLyricWordSweepLoop,
            loadTrack, togglePlayPause, buildAppStatePayload, relinkLocalFiles, sessionFileMap,
            BackupSpace, dbGet, dbPutBatch, setSleepTimer, audioFxRuntime, saveAppState,
            fakeAudio: () => activeWebAudioEl = {
              src: 'previous', paused: false, currentTime: 17, duration: 120,
              play() { this.paused=false; }, pause() { this.paused=true; }
            },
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
          fixture.syncLandscapeStagePlayIcon();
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

        p.set_viewport_size({'width':844,'height':390})
        p.evaluate("""()=>{
          fixture.state.playlists.push({id:'p0',name:'Demo list',trackIds:fixture.state.tracks.map(t=>t.id)});
          fixture.enterMultiSelectMode('t1');
        }""")
        self.assertTrue(p.locator('#library-multiselect-bar').is_visible())
        self.capture('editing-library')
        for view in p.eval_on_selector_all('.app-view .collapsible-compact-bar',
                                          'bars=>bars.map(b=>b.closest(".app-view").id.slice(5))'):
            p.evaluate("""v=>{
              if (v==='playlist-detail') fixture.openPlaylistDetail('p0');
              else fixture.switchView(v);
              for (const el of document.querySelectorAll('#view-'+v+' .overflow-y-auto')) el.scrollTop=200;
            }""",view)
            p.wait_for_timeout(120)
            self.assertTrue(p.locator('#view-'+view).is_visible(),view)
            self.assertIn('0.44',p.eval_on_selector('#view-'+view+' .collapsible-compact-bar',
                                                    'e=>getComputedStyle(e).backgroundImage'))
            if view == 'playlist-detail':
                p.evaluate('fixture.enterPlaylistMultiSelectMode("t2")')
                self.assertTrue(p.locator('#playlist-multiselect-bar').is_visible())
                self.capture('editing-playlist')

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

    def test_lyric_preview_and_long_seek(self):
        p = self.page
        p.locator('#mini-player-bar').click()
        self.assertEqual(p.evaluate("""async()=>{
          const f=fixture, s=f.state;
          f.setNowPlayingTab('lyrics');
          const t=s.tracks[1];
          Object.assign(t,{src:'https://test.invalid/silent',lrc:'[00:01]First',tlyric:'[00:01]Second',
            romalrc:'[00:01]Third',ylrc:'[1000,1000](1000,1000,0)First'});
          const preview=()=>{
            f.loadRibbonInspectLyricsForItem({trackId:t.id});
            return f.cfState.ribbonInspectLrcLines[0];
          };
          const timed=preview();
          s.customLyrics[t.id]='[00:01]Replacement';
          const custom=preview();
          await f.loadTrack(t.id,false);
          return [timed.text,!!timed.words,custom.text,!!custom.words,
            JSON.stringify(custom)===JSON.stringify(s.parsedLyrics[0]),s.currentTrackId];
        }"""), ['First',True,'Replacement',False,True,'t1'])
        p.evaluate("""()=>{
          const f=fixture;
          Object.assign(f.nativeAudioState,{active:true,paused:true,currentTime:5.2});
          f.state.parsedLyrics=Array.from({length:3000},(_,i)=>({time:i,text:'Sample '+i}));
          f.renderLyricsList();
        }""")
        p.eval_on_selector('[data-lyric-style=karaoke]', 'b=>b.click()')
        for target, color in [(2900, '#002244'), (10, '#ffddaa')]:
            p.eval_on_selector('#btn-np-lyric-3d', 'b=>b.click()')
            self.assertTrue(p.evaluate("""([target,color])=>{
              const f=fixture,box=document.querySelector('#lyrics-scroll-container');
              box.style.setProperty('--aurora-1',color);
              const obs=new MutationObserver(()=>{});
              obs.observe(box,{subtree:true,attributes:true});
              f.nativeAudioState.currentTime=target+0.2;
              f.syncActiveLyric(true);
              const changed=new Set(obs.takeRecords().map(m=>m.target).filter(e=>e.matches('.lyric-line')));
              obs.disconnect();
              const active=box.querySelector('.lyric-active');
              return changed.size<=30 && Number(active.dataset.lyricIdx)===target &&
                box.classList.contains('lyrics-opt-3d')===f.state.diy.lyric3d &&
                getComputedStyle(active).backgroundImage.includes('linear-gradient');
            }""",[target,color]))

    def test_failed_selection_and_relink(self):
        result = self.page.evaluate("""async()=>{
          const f=fixture, s=f.state, fileInput=document.getElementById('relink-file-input');
          const old=f.fakeAudio();
          fileInput.click=()=>{};
          const snapshot=()=>[s.currentTrackId,old.src,old.paused,f.buildAppStatePayload().lastTime,
            document.getElementById('mini-title').textContent===s.tracks[0].title];
          Object.assign(s.tracks[1],{isNativeDoc:true,nativePath:'missing'});
          await f.loadTrack('t1');
          const before=snapshot();
          await f.loadTrack('t2');
          fileInput.dispatchEvent(new Event('cancel'));
          const cancel=s.pendingRelinkTrackId;
          await f.togglePlayPause();
          await f.togglePlayPause();
          const after=snapshot();
          let done;
          s.tracks[3].fileHandle={queryPermission:()=>new Promise(resolve=>done=resolve)};
          const slow=f.loadTrack('t3');
          await f.loadTrack('t2');
          const file=new File(['sample'],'2.mp3',{type:'audio/mpeg'});
          const binding=f.relinkLocalFiles([file]);
          s.tracks[4].src='https://test.invalid/silent';
          await f.loadTrack('t4',false);
          done('denied');
          await Promise.all([slow,binding]);
          return [before,after,cancel,s.currentTrackId,f.sessionFileMap.has('t2'),s.pendingRelinkTrackId];
        }""")
        old = ['t0','previous',False,17,True]
        self.assertEqual(result, [old,old,None,'t4',True,None])

    def test_queue_and_rate(self):
        p = self.page
        observed = p.evaluate("""async()=>{
          const f=fixture,s=f.state;
          const low=f.BackupSpace.buildBackupPayload({diy:true,playlists:false,stats:false,lyrics:false});
          low.playbackRate=0.05;
          await f.BackupSpace.applyBackupPayload(low,"merge");
          if (s.playbackRate!==0.05) throw Error("Low slider rate lost");
          s.playbackRate=1.5;
          const backup=f.BackupSpace.buildBackupPayload({diy:true,playlists:false,stats:false,lyrics:false});
          s.playbackRate=1;
          await f.BackupSpace.applyBackupPayload(backup,'merge');
          const rate=(await f.dbGet('kv','appState')).playbackRate;
          f.setSleepTimer(1,true,Date.now()+5000);
          const faded=f.audioFxRuntime.sleepFadeFactor;
          f.setSleepTimer(0,true);
          s.tracks=Array.from({length:2501},(_,i)=>({id:'id'+i,title:'Item '+i,artist:'Demo',fileName:i+'.mp3'}));
          await f.dbPutBatch('tracks',s.tracks);
          s.queue=s.tracks.map(t=>t.id);
          s.currentTrackId='id2300';
          s.playMode='shuffle';
          s.shuffleBag=s.queue.slice(2301).concat(s.queue.slice(0,2100));
          s.shuffleBagPlayed=s.queue.slice(2100,2301);
          return [rate,faded<0.3,f.audioFxRuntime.sleepFadeFactor,await f.saveAppState(true)];
        }""")
        self.assertEqual(observed,[1.5,True,1,True])
        p.reload()
        p.wait_for_function('window.readyForTest', timeout=20000)
        self.assertTrue(p.evaluate("""()=>{
          const s=fixture.state;
          const order=s.shuffleBagPlayed.concat(s.shuffleBag);
          return s.playbackRate===1.5 && s.queue.length===2501 &&
            s.queue.every((id,i)=>id==='id'+i) && s.queue.indexOf(s.currentTrackId)===2300 &&
            s.shuffleBag.length===2300 && s.shuffleBag[0]==='id2301' && order.length===2501 &&
            order.every((id,i)=>id==='id'+((2100+i)%2501));
        }"""))
        self.assertEqual(p.locator('#playback-rate-slider').input_value(), '1.5')


if __name__ == '__main__':
    unittest.main(verbosity=2)
