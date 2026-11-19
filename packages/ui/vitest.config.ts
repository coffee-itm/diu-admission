import { defineConfig } from 'vitest/config'

// `css.include` makes `?raw` token imports return the real stylesheet text (the contrast gate parses it).
export default defineConfig({ test: { passWithNoTests: true, css: { include: [/tokens\/.*\.css/] } } })
