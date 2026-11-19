/** Shared Vitest defaults. Packages spread this into their own config. */
export const vitestPreset = {
  test: {
    globals: false,
    passWithNoTests: true,
    coverage: { provider: 'v8', reporter: ['text', 'json-summary'] },
  },
}
