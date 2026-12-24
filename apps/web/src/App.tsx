import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { parseAddFragment, type AddRequest } from './addFromLink.js';
import { SyncEngine, tokenFromLocation } from './sync/index.js';
import { AddFromLink } from './ui/AddFromLink.js';
import { AddBar } from './ui/AddBar.js';
import { DroppedNotice } from './ui/DroppedNotice.js';
import { InstallHelp, shouldPromptInstall } from './ui/InstallHelp.js';
import { ItemList } from './ui/ItemList.js';
import { pointManifestAtHousehold } from './ui/manifest.js';
import { Landing } from './ui/Landing.js';
import { SyncStatus } from './ui/SyncStatus.js';

export function App() {
  const token = tokenFromLocation(window.location.pathname);
  return token ? <List token={token} /> : <Landing />;
}

function List({ token }: { token: string }) {
  const engine = useMemo(() => new SyncEngine(token), [token]);
  const snapshot = useSyncExternalStore(engine.subscribe, engine.getSnapshot);
  const [showHelp, setShowHelp] = useState(false);
  // Items handed to us in a link (ADR-0010). Read once, then dropped from the URL at
  // once: a reload, a restored tab, or Add to Home Screen from this tab must not capture
  // them. The path keeps the token, which is all tokenFromLocation reads.
  const [linkRequest, setLinkRequest] = useState<AddRequest | null>(() =>
    parseAddFragment(window.location.hash),
  );
  // Bumped per link, so the same link twice still gets a fresh panel, not the last
  // one's "Added" state claiming items that weren't added this time.
  const [linkCount, setLinkCount] = useState(0);
  useEffect(() => {
    const forget = () => {
      if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
    };
    forget();
    // A link into a tab that already has the list open changes only the fragment, with no
    // reload, so pick it up here too.
    const onHashChange = () => {
      const request = parseAddFragment(window.location.hash);
      forget();
      if (request) {
        setLinkRequest(request);
        setLinkCount((n) => n + 1);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  const [dismissedBanner, setDismissedBanner] = useState(
    () => localStorage.getItem('grocery-list:install-dismissed') === '1',
  );

  useEffect(() => {
    engine.start();
    return () => engine.stop();
  }, [engine]);

  // Do this before the user can reach the Share sheet, so Add to Home Screen captures
  // this list rather than the landing page.
  useEffect(() => pointManifestAtHousehold(token), [token]);

  // Re-render on a timer so "Synced 2m ago" doesn't sit there going stale while the
  // screen is otherwise idle -- a status line that lies about its own age is still lying.
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(id);
  }, []);

  // One panel at a time. A link usually opens a fresh Safari tab, where the install banner
  // would tell someone who already installed to install again.
  const showBanner = !linkRequest && !dismissedBanner && shouldPromptInstall();
  const checkedCount = snapshot.items.filter((item) => item.checked).length;

  return (
    <div className="app">
      <header className="header">
        <h1 className="header__title">Groceries</h1>
        <button
          className="header__help"
          type="button"
          onClick={() => setShowHelp((open) => !open)}
          aria-label="Help"
          aria-expanded={showHelp}
        >
          ?
        </button>
        <SyncStatus snapshot={snapshot} />
      </header>

      <DroppedNotice dropped={snapshot.dropped} onDismiss={() => engine.dismissDropped()} />

      {showBanner && (
        <InstallHelp
          onDismiss={() => {
            localStorage.setItem('grocery-list:install-dismissed', '1');
            setDismissedBanner(true);
          }}
        />
      )}
      {showHelp && <InstallHelp />}

      {linkRequest && (
        <AddFromLink
          key={linkCount}
          request={linkRequest}
          snapshot={snapshot}
          getSnapshot={engine.getSnapshot}
          onAdd={(names) =>
            names.map((name) => engine.addItem(name)).filter((id): id is string => id !== null)
          }
          onClose={() => setLinkRequest(null)}
        />
      )}

      <AddBar onAdd={(name) => engine.addItem(name)} />

      {snapshot.loaded ? (
        <ItemList
          items={snapshot.items}
          onToggle={(id, checked) => engine.setChecked(id, checked)}
          onRename={(id, name) => engine.rename(id, name)}
          onRecategorize={(id, category) => engine.setCategory(id, category)}
          onRemove={(id) => engine.remove(id)}
        />
      ) : (
        <p className="empty">Loading…</p>
      )}

      {checkedCount > 0 && (
        <button className="clear" type="button" onClick={() => engine.clearChecked()}>
          Clear {checkedCount} checked
        </button>
      )}
    </div>
  );
}
