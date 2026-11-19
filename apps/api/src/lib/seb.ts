// Safe Exam Browser config template (§12.3, infra/seb). Plain (unencrypted) .seb = XML plist. The Dean opens it in
// SEB Config Tool, optionally encrypts it, and copies the resulting Config Key into the exam.
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const b = (k: string, v: boolean) => `\t<key>${k}</key>\n\t<${v}/>`
const s = (k: string, v: string) => `\t<key>${k}</key>\n\t<string>${esc(v)}</string>`
const i = (k: string, v: number) => `\t<key>${k}</key>\n\t<integer>${v}</integer>`

export function sebConfig(opts: {
  startUrl: string
  allowedOrigin: string
  hashedQuitPassword?: string
  examTitle: string
}) {
  const host = new URL(opts.allowedOrigin).host.replace(/\./g, '\\.')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${s('originatorVersion', `DIU Admission — ${opts.examTitle}`)}
${s('startURL', opts.startUrl)}
${b('sendBrowserExamKey', true)}
${b('allowQuit', !!opts.hashedQuitPassword)}
${opts.hashedQuitPassword ? s('hashedQuitPassword', opts.hashedQuitPassword) : ''}
${i('browserViewMode', 1)}
${b('enableBrowserWindowToolbar', false)}
${b('allowBrowsingBackForward', false)}
${b('newBrowserWindowByLinkPolicy', false)}
${b('enablePrintScreen', false)}
${b('allowScreenSharing', false)}
${b('allowVirtualMachine', false)}
${b('allowSpellCheck', false)}
${b('allowDictionaryLookup', false)}
${b('allowDownUploads', false)}
${b('enableClipboard', false)}
${b('allowSiri', false)}
${b('allowDictation', false)}
${b('enableRightMouse', false)}
${b('examSessionClearCookiesOnStart', true)}
${b('examSessionClearCookiesOnEnd', true)}
${b('URLFilterEnable', true)}
${b('URLFilterEnableContentFilter', false)}
\t<key>URLFilterRules</key>
\t<array>
\t\t<dict>
${b('active', true).replace(/^\t/gm, '\t\t\t')}
${b('regex', true).replace(/^\t/gm, '\t\t\t')}
${s('expression', `^https?://${host}(/.*)?$`).replace(/^\t/gm, '\t\t\t')}
${i('action', 1).replace(/^\t/gm, '\t\t\t')}
\t\t</dict>
\t</array>
</dict>
</plist>
`
}
