import { renderToString } from 'react-dom/server'
import { Route, Routes, StaticRouter } from 'react-router'
import { AppTree } from './app/AppTree'
import { Shell } from './app/Shell'
import { Landing } from './pages/Landing'

export { HERO_SIZES, HERO_SRCSET } from './lib/brand'

// The signed-out landing routes (Shell + Landing, as in app/router.tsx), rendered with the router that matches `location`.
function LandingRoutes({ location }: { location: string }) {
  return (
    <StaticRouter location={location}>
      <Routes>
        <Route element={<Shell />}>
          <Route path="/" element={<Landing />} />
        </Route>
      </Routes>
    </StaticRouter>
  )
}

// Build-time only (scripts/prerender.mjs): the landing page, so `/` paints without waiting for the JS bundle.
// The same AppTree as the client; main.tsx hydrates this markup (the auth store's initial state is 'loading' on both sides).
export function render(): string {
  return renderToString(<AppTree router={<LandingRoutes location="/" />} />)
}
