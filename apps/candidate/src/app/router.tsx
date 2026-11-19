import { lazy, Suspense, type ReactNode } from 'react'
import { createBrowserRouter, Navigate, Outlet, useLocation } from 'react-router'
import { Spinner } from '@diu/ui'
import { useAuth } from '../features/auth/store'
import { Shell } from './Shell'
import { Landing } from '../pages/Landing'
import { Forgot, Login, Reset, Signup, Verify } from '../pages/auth'
import { Dashboard } from '../pages/Dashboard'

// The exam route is split out so the landing/sign-up path stays tiny.
const ExamPage = lazy(() => import('../pages/Exam').then((m) => ({ default: m.ExamPage })))
const Precheck = lazy(() => import('../pages/Precheck').then((m) => ({ default: m.Precheck })))
const Submitted = lazy(() => import('../pages/Submitted').then((m) => ({ default: m.Submitted })))
const Result = lazy(() => import('../pages/Result').then((m) => ({ default: m.Result })))

const Loading = () => (
  <div className="grid min-h-[40vh] place-items-center">
    <Spinner />
  </div>
)
const S = ({ children }: { children: ReactNode }) => <Suspense fallback={<Loading />}>{children}</Suspense>

function RequireAuth() {
  const status = useAuth((s) => s.status)
  const loc = useLocation()
  if (status === 'loading') return <Loading />
  if (status === 'signed_out') return <Navigate to="/login" replace state={{ from: loc.pathname }} />
  return <Outlet />
}

export const router = createBrowserRouter([
  {
    element: <Shell />,
    children: [
      { path: '/', element: <Landing /> },
      { path: '/login', element: <Login /> },
      { path: '/signup', element: <Signup /> },
      { path: '/verify', element: <Verify /> },
      { path: '/forgot', element: <Forgot /> },
      { path: '/reset', element: <Reset /> },
      {
        element: <RequireAuth />,
        children: [
          { path: '/dashboard', element: <Dashboard /> },
          {
            path: '/exam/:examId/precheck',
            element: (
              <S>
                <Precheck />
              </S>
            ),
          },
          {
            path: '/submitted',
            element: (
              <S>
                <Submitted />
              </S>
            ),
          },
          {
            path: '/result',
            element: (
              <S>
                <Result />
              </S>
            ),
          },
        ],
      },
    ],
  },
  {
    element: <RequireAuth />,
    children: [
      {
        path: '/exam/:examId',
        element: (
          <S>
            <ExamPage />
          </S>
        ),
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
])
