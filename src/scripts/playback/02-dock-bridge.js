      // =========================================================================
      // 4-TAB DOCK & NATIVE iOS UITabBar LIQUID GLASS DOCK BRIDGE
      // =========================================================================
      let lastDockWasHidden = false;
      let lastDockProgressTarget = 'mini';
      function syncNativeDockState() {
        enforceNativeBridgeVisibility();
        const npOpen = !nowPlayingModal.classList.contains('translate-y-full');
        const eqModal = $('eq-fullscreen-modal');
        const eqOpen = Boolean(eqModal && !eqModal.classList.contains('translate-y-full'));
        const backdropOpen = !modalBackdrop.classList.contains('pointer-events-none');
        const isMainTab = ['library', 'playlists', 'stats', 'diy'].includes(state.activeView);
        const canvasImmersive =
          state.activeView === 'library' &&
          (state.libViewMode === 'canvas' || state.libViewMode === 'coverflow') &&
          !state.multiSelectMode &&
          !state.libCustomEditing;
        document.documentElement.classList.toggle('canvas-immersive', canvasImmersive);
        const isLandscapeSideDock = window.innerWidth > window.innerHeight && window.innerHeight <= 520;
        const anyMultiSelect = Boolean(state.multiSelectMode || state.plMultiSelectMode);
        document.documentElement.classList.toggle('multiselect-active', anyMultiSelect);
        const hidden = npOpen || eqOpen || backdropOpen || !isMainTab || canvasImmersive || anyMultiSelect;
        // Whenever returning from any modal/overlay/detail view to a main tab, always expand Dock cleanly
        if (lastDockWasHidden && !hidden) {
          state.dockCollapsed = false;
        }
        lastDockWasHidden = hidden;
        const canCollapse = isMainTab && !hidden && !state.multiSelectMode && !state.libCustomEditing;
        const collapsed = Boolean(state.dockCollapsed && canCollapse);
        document.documentElement.classList.toggle('dock-hidden', hidden);
        document.documentElement.classList.toggle('dock-collapsed', collapsed);

        // Paused audio won't send another timeupdate when a hidden progress indicator returns.
        const progressTarget = anyMultiSelect ? 'hidden'
          : canvasImmersive ? state.libViewMode
          : isLandscapeSideDock && collapsed ? 'ring' : 'mini';
        if (progressTarget !== lastDockProgressTarget) {
          lastDockProgressTarget = progressTarget;
          if (!anyMultiSelect && !npOpen && !state.isSeeking) {
            window.__fengSyncProgressVisualNow?.();
          }
        }
        const activeDockTab = ['library', 'playlists', 'stats', 'diy'].includes(state.activeView) ? state.activeView : 'library';
        document.querySelectorAll('#bottom-tab-dock .dock-nav-btn').forEach((btn) => {
          btn.classList.toggle('is-active-tab', btn.dataset.nav === activeDockTab);
        });
        const webDock = $('bottom-tab-dock');
        if (webDock) {
          // On iOS 26+ portrait, defer to native UITabBar Liquid Glass Dock; on Android, iOS < 26, and mobile landscape, show web Dock.
          const hideWebDock = hidden || (usesNativeIos26TabBar() && !isLandscapeSideDock);
          webDock.classList.toggle('hidden', hideWebDock);
        }
        if (typeof window.__fengSyncDockLensSelection === 'function') {
          window.__fengSyncDockLensSelection(activeDockTab);
        }
        if (typeof syncNativeAppearanceTheme === 'function') {
          syncNativeAppearanceTheme(false);
        }
        const hideStatusBar = Boolean(canvasImmersive && !npOpen && !eqOpen);
        const dockIpcSig = `${state.activeView}|${hidden || isLandscapeSideDock}|${collapsed}|${hideStatusBar}`;
        if (dockIpcSig === syncNativeDockState._lastIpcSig) return;
        syncNativeDockState._lastIpcSig = dockIpcSig;
        if (window.FengAndroidBridge && typeof window.FengAndroidBridge.setStatusBarHidden === 'function') {
          try { window.FengAndroidBridge.setStatusBarHidden(hideStatusBar); } catch {}
        }
        if (!hasNativeDockBridge()) return;
        try {
          window.webkit.messageHandlers.fengDock.postMessage({
            action: 'state',
            tab: state.activeView,
            hidden: hidden || isLandscapeSideDock,
            collapsed,
            hideStatusBar
          });
        } catch {}
      }

      function syncCollapsibleHeaders() {
        const libView = $('view-library');
        if (libView) {
          const activeLibScroll =
            state.libTab === 'albums' ? $('albums-grid') :
            state.libTab === 'artists' ? $('artists-grid') :
            $('library-list-container');
          const allowCollapse = !state.multiSelectMode && !state.libCustomEditing && state.libViewMode !== 'canvas' && state.libViewMode !== 'coverflow';
          const st = activeLibScroll ? activeLibScroll.scrollTop : 0;
          libView.classList.toggle('is-scrolled', allowCollapse && st > 44);
        }
        const plView = $('view-playlists');
        if (plView) {
          const plGrid = $('playlists-grid');
          plView.classList.toggle('is-scrolled', Boolean(plGrid && plGrid.scrollTop > 44));
        }
        const plDetailView = $('view-playlist-detail');
        if (plDetailView) {
          const plList = $('playlist-detail-tracks');
          const allowPlCollapse = !state.plMultiSelectMode && !state.plCustomEditing;
          plDetailView.classList.toggle('is-scrolled', allowPlCollapse && Boolean(plList && plList.scrollTop > 44));
        }
        const statsView = $('view-stats');
        if (statsView) {
          const stScroll = $('stats-scroll-container');
          statsView.classList.toggle('is-scrolled', Boolean(stScroll && stScroll.scrollTop > 44));
        }
        const diyView = $('view-diy');
        if (diyView) {
          const diyScroll = $('diy-scroll-container');
          diyView.classList.toggle('is-scrolled', Boolean(diyScroll && diyScroll.scrollTop > 44));
        }
        [
          ['view-settings-appearance', 'settings-appearance-scroll'],
          ['view-settings-lyrics', 'settings-lyrics-scroll'],
          ['view-settings-playback', 'settings-playback-scroll'],
          ['view-settings-library', 'settings-library-scroll'],
          ['view-settings-about', 'settings-about-scroll']
        ].forEach(([vid, sid]) => {
          const v = $(vid);
          if (v) {
            const sc = $(sid);
            v.classList.toggle('is-scrolled', Boolean(sc && sc.scrollTop > 44));
          }
        });
        const bkView = $('view-backup');
        if (bkView) {
          const bkScroll = $('backup-scroll-container');
          bkView.classList.toggle('is-scrolled', Boolean(bkScroll && bkScroll.scrollTop > 44));
        }
        const usbView = $('view-usb-exclusive');
        if (usbView) {
          const usbScroll = $('usb-exclusive-scroll');
          usbView.classList.toggle('is-scrolled', Boolean(usbScroll && usbScroll.scrollTop > 44));
        }
        if (typeof hasOnlineSources === 'function' && hasOnlineSources() && typeof OnlineBridge !== 'undefined' && typeof OnlineBridge.syncCollapsibleHeaders === 'function') {
          OnlineBridge.syncCollapsibleHeaders();
        }
      }

      window.__fengRefreshDockLensMode = () => {
        enforceNativeBridgeVisibility();
        syncNativeDockState();
        const pill = $('bottom-tab-dock-pill');
        if (pill && pill.dataset.glassSelectorBound !== '1' && typeof shouldUseRefractiveDockLens === 'function' && shouldUseRefractiveDockLens() && typeof InteractiveRefractiveGlassLens !== 'undefined') {
          InteractiveRefractiveGlassLens.bindDock('.dock-nav-btn');
        }
      };

      window.__fengSwitchTab = (tabName) => {
        triggerHaptic(6);
        const wasCollapsed = Boolean(state.dockCollapsed);
        if (wasCollapsed) {
          state.dockCollapsed = false;
        }
        closeAllBottomSheets(true);
        closeNowPlaying();
        if (tabName === state.activeView) {
          syncNativeDockState();
          syncCollapsibleHeaders();
          return;
        }
        switchView(tabName);
      };

      function setLibraryTab(tabName) {
        state.libTab = tabName || 'songs';
        if (state.cfTab !== 'playlists' && ['songs', 'albums', 'artists'].includes(state.libTab)) {
          state.cfTab = state.libTab;
        }
        const compactLibTitle = $('lib-compact-title');
        if (compactLibTitle) {
          compactLibTitle.textContent = state.libTab === 'albums' ? '专辑' : state.libTab === 'artists' ? '歌手' : '曲库';
        }
        if (state.multiSelectMode) {
          exitMultiSelectMode(false);
        }
        if (state.libCustomEditing) {
          state.libCustomEditing = false;
        }
        state.dockCollapsed = false;
        syncNativeDockState();
        document.querySelectorAll('.lib-tab-btn').forEach((btn) => {
          const active = btn.dataset.libTab === state.libTab;
          btn.classList.toggle('is-active-tab', active);
          btn.classList.toggle('bg-white', active);
          btn.classList.toggle('text-zinc-950', active);
          btn.classList.toggle('text-white/75', !active);
          btn.classList.toggle('hover:text-white', !active);
        });
        if (typeof InteractiveRefractiveGlassLens !== 'undefined' && typeof InteractiveRefractiveGlassLens.syncRail === 'function') {
          InteractiveRefractiveGlassLens.syncRail($('lib-filter-tabs'), state.libTab);
        }

        const sortBtn = $('btn-lib-sort');
        if (sortBtn) sortBtn.classList.remove('hidden');
        const msBtn = $('btn-lib-multiselect');
        if (msBtn) msBtn.classList.remove('hidden');
        const isCanvas = state.libViewMode === 'canvas' && !state.multiSelectMode && !state.libCustomEditing;
        const isCoverFlow = state.libViewMode === 'coverflow' && !state.multiSelectMode && !state.libCustomEditing;
        const isImmersive = isCanvas || isCoverFlow;
        if (hasOnlineSources() && typeof OnlineBridge.syncAggregateSearchVisibility === 'function') {
          OnlineBridge.syncAggregateSearchVisibility(isImmersive);
        }
        const canvasEl = $('lib-canvas');
        if (canvasEl) canvasEl.classList.toggle('hidden', !isCanvas);
        const cfEl = $('lib-coverflow');
        if (cfEl) cfEl.classList.toggle('hidden', !isCoverFlow);
        $('library-list-container').classList.toggle('hidden', isImmersive || state.libTab !== 'songs');
        $('albums-grid').classList.toggle('hidden', isImmersive || state.libTab !== 'albums');
        $('artists-grid').classList.toggle('hidden', isImmersive || state.libTab !== 'artists');

        syncSortButtonsUI();
        syncMultiSelectBar();
        if (isCanvas) {
          if (typeof stopCoverFlowAnim === 'function') stopCoverFlowAnim();
          if (typeof pruneOffscreenLibraryList === 'function') pruneOffscreenLibraryList();
          renderCanvas();
        } else if (isCoverFlow) {
          stopCanvasInertia();
          if (typeof pruneOffscreenLibraryList === 'function') pruneOffscreenLibraryList();
          if (typeof renderCoverFlow === 'function') renderCoverFlow();
        } else {
          stopCanvasInertia();
          if (typeof stopCoverFlowAnim === 'function') stopCoverFlowAnim();
          if (state.libTab === 'songs') renderLibrary();
          else if (state.libTab === 'albums') {
            if (typeof pruneOffscreenLibraryList === 'function') pruneOffscreenLibraryList();
            renderAlbums();
          } else if (state.libTab === 'artists') {
            if (typeof pruneOffscreenLibraryList === 'function') pruneOffscreenLibraryList();
            renderArtists();
          }
        }
        syncNativeDockState();
        syncCollapsibleHeaders();
        requestAnimationFrame(syncCollapsibleHeaders);
        if (typeof window.__fengSyncProgressVisualNow === 'function') window.__fengSyncProgressVisualNow();
      }

      function enforceSingleVisibleView(viewName) {
        document.querySelectorAll('.app-view').forEach((v) => {
          const shouldShow = v.id === `view-${viewName}`;
          v.classList.toggle('hidden', !shouldShow);
        });
      }

      const SETTINGS_SUBVIEWS = new Set([
        'settings-appearance',
        'settings-lyrics',
        'settings-playback',
        'settings-library',
        'settings-about',
        'backup',
        'usb-exclusive',
        'usb-diagnostics'
      ]);

      let searchOpener = null;
      function switchView(viewName, isBackNav = false) {
        const prevView = state.activeView;
        if (viewName === 'search' && prevView !== 'search') {
          searchOpener = document.activeElement?.closest('button') || null;
        }
        if (!isBackNav && prevView && prevView !== viewName) {
          if (!Array.isArray(state.viewHistory)) state.viewHistory = [];
          if (state.viewHistory[state.viewHistory.length - 1] !== prevView) {
            state.viewHistory.push(prevView);
            if (state.viewHistory.length > 20) state.viewHistory.shift();
          }
        }
        if (viewName === 'group-detail' && state.activeView !== 'group-detail') {
          state.groupReturnView = state.activeView || 'library';
        }
        if (viewName !== 'library') {
          if (typeof closeLibraryTopLeftFan === 'function') closeLibraryTopLeftFan();
          if (typeof stopCanvasInertia === 'function') stopCanvasInertia();
          if (typeof stopSpineDotLoop === 'function') stopSpineDotLoop();
          if (typeof stopCoverFlowAnim === 'function') stopCoverFlowAnim();
          if (typeof closeCoverFlowSearch === 'function') closeCoverFlowSearch();
          if (typeof pruneOffscreenLibraryList === 'function') pruneOffscreenLibraryList();
          if (state.multiSelectMode) exitMultiSelectMode(false);
        }
        // Reclaim oversized off-view DOM lists so WKWebView memory stays flat across long sessions
        if (prevView === 'stats' && viewName !== 'stats') {
          if (typeof stopAllStatMotifAnimations === 'function') stopAllStatMotifAnimations();
        }
        if (prevView === 'search' && viewName !== 'search') {
          const sr = $('search-results-container');
          if (sr && sr.childElementCount > 40) sr.innerHTML = '';
        }
        if (prevView === 'group-detail' && viewName !== 'group-detail') {
          const gd = $('group-detail-list');
          if (gd && gd.childElementCount > 80) {
            gd.innerHTML = '';
            gd.dataset.pruned = '1';
          }
        }
        if (prevView === 'playlist-detail' && viewName !== 'playlist-detail') {
          const pd = $('playlist-detail-tracks');
          if (pd && pd.childElementCount > 120) {
            pd.innerHTML = '';
            pd.dataset.pruned = '1';
          }
        }
        if (viewName !== 'library' && state.libCustomEditing) {
          state.libCustomEditing = false;
          syncMultiSelectBar();
        }
        if (viewName !== 'playlist-detail' && state.plMultiSelectMode) {
          exitPlaylistMultiSelectMode(false);
        }
        state.activeView = viewName;
        state.dockCollapsed = false;

        enforceSingleVisibleView(viewName);
        if (prevView !== viewName && (prevView === 'settings-about' || viewName === 'settings-about')) {
          syncAboutTide(viewName === 'settings-about');
        }

        const targetViewEl = $('view-' + viewName);
        if (targetViewEl && prevView && prevView !== viewName) {
          const enteringSettingsSub = SETTINGS_SUBVIEWS.has(viewName) && (prevView === 'diy' || SETTINGS_SUBVIEWS.has(prevView));
          const returningToSettingsHub = viewName === 'diy' && SETTINGS_SUBVIEWS.has(prevView);
          const returningBetweenSettingsSubs = isBackNav && SETTINGS_SUBVIEWS.has(viewName) && SETTINGS_SUBVIEWS.has(prevView);
          targetViewEl.classList.remove('settings-subpage-enter', 'settings-subpage-back');
          if (returningToSettingsHub || returningBetweenSettingsSubs) {
            void targetViewEl.offsetWidth;
            targetViewEl.classList.add('settings-subpage-back');
          } else if (enteringSettingsSub && !isBackNav) {
            void targetViewEl.offsetWidth;
            targetViewEl.classList.add('settings-subpage-enter');
          }
        }

        const effectiveDockNav = SETTINGS_SUBVIEWS.has(viewName) ? 'diy' : viewName;
        document.querySelectorAll('.dock-nav-btn').forEach((btn) => {
          const active = btn.dataset.nav === effectiveDockNav;
          btn.classList.toggle('is-active-tab', active);
          btn.classList.toggle('bg-white/15', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('text-white/65', !active);
        });
        if (typeof window.__fengSyncDockLensSelection === 'function') {
          window.__fengSyncDockLensSelection(effectiveDockNav);
        }

        if (viewName === 'library') {
          setLibraryTab(state.libTab || 'songs');
        } else if (viewName === 'playlists') {
          if (state.plMultiSelectMode) exitPlaylistMultiSelectMode(false);
          renderPlaylists();
        } else if (viewName === 'stats') {
          renderStats({ animate: true });
          if (typeof InteractiveRefractiveGlassLens !== 'undefined' && typeof InteractiveRefractiveGlassLens.syncRail === 'function') {
            requestAnimationFrame(() => InteractiveRefractiveGlassLens.syncRail($('stats-filter-tabs'), state.statsTab || 'overview'));
          }
        } else if (viewName === 'diy' || viewName === 'settings-appearance' || viewName === 'settings-lyrics' || viewName === 'settings-playback' || viewName === 'settings-library') {
          if (typeof applyDiySettings === 'function') applyDiySettings();
          if (typeof applyAudioFxUI === 'function') applyAudioFxUI();
          if (viewName === 'settings-appearance' && typeof InteractiveRefractiveGlassLens !== 'undefined' && typeof InteractiveRefractiveGlassLens.syncRail === 'function') {
            const curThemeMode = typeof getAppThemeMode === 'function' ? getAppThemeMode() : 'system';
            const curOrientMode = state.diy?.orientationMode || 'auto';
            const curAccentMode = typeof getGlobalAccentMode === 'function' ? getGlobalAccentMode(state.diy) : 'glass';
            requestAnimationFrame(() => {
              InteractiveRefractiveGlassLens.syncRail($('diy-theme-tabs'), curThemeMode);
              InteractiveRefractiveGlassLens.syncRail($('diy-orient-tabs'), curOrientMode);
              InteractiveRefractiveGlassLens.syncRail($('diy-accent-tabs'), curAccentMode);
            });
          }
        } else if (viewName === 'usb-exclusive') {
          if (typeof UsbExclusiveUI !== 'undefined' && typeof UsbExclusiveUI.onViewOpened === 'function') UsbExclusiveUI.onViewOpened();
        } else if (viewName === 'usb-diagnostics') {
          if (typeof UsbExclusiveUI !== 'undefined' && typeof UsbExclusiveUI.onDiagnosticsOpened === 'function') UsbExclusiveUI.onDiagnosticsOpened();
        } else if (viewName === 'search') {
          renderSearchResults($('search-input').value);
          setTimeout(() => { if (state.activeView === 'search') $('search-input').focus(); }, 80);
        } else if (viewName === 'group-detail') {
          const gd = $('group-detail-list');
          if (gd && gd.dataset.pruned === '1' && !gd.childElementCount && state.activeGroup && typeof openGroupDetail === 'function') {
            gd.dataset.pruned = '';
            openGroupDetail(state.activeGroup.type, state.activeGroup.name);
            return;
          }
        } else if (viewName === 'playlist-detail') {
          const pd = $('playlist-detail-tracks');
          if (pd && pd.dataset.pruned === '1' && !pd.childElementCount && state.activePlaylistId && typeof openPlaylistDetail === 'function') {
            pd.dataset.pruned = '';
            openPlaylistDetail(state.activePlaylistId);
            return;
          }
        }
        syncCollapsibleHeaders();
        requestAnimationFrame(syncCollapsibleHeaders);
        if ((prevView === 'search' && viewName === state.searchReturnView) ||
            (prevView === 'playlist-detail' && viewName === 'playlists')) {
          requestAnimationFrame(() => {
            if (state.activeView !== viewName) return;
            const view = $('view-' + viewName);
            if (!view) return;
            let target = prevView === 'search' ? searchOpener
              : [...view.querySelectorAll('[data-playlist-id]')].find(el => el.dataset.playlistId === state.activePlaylistId);
            if (!target || !view.contains(target) || !target.getClientRects().length) target = view;
            if (target.tabIndex < 0) target.tabIndex = -1;
            target.focus({ preventScroll: true });
          });
        }
        syncNativeDockState();
        if (typeof window.__fengSyncProgressVisualNow === 'function') window.__fengSyncProgressVisualNow();
      }

      function hasOpenSheetOrModal() {
        return Boolean(modalBackdrop && !modalBackdrop.classList.contains('pointer-events-none'));
      }

      function isEqFullscreenOpen() {
        const eqModal = $('eq-fullscreen-modal');
        return Boolean(eqModal && !eqModal.classList.contains('translate-y-full'));
      }

      function closeEqStudioModal() {
        const eqModal = $('eq-fullscreen-modal');
        if (!eqModal || eqModal.classList.contains('translate-y-full')) return false;
        eqModal.classList.add('translate-y-full');
        if (typeof stopEqCurveLoop === 'function') stopEqCurveLoop();
        state.dockCollapsed = false;
        syncNativeDockState();
        return true;
      }

      function isNowPlayingOpen() {
        return Boolean(nowPlayingModal && !nowPlayingModal.classList.contains('translate-y-full'));
      }

      function canNavigateBack() {
        if (isEqFullscreenOpen()) return true;
        if (hasOpenSheetOrModal()) return true;
        const libFan = $('lib-tl-fan');
        if (libFan && libFan.classList.contains('is-open')) return true;
        if (isNowPlayingOpen()) return true;
        if (state.multiSelectMode || state.plMultiSelectMode) return true;
        if (state.activeView === 'library' && state.libViewMode === 'canvas' && state.canvasPlaylistId) return true;
        if (state.activeView === 'library' && state.libViewMode === 'coverflow') {
          if (typeof cfState !== 'undefined' && (cfState.ribbonInspecting || cfState.groupFlipOpen)) return true;
          const cfSearch = $('cf-search-capsule');
          if ((cfSearch && cfSearch.classList.contains('is-open')) || state.cfPlaylistId) return true;
          return false;
        }
        if (state.activeView && state.activeView !== 'library') return true;
        return false;
      }

      function performBackNavigation() {
        if (isEqFullscreenOpen()) {
          closeEqStudioModal();
          return true;
        }
        if (hasOpenSheetOrModal()) {
          closeAllBottomSheets();
          return true;
        }
        const libFan = $('lib-tl-fan');
        if (libFan && libFan.classList.contains('is-open')) {
          if (typeof closeLibraryTopLeftFan === 'function') closeLibraryTopLeftFan();
          return true;
        }
        if (isNowPlayingOpen()) {
          closeNowPlaying();
          return true;
        }
        if (state.multiSelectMode) {
          exitMultiSelectMode(true);
          return true;
        }
        if (state.plMultiSelectMode) {
          exitPlaylistMultiSelectMode(true);
          return true;
        }
        if (state.activeView === 'library' && state.libViewMode === 'canvas' && state.canvasPlaylistId) {
          state.canvasPlaylistId = null;
          if (typeof canvas2D !== 'undefined') canvas2D.lastSig = '';
          renderCanvas();
          return true;
        }
        if (state.activeView === 'library' && state.libViewMode === 'coverflow') {
          if (typeof cfState !== 'undefined' && cfState.groupFlipOpen && typeof closeCoverFlowGroupFlip === 'function') {
            closeCoverFlowGroupFlip(false);
            return true;
          }
          if (typeof cfState !== 'undefined' && cfState.ribbonInspecting && typeof closeRibbonInspect === 'function') {
            closeRibbonInspect();
            return true;
          }
          const cfSearch = $('cf-search-capsule');
          if (cfSearch && cfSearch.classList.contains('is-open')) {
            if (typeof closeCoverFlowSearch === 'function') closeCoverFlowSearch();
            return true;
          }
          if (state.cfPlaylistId) {
            state.cfPlaylistId = null;
            if (typeof cfState !== 'undefined') cfState.lastSig = '';
            if (typeof renderCoverFlow === 'function') renderCoverFlow();
            return true;
          }
          return false;
        }
        const cur = state.activeView || 'library';
        if (cur === 'playlist-detail') {
          switchView('playlists', true);
          return true;
        }
        if (cur === 'group-detail') {
          switchView(state.groupReturnView || 'library', true);
          return true;
        }
        if (cur === 'search') {
          switchView(state.searchReturnView || 'library', true);
          return true;
        }
        if (hasOnlineSources() && typeof OnlineBridge.handleBackNavigation === 'function' && OnlineBridge.handleBackNavigation(cur)) {
          return true;
        }
        if (cur === 'usb-diagnostics') {
          switchView('usb-exclusive', true);
          return true;
        }
        if (cur === 'usb-exclusive') {
          switchView('settings-playback', true);
          return true;
        }
        if (cur === 'settings-appearance' || cur === 'settings-lyrics' || cur === 'settings-playback' || cur === 'settings-library' || cur === 'settings-about') {
          switchView('diy', true);
          return true;
        }
        if (cur === 'backup') {
          switchView('diy', true);
          return true;
        }
        if (cur !== 'library') {
          const hist = Array.isArray(state.viewHistory) ? state.viewHistory : [];
          let target = 'library';
          while (hist.length) {
            const popped = hist.pop();
            if (popped && popped !== cur) { target = popped; break; }
          }
          switchView(target, true);
          return true;
        }
        return false;
      }

      window.__fengHandleBackGesture = () => performBackNavigation();

      function initGlobalBackGesture() {
        if (document._fengBackGestureBound) return;
        document._fengBackGestureBound = true;

        let pill = $('edge-back-indicator');
        if (!pill) {
          pill = document.createElement('div');
          pill.id = 'edge-back-indicator';
          pill.setAttribute('aria-hidden', 'true');
          pill.innerHTML = `<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7"/></svg>`;
          document.body.appendChild(pill);
        }

        let tracking = false;
        let locked = false;
        let startX = 0;
        let startY = 0;
        let startTs = 0;
        let lastDx = 0;
        let wasReady = false;
        const EDGE_ZONE = 42;
        const TRIGGER_DX = 68;

        const hidePill = () => {
          pill.style.transition = 'transform 0.2s ease, opacity 0.2s ease';
          pill.style.opacity = '0';
          pill.style.transform = 'translate3d(-48px, -50%, 0) scale(0.82)';
          pill.classList.remove('is-ready');
        };

        document.addEventListener('touchstart', (e) => {
          if (!e.touches || e.touches.length !== 1) { tracking = false; return; }
          const t = e.touches[0];
          if (t.clientX > EDGE_ZONE) { tracking = false; return; }
          const tag = (e.target && e.target.tagName || '').toLowerCase();
          if (tag === 'input' && e.target.type === 'range') { tracking = false; return; }
          if (e.target && e.target.closest && e.target.closest('#eq-curve-canvas, .about-tide-beach')) { tracking = false; return; }
          if (!canNavigateBack()) { tracking = false; return; }
          tracking = true;
          locked = false;
          wasReady = false;
          startX = t.clientX;
          startY = t.clientY;
          startTs = Date.now();
          lastDx = 0;
        }, { passive: true });

        document.addEventListener('touchmove', (e) => {
          if (!tracking || !e.touches || e.touches.length !== 1) return;
          const t = e.touches[0];
          const dx = t.clientX - startX;
          const dy = t.clientY - startY;
          if (!locked) {
            if (Math.abs(dy) > 16 && Math.abs(dy) > Math.abs(dx)) {
              tracking = false;
              hidePill();
              return;
            }
            if (dx > 12 && dx > Math.abs(dy) * 1.25) {
              locked = true;
            } else {
              return;
            }
          }
          lastDx = Math.max(0, dx);
          const progress = Math.min(1, lastDx / TRIGGER_DX);
          const clampedY = Math.max(84, Math.min(window.innerHeight - 84, startY));
          pill.style.transition = 'none';
          pill.style.top = `${Math.round(clampedY)}px`;
          pill.style.opacity = String((0.25 + progress * 0.75).toFixed(2));
          pill.style.transform = `translate3d(${Math.round(-36 + progress * 52)}px, -50%, 0) scale(${(0.84 + progress * 0.22).toFixed(2)})`;
          const ready = lastDx >= TRIGGER_DX;
          if (ready !== wasReady) {
            wasReady = ready;
            pill.classList.toggle('is-ready', ready);
            if (ready) triggerHaptic(10);
          }
        }, { passive: true });

        const finishTouch = () => {
          if (!tracking) return;
          const elapsed = Date.now() - startTs;
          const shouldBack = locked && (lastDx >= TRIGGER_DX || (lastDx >= 42 && elapsed < 220));
          tracking = false;
          locked = false;
          wasReady = false;
          hidePill();
          if (shouldBack) {
            performBackNavigation();
          }
        };

        document.addEventListener('touchend', finishTouch, { passive: true });
        document.addEventListener('touchcancel', () => {
          if (tracking) {
            tracking = false;
            locked = false;
            wasReady = false;
            hidePill();
          }
        }, { passive: true });
      }

      function updateSidebarBadges() {
        // Badges synced inline per view
      }

