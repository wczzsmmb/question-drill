import { useEffect, useRef } from 'react';
import { Route, Routes, useLocation, Link } from 'react-router-dom';
import { OfflineBanner } from './components/Layout';
import LoginPage from './pages/LoginPage';
import { useAuth } from './context/AuthContext';
import { NoticeHost } from './components/Notice';
import { SettingsHost } from './components/SettingsHost';
import { lazy, Suspense } from 'react';
import { LoadingState } from './components/ui/states';

const HomePage = lazy(() => import('./pages/HomePage'));
const RoamPage = lazy(() => import('./pages/RoamPage'));
const PracticePage = lazy(() => import('./pages/PracticePage'));
const RecordsPage = lazy(() => import('./pages/RecordsPage'));
const ResultPage = lazy(() => import('./pages/ResultPage'));
const MistakesPage = lazy(() => import('./pages/MistakesPage'));
const QuestionPage = lazy(() => import('./pages/QuestionPage'));
const CardsPage = lazy(() => import('./pages/CardsPage'));
const StudyPage = lazy(() => import('./pages/StudyPage'));
const CardEditorPage = lazy(() => import('./pages/CardEditorPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));

/** 滚动位置按路径记住：回到同一页面时原地恢复，不会跳回最上面 */
function ScrollToTop() {
  const location = useLocation();
  const path = location.pathname;

  useEffect(() => {
    if (location.hash) return;
    const key = `kaoyan.scroll.${path}`;
    const saved = sessionStorage.getItem(key);
    if (saved !== null) {
      const y = Number(saved) || 0;
      const restore = () => window.scrollTo({ top: y });
      requestAnimationFrame(restore);
      window.setTimeout(restore, 120);
      window.setTimeout(restore, 400);
    } else {
      window.scrollTo({ top: 0 });
    }

    let timer = 0;
    const saveNow = () => {
      if (timer) {
        window.clearTimeout(timer);
        timer = 0;
      }
      sessionStorage.setItem(key, String(window.scrollY));
    };
    const schedule = () => {
      if (timer) return;
      timer = window.setTimeout(() => {
        timer = 0;
        sessionStorage.setItem(key, String(window.scrollY));
      }, 250);
    };
    document.addEventListener('click', saveNow, true);
    window.addEventListener('scroll', schedule, { passive: true });
    return () => {
      if (timer) window.clearTimeout(timer);
      document.removeEventListener('click', saveNow, true);
      window.removeEventListener('scroll', schedule);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  return null;
}

function NotFound() {
  return (
    <main className="mx-auto flex min-h-[70dvh] w-full max-w-reading flex-col items-center justify-center px-6 text-center">
      <div className="mb-2 font-serif text-[34px] font-semibold tabular-nums text-foreground">404</div>
      <p className="text-sm text-muted-foreground">页面不存在，或链接已经失效。</p>
      <Link
        to="/"
        className="btn-ink mt-5 inline-flex h-9 items-center justify-center rounded-lg px-4 text-label font-medium"
      >
        回到试卷列表
      </Link>
    </main>
  );
}

export default function App() {
  const { status } = useAuth();

  // 还没确认登录状态：先别渲染页面，否则每个页面都会先撞一次 401
  if (status === 'loading') {
    return (
      <main className="mx-auto w-full max-w-reading px-4 py-10 sm:px-6">
        <LoadingState lines={4} />
      </main>
    );
  }
  if (status === 'out') return <LoginPage />;

  return (
    <>
      <ScrollToTop />
      <OfflineBanner />
      <NoticeHost />
      <SettingsHost />
      <Suspense fallback={<main className="mx-auto w-full max-w-reading px-4 py-4 sm:px-6"><LoadingState lines={5} /></main>}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/roam" element={<RoamPage />} />
        <Route path="/practice/:id" element={<PracticePage />} />
        <Route path="/records" element={<RecordsPage />} />
        <Route path="/records/:id" element={<ResultPage />} />
        <Route path="/mistakes" element={<MistakesPage />} />
        <Route path="/questions/:id" element={<QuestionPage />} />
        <Route path="/cards" element={<CardsPage />} />
        <Route path="/cards/new" element={<CardEditorPage />} />
        <Route path="/cards/:id/edit" element={<CardEditorPage />} />
        <Route path="/study" element={<StudyPage />} />
        <Route path="/study/:id" element={<StudyPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      </Suspense>
    </>
  );
}
