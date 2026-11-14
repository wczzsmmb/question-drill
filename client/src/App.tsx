import { useEffect } from 'react';
import { Route, Routes, useLocation, Link } from 'react-router-dom';
import { OfflineBanner } from './components/Layout';
import { lazy, Suspense } from 'react';
import { LoadingState } from './components/ui/states';

const HomePage = lazy(() => import('./pages/HomePage'));
const PaperPage = lazy(() => import('./pages/PaperPage'));
const PracticePage = lazy(() => import('./pages/PracticePage'));
const RecordsPage = lazy(() => import('./pages/RecordsPage'));
const ResultPage = lazy(() => import('./pages/ResultPage'));
const MistakesPage = lazy(() => import('./pages/MistakesPage'));
const CardsPage = lazy(() => import('./pages/CardsPage'));
const StudyPage = lazy(() => import('./pages/StudyPage'));
const CardEditorPage = lazy(() => import('./pages/CardEditorPage'));
const AdminPage = lazy(() => import('./pages/AdminPage'));
const AdminPaperPage = lazy(() => import('./pages/AdminPaperPage'));
const AdminQuestionPage = lazy(() => import('./pages/AdminQuestionPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const StatsPage = lazy(() => import('./pages/StatsPage'));
const SourceReviewPage = lazy(() => import('./pages/SourceReviewPage'));
const SourceQuestionPage = lazy(() => import('./pages/SourceQuestionPage'));
const ReviewQueuePage = lazy(() => import('./pages/ReviewQueuePage'));

function ScrollToTop() {
  const location = useLocation();
  useEffect(() => {
    if (!location.hash) window.scrollTo({ top: 0 });
  }, [location.pathname]);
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
  return (
    <>
      <ScrollToTop />
      <OfflineBanner />
      <Suspense fallback={<main className="mx-auto w-full max-w-reading px-4 py-4 sm:px-6"><LoadingState lines={5} /></main>}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/papers/:id" element={<PaperPage />} />
        <Route path="/practice/:id" element={<PracticePage />} />
        <Route path="/records" element={<RecordsPage />} />
        <Route path="/records/:id" element={<ResultPage />} />
        <Route path="/mistakes" element={<MistakesPage />} />
        <Route path="/cards" element={<CardsPage />} />
        <Route path="/cards/new" element={<CardEditorPage />} />
        <Route path="/cards/:id/edit" element={<CardEditorPage />} />
        <Route path="/study" element={<StudyPage />} />
        <Route path="/study/:id" element={<StudyPage />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route path="/admin/papers/:id" element={<AdminPaperPage />} />
        <Route path="/admin/questions/:id" element={<AdminQuestionPage />} />
        <Route path="/admin/source" element={<SourceReviewPage />} />
        <Route path="/admin/source/:id" element={<SourceQuestionPage />} />
        <Route path="/review" element={<ReviewQueuePage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/stats" element={<StatsPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      </Suspense>
    </>
  );
}
