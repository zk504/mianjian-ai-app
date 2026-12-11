import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth';
import { AppShell } from './Shell';
import { Button, Loading } from './ui';
import { AdminHome, AdminLogs, AdminSettings, AdminUsers, AdminWords } from './pages/AdminPages';
import { HistoryPage } from './pages/History';
import { InterviewChat } from './pages/InterviewChat';
import { InterviewSetup } from './pages/InterviewSetup';
import { Login } from './pages/Login';
import { ReportPage } from './pages/ReportPage';
import { Resumes } from './pages/Resumes';
import { StudentHome } from './pages/StudentHome';

function HomeRedirect() {
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  if (!user) return <Navigate to="/login" replace />;
  return (
    <Navigate
      to={user.roles.some((role) => role === 'operator' || role === 'superadmin') ? '/admin/home' : '/app/home'}
      replace
    />
  );
}

function Protected({ admin }: { admin?: boolean }) {
  const { user, loading, isAdmin } = useAuth();
  if (loading) {
    return (
      <div className="splash">
        <span className="brand-mark large">M</span>
        <Loading />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (admin && !isAdmin) return <Navigate to="/app/home" replace />;
  if (!admin && isAdmin) return <Navigate to="/admin/home" replace />;
  return <AppShell />;
}

function NotFound() {
  return (
    <div className="center-state">
      <h1>页面不存在</h1>
      <Button variant="secondary" onClick={() => (window.location.href = '/')}>
        返回首页
      </Button>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/" element={<HomeRedirect />} />
      <Route path="/app" element={<Protected />}>
        <Route index element={<Navigate to="/app/home" replace />} />
        <Route path="home" element={<StudentHome />} />
        <Route path="resumes" element={<Resumes />} />
        <Route path="interview/new" element={<InterviewSetup />} />
        <Route path="interview/:id" element={<InterviewChat />} />
        <Route path="history" element={<HistoryPage />} />
        <Route path="report/:id" element={<ReportPage />} />
      </Route>
      <Route path="/admin" element={<Protected admin />}>
        <Route index element={<Navigate to="/admin/home" replace />} />
        <Route path="home" element={<AdminHome />} />
        <Route path="users" element={<AdminUsers />} />
        <Route path="logs" element={<AdminLogs />} />
        <Route path="words" element={<AdminWords />} />
        <Route path="settings" element={<AdminSettings />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
