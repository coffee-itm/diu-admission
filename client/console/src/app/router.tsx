import { lazy, Suspense, type ReactNode } from 'react'
import { createBrowserRouter, Navigate, Outlet, useLocation } from 'react-router'
import { Spinner } from '@diu/ui'
import { useAuth } from '../lib/auth'
import { Shell } from './Shell'
import { Login } from './Login'
import { AcceptInvite } from './AcceptInvite'
import { Home } from '../pages/Home'

const L = <T,>(f: () => Promise<T>, name: keyof T) =>
  lazy(() => f().then((m) => ({ default: m[name] as unknown as React.ComponentType })))
const QuestionList = L(() => import('../pages/Questions'), 'QuestionList')
const QuestionEditor = L(() => import('../pages/Questions'), 'QuestionEditor')
const QuestionDetail = L(() => import('../pages/Questions'), 'QuestionDetail')
const ReviewQueue = L(() => import('../pages/Questions'), 'ReviewQueue')
const ExamList = L(() => import('../pages/Exams'), 'ExamList')
const ExamBuilder = L(() => import('../pages/Exams'), 'ExamBuilder')
const ExamDetail = L(() => import('../pages/Exams'), 'ExamDetail')
const Live = L(() => import('../pages/Live'), 'Live')
const IntegrityList = L(() => import('../pages/Integrity'), 'IntegrityList')
const IntegrityDetail = L(() => import('../pages/Integrity'), 'IntegrityDetail')
const Results = L(() => import('../pages/Results'), 'Results')
const Analytics = L(() => import('../pages/Analytics'), 'Analytics')
const Users = L(() => import('../pages/Users'), 'Users')
const Org = L(() => import('../pages/Org'), 'Org')
const Settings = L(() => import('../pages/System'), 'Settings')
const Audit = L(() => import('../pages/System'), 'Audit')
const Health = L(() => import('../pages/System'), 'Health')
const Gallery = L(() => import('../pages/System'), 'Gallery')
const AskData = L(() => import('../pages/ai'), 'AskData')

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
  if (status === 'signed_out') return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />
  return <Outlet />
}

const page = (path: string, el: ReactNode) => ({ path, element: <S>{el}</S> })

export const router = createBrowserRouter(
  [
    { path: '/login', element: <Login /> },
    { path: '/accept-invite', element: <AcceptInvite /> },
    {
      element: <RequireAuth />,
      children: [
        {
          element: <Shell />,
          children: [
            { path: '/', element: <Home /> },
            page('/questions', <QuestionList />),
            page('/questions/new', <QuestionEditor />),
            page('/questions/:id', <QuestionDetail />),
            page('/questions/:id/edit', <QuestionEditor />),
            page('/reviews', <ReviewQueue />),
            page('/exams', <ExamList />),
            page('/exams/new', <ExamBuilder />),
            page('/exams/:id', <ExamDetail />),
            page('/exams/:id/edit', <ExamBuilder />),
            page('/live', <Live />),
            page('/integrity', <IntegrityList />),
            page('/integrity/:id', <IntegrityDetail />),
            page('/results', <Results />),
            page('/analytics', <Analytics />),
            page('/ask', <AskData />),
            page('/users', <Users />),
            page('/org', <Org />),
            page('/settings', <Settings />),
            page('/audit', <Audit />),
            page('/health', <Health />),
            page('/gallery', <Gallery />),
          ],
        },
      ],
    },
    { path: '*', element: <Navigate to="/" replace /> },
  ],
  { basename: import.meta.env.BASE_URL.replace(/\/$/, '') || '/' },
)
