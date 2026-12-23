import { useCallback, useEffect, useState, type KeyboardEvent } from 'react';
import { api } from './api/client';
import type {
  Ball,
  ChatMessage,
  LeaderboardEntry,
  Match,
  Prediction,
  PredictionBucket,
  SimulateBallPayload,
  User,
} from './api/types';
import { useMatchStream } from './api/useMatchStream';
import { AdminBar } from './components/AdminBar';
import { AskPanel } from './components/AskPanel';
import { AuthModal } from './components/AuthModal';
import { BallFeed } from './components/BallFeed';
import { ChatPanel } from './components/ChatPanel';
import { PredictionsPanel } from './components/PredictionsPanel';
import { Scoreboard } from './components/Scoreboard';

type MobileTab = 'feed' | 'predict' | 'chat' | 'ask';
type SideTab = 'predict' | 'chat' | 'ask';

const AUTH_STORAGE_KEY = 'krikbuzz.auth.v1';
const MAX_BALLS_KEPT = 200;

interface StoredAuth {
  token: string;
  user: User;
}

function loadStoredAuth(): StoredAuth | null {
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredAuth;
    if (!parsed?.token || !parsed?.user?.id) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveStoredAuth(auth: StoredAuth | null): void {
  try {
    if (!auth) {
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
    } else {
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(auth));
    }
  } catch {
    // Ignore storage errors (e.g. private browsing restrictions).
  }
}

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 960px)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const query = window.matchMedia('(min-width: 960px)');
    const onChange = (event: MediaQueryListEvent) => setIsDesktop(event.matches);
    setIsDesktop(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  return isDesktop;
}

