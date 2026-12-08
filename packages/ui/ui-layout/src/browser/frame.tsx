import { Icon } from '@mini-harness/ui-components';
import { Slot } from '@mini-harness/ui-slots/browser/api';
import type { Context } from 'mini-harness/cordis';

export function AppFrame({ registry }: { registry: Context['miniSlots'] }) {
  return (
    <>
      <aside id="sidebar" className="sidebar" aria-label="Conversations">
        <div
          id="sidebarResize"
          className="panel-resize"
          role="separator"
          aria-label="Resize navigation sidebar"
          aria-orientation="vertical"
          aria-controls="sidebar"
          tabIndex={0}
        />
        <div className="sidebar-top">
          <div className="brand">
            <img src="/logo.svg" width="28" height="28" alt="" />
            <span>mini-harness</span>
          </div>
          <button
            id="sidebarClose"
            className="icon-button"
            hidden
            type="button"
            aria-label="Close navigation"
          >
            <Icon name="close" />
          </button>
        </div>
        <div id="sidebarPrimary">
          <Slot registry={registry} name="sidebar.primary" />
        </div>
        <div id="sidebarExtensions" />
        <div id="navigationSlot" />
        <div className="sidebar-bottom" id="sidebarFooter">
          <Slot registry={registry} name="sidebar.footer" />
        </div>
      </aside>
      <button
        id="overlay"
        className="overlay"
        type="button"
        aria-label="Close navigation"
        tabIndex={-1}
        hidden
      />
      <main className="main" id="main">
        <header className="topbar">
          <button
            id="sidebarOpen"
            className="icon-button"
            type="button"
            aria-label="Toggle navigation"
            aria-controls="sidebar"
          >
            <Icon name="menu" />
          </button>
          <div className="title-block" id="titleBlock">
            <strong id="viewTitle">New conversation</strong>
            <div className="header-meta" id="headerMeta">
              <div className="header-context" id="headerContext" />
              <div id="headerActions" />
            </div>
          </div>
          <button
            id="inspectorOpen"
            className="icon-button"
            type="button"
            aria-label="Open workspace panel"
            aria-controls="inspector"
          >
            <Icon name="panel-right" />
          </button>
        </header>
        <div id="bodySlot">
          <Slot registry={registry} name="app.body" />
        </div>
        <div id="mainSlot" hidden />
      </main>
      <aside id="inspector" className="right-panel" aria-label="Workspace panel" inert>
        <div
          id="panelResize"
          className="panel-resize"
          role="separator"
          aria-label="Resize workspace panel"
          aria-orientation="vertical"
          aria-controls="inspector"
          tabIndex={0}
        />
        <header>
          <div id="rightTabList" className="right-tab-list" role="tablist" aria-label="Workspace tabs" />
          <button
            id="inspectorHome"
            className="icon-button"
            type="button"
            aria-label="Workspace panel home"
            title="Workspace panel home"
            hidden
          >
            <Icon name="plus" />
          </button>
          <button
            id="inspectorClose"
            className="icon-button"
            type="button"
            aria-label="Close workspace panel"
          >
            <Icon name="close" />
          </button>
        </header>
        <div id="inspectorContent" className="right-content" />
      </aside>
      <div id="dialogSlot" />
    </>
  );
}
