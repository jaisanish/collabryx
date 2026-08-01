import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Home from './pages/Home';
import Login from './pages/Login';
import Signup from './pages/Signup';
import Dashboard from './pages/Dashboard';
import Features from './pages/Features';
import WorkspaceEditor from './pages/WorkspaceEditor';
import Navbar from './components/Navbar';
import { getToken } from './services/api';
import './App.css';

/**
 * Lazily loaded so Three.js is split into its own chunk rather than sitting in the main
 * bundle. It is purely decorative and never renders on the editor route, so people opening
 * a workspace no longer download a 3D library they will not use.
 */
const Background3D = lazy(() => import('./components/Background3D'));

/**
 * Route guards check only for the presence of a token, not its validity — validating it
 * client-side would mean trusting the client. The server rejects expired or forged tokens
 * with a 401, and the Axios response interceptor turns that into a redirect back here.
 * So this is a UX affordance; the actual enforcement is server-side.
 */
const ProtectedRoute = ({ children }: { children: JSX.Element }) => {
  if (!getToken()) {
    return <Navigate to="/login" replace />;
  }
  return children;
};

const GuestRoute = ({ children }: { children: JSX.Element }) => {
  if (getToken()) {
    return <Navigate to="/dashboard" replace />;
  }
  return children;
};

/**
 * The decorative Three.js background runs an O(n^2) neighbour scan every frame. That is
 * fine behind a landing page and wasteful behind a code editor, where it was previously
 * still rendering — the Navbar opted out of editor routes but this did not. Unmounting it
 * disposes the WebGL context and stops the render loop entirely, rather than just hiding it.
 */
const AmbientBackground = () => {
  const { pathname } = useLocation();
  if (pathname.startsWith('/workspace/')) return null;
  // No fallback: it is a background, so rendering nothing until it loads is correct.
  return (
    <Suspense fallback={null}>
      <Background3D />
    </Suspense>
  );
};

function App() {
  return (
    <BrowserRouter>
      <div className="min-h-screen flex flex-col font-sans bg-transparent relative">
        <AmbientBackground />
        <div className="relative z-10 flex-1 flex flex-col min-h-0">
          <Navbar />
          <div className="flex-1 flex flex-col min-h-0">
            <Routes>
              <Route path="/" element={<GuestRoute><Home /></GuestRoute>} />
              <Route path="/features" element={<Features />} />
              <Route path="/login" element={<GuestRoute><Login /></GuestRoute>} />
              <Route path="/signup" element={<GuestRoute><Signup /></GuestRoute>} />
              <Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
              <Route path="/workspace/:id" element={<ProtectedRoute><WorkspaceEditor /></ProtectedRoute>} />
            </Routes>
          </div>
        </div>
      </div>
    </BrowserRouter>
  );
}

export default App;