export function App() {
  const isDesktop = useIsDesktop();
  const [auth, setAuth] = useState<StoredAuth | null>(() => loadStoredAuth());
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [match, setMatch] = useState<Match | null>(null);
  const [loadingMatch, setLoadingMatch] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [balls, setBalls] = useState<Ball[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [myPredictions, setMyPredictions] = useState<Prediction[]>([]);

  const [mobileTab, setMobileTab] = useState<MobileTab>('feed');
  const [sideTab, setSideTab] = useState<SideTab>('predict');

  const fetchInitialMatch = useCallback(async () => {
    setLoadingMatch(true);
    setLoadError(null);
    try {
      const { matches } = await api.getMatches();
      const selected = matches.find((m) => m.id === 'demo') ?? matches[0] ?? null;
      if (!selected) {
        setLoadError('No live matches found.');
        return;
      }
      setMatch(selected);
    } catch {
      setLoadError('Unable to reach the match server. Please retry.');
    } finally {
      setLoadingMatch(false);
    }
  }, []);

  useEffect(() => {
    void fetchInitialMatch();
  }, [fetchInitialMatch]);

  const matchId = match?.id ?? null;

  // Load initial chat history and leaderboard once match is available.
  useEffect(() => {
    if (!matchId) return;
    let active = true;

    async function loadMatchExtras() {
      const [chatRes, lbRes] = await Promise.allSettled([
        api.getChat(matchId!),
        api.getLeaderboard(matchId!),
      ]);
      if (!active) return;
      if (chatRes.status === 'fulfilled') setChatMessages(chatRes.value.messages);
      if (lbRes.status === 'fulfilled') setLeaderboard(lbRes.value.leaderboard);
    }

    void loadMatchExtras();
    return () => {
      active = false;
    };
  }, [matchId]);

  // Load signed-in user's own predictions for this match.
  useEffect(() => {
    if (!matchId || !auth) {
      setMyPredictions([]);
      return;
    }
    let active = true;

    api
      .getMyPredictions(matchId, auth.token)
      .then(({ predictions }) => {
        if (active) setMyPredictions(predictions);
      })
      .catch(() => {
        // Ignore silent refresh errors; user can still submit fresh predictions.
      });

    return () => {
      active = false;
    };
  }, [matchId, auth]);

  const { connectionState, lastSeq } = useMatchStream(matchId, {
    onBall(ball, nextMatch) {
      setMatch(nextMatch);
      setBalls((prev) => {
        if (prev.some((b) => b.seq === ball.seq)) return prev;
        const next = [...prev, ball];
        return next.length > MAX_BALLS_KEPT ? next.slice(-MAX_BALLS_KEPT) : next;
      });
    },
    onMatchReset(resetMatch) {
      setMatch(resetMatch);
      setBalls([]);
      setMyPredictions([]);
      setLeaderboard([]);
    },
    onCommentary(seq, commentary) {
      setBalls((prev) => prev.map((ball) => (ball.seq === seq ? { ...ball, commentary } : ball)));
    },
    onInningsSummary(inningsNumber, summary) {
      setMatch((prev) =>
        prev
          ? {
              ...prev,
              innings: prev.innings.map((inn) =>
                inn.number === inningsNumber ? { ...inn, summary } : inn,
              ),
            }
          : prev,
      );
    },
    onChat(message) {
      setChatMessages((prev) => {
        if (prev.some((m) => m.id === message.id)) return prev;
        return [...prev.slice(-99), message];
      });
    },
    onLeaderboard(nextLeaderboard) {
      setLeaderboard(nextLeaderboard);
      // Refresh my predictions so newly scored points appear immediately.
      if (matchId && auth) {
        api
          .getMyPredictions(matchId, auth.token)
          .then(({ predictions }) => setMyPredictions(predictions))
          .catch(() => {
            // Silent refresh fallback.
          });
      }
    },
  });

  async function handleLogin(email: string, password: string) {
    const res = await api.login({ email, password });
    setAuth(res);
    saveStoredAuth(res);
  }

  async function handleSignup(name: string, email: string, password: string) {
    const res = await api.signup({ name, email, password });
    setAuth(res);
    saveStoredAuth(res);
  }

  function handleLogout() {
    setAuth(null);
    saveStoredAuth(null);
    setMyPredictions([]);
  }

  async function handlePredict(input: { innings: number; over: number; bucket: PredictionBucket }) {
    if (!matchId || !auth) return;
    const { prediction } = await api.submitPrediction(matchId, auth.token, input);
    setMyPredictions((prev) => [...prev, prediction]);
    const lb = await api.getLeaderboard(matchId);
    setLeaderboard(lb.leaderboard);
  }

  async function handleSendChat(text: string) {
    if (!matchId || !auth) return;
    const { message } = await api.postChat(matchId, auth.token, text);
    setChatMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
  }

  async function handleAsk(question: string): Promise<string> {
    if (!matchId) throw new Error('No active match.');
    const { answer } = await api.askMatch(matchId, question);
    return answer;
  }

  async function handleSimulate(payload: SimulateBallPayload) {
    if (!matchId || !auth) return;
    await api.simulateBall(matchId, auth.token, payload);
  }

  function handleTabKeyDown<T extends string>(
    event: KeyboardEvent<HTMLButtonElement>,
    tabs: T[],
    current: T,
    select: (next: T) => void,
  ) {
    const idx = tabs.indexOf(current);
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      select(tabs[(idx + 1) % tabs.length]!);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      select(tabs[(idx - 1 + tabs.length) % tabs.length]!);
    }
  }

  const statusText =
    connectionState === 'live'
      ? 'Live'
      : connectionState === 'connecting'
        ? 'Connecting…'
        : connectionState === 'reconnecting'
          ? 'Reconnecting…'
          : 'Offline';

  const predictNode = match ? (
    <PredictionsPanel
      match={match}
      user={auth?.user ?? null}
      myPredictions={myPredictions}
      leaderboard={leaderboard}
      onSubmit={handlePredict}
      onRequireAuth={() => setAuthModalOpen(true)}
    />
  ) : null;

  const chatNode = (
    <ChatPanel
      messages={chatMessages}
      user={auth?.user ?? null}
      onSend={handleSendChat}
      onRequireAuth={() => setAuthModalOpen(true)}
    />
  );

  const askNode = <AskPanel onAsk={handleAsk} />;

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        Skip to match centre
      </a>

      <header className="top-bar">
        <div className="top-bar-left">
          <h1 className="brand">Krikbuzz Live</h1>
          <span className="conn-status" role="status" aria-live="polite">
            <span
              className={connectionState === 'live' ? 'conn-dot conn-dot--live' : 'conn-dot'}
              aria-hidden="true"
            />
            {statusText}
          </span>
        </div>

        <div className="top-bar-right">
          {auth ? (
            <>
              <span className="user-label">
                {auth.user.name}
                {auth.user.role === 'admin' ? ' · Admin' : ''}
              </span>
              <button type="button" className="btn btn-sm" onClick={handleLogout}>
                Sign out
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setAuthModalOpen(true)}
            >
              Sign in
            </button>
          )}
        </div>
      </header>

      <main id="main-content">
        {loadingMatch ? (
          <p className="empty-state" role="status">
            Loading live match centre…
          </p>
        ) : loadError || !match ? (
          <div className="panel-section">
            <p className="feedback-msg" role="alert">
              {loadError ?? 'No match available.'}
            </p>
            <button
              type="button"
              className="btn"
              style={{ marginTop: 12 }}
              onClick={() => void fetchInitialMatch()}
            >
              Retry
            </button>
          </div>
        ) : (
          <>
            <Scoreboard match={match} />
            {auth?.user.role === 'admin' && <AdminBar onSimulate={handleSimulate} />}

            {isDesktop ? (
              /* Calm two-column desktop view (>= 960px) */
              <div className="workspace-grid">
                <BallFeed balls={balls} lastSeq={lastSeq} />

                <aside aria-label="Interactive match tools">
                  <div className="tab-list" role="tablist" aria-label="Fan tools">
                    {(
                      [
                        ['predict', 'Predict'],
                        ['chat', 'Chat'],
                        ['ask', 'Ask AI'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        id={`d-tab-${id}`}
                        type="button"
                        role="tab"
                        className="tab-btn"
                        aria-selected={sideTab === id}
                        aria-controls={`d-panel-${id}`}
                        onClick={() => setSideTab(id)}
                        onKeyDown={(e) =>
                          handleTabKeyDown(e, ['predict', 'chat', 'ask'], sideTab, setSideTab)
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div
                    id={`d-panel-${sideTab}`}
                    role="tabpanel"
                    aria-labelledby={`d-tab-${sideTab}`}
                  >
                    {sideTab === 'predict' && predictNode}
                    {sideTab === 'chat' && chatNode}
                    {sideTab === 'ask' && askNode}
                  </div>
                </aside>
              </div>
            ) : (
              /* Mobile-first tabbed view (< 960px) */
              <div style={{ paddingTop: 8 }}>
                <div className="tab-list" role="tablist" aria-label="Match sections">
                  {(
                    [
                      ['feed', 'Feed'],
                      ['predict', 'Predict'],
                      ['chat', 'Chat'],
                      ['ask', 'Ask AI'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      id={`m-tab-${id}`}
                      type="button"
                      role="tab"
                      className="tab-btn"
                      aria-selected={mobileTab === id}
                      aria-controls={`m-panel-${id}`}
                      onClick={() => setMobileTab(id)}
                      onKeyDown={(e) =>
                        handleTabKeyDown(
                          e,
                          ['feed', 'predict', 'chat', 'ask'],
                          mobileTab,
                          setMobileTab,
                        )
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div
                  id={`m-panel-${mobileTab}`}
                  role="tabpanel"
                  aria-labelledby={`m-tab-${mobileTab}`}
                >
                  {mobileTab === 'feed' && <BallFeed balls={balls} lastSeq={lastSeq} />}
                  {mobileTab === 'predict' && predictNode}
                  {mobileTab === 'chat' && chatNode}
                  {mobileTab === 'ask' && askNode}
                </div>
              </div>
            )}
          </>
        )}
      </main>

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onLogin={handleLogin}
        onSignup={handleSignup}
      />
    </div>
  );
}
