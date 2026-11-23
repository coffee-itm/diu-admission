import React from 'react'
void React
import { Body, Button, Container, Head, Heading, Hr, Html, Preview, Section, Text } from '@react-email/components'
import { render } from '@react-email/render'
import type { ReactNode } from 'react'

// React Email templates (§6.2). By default no score is ever put in an email (§11.7 step 3).
export type TemplateName = 'otp_verify' | 'otp_reset' | 'invite' | 'result_available' | 'disqualified' | 'smtp_test'

const brand = { name: 'DIU Admission', org: 'Daffodil International University', primary: '#1d4ed8' }

const styles = {
  body: {
    backgroundColor: '#f4f6fb',
    fontFamily: 'Inter, -apple-system, Segoe UI, Roboto, Arial, sans-serif',
    margin: 0,
    padding: '24px 0',
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 12,
    padding: '32px',
    maxWidth: 520,
    margin: '0 auto',
    border: '1px solid #e5e7eb',
  },
  h1: { fontSize: 20, fontWeight: 700, color: '#0f172a', margin: '0 0 12px' },
  p: { fontSize: 15, lineHeight: '24px', color: '#334155', margin: '0 0 12px' },
  code: {
    fontSize: 32,
    letterSpacing: 8,
    fontWeight: 700,
    color: '#0f172a',
    fontFamily: 'JetBrains Mono, Menlo, monospace',
    textAlign: 'center' as const,
    padding: '16px 0',
    margin: 0,
  },
  button: {
    backgroundColor: brand.primary,
    color: '#ffffff',
    padding: '12px 20px',
    borderRadius: 8,
    fontWeight: 600,
    fontSize: 15,
    textDecoration: 'none',
  },
  muted: { fontSize: 12, color: '#64748b', margin: '0' },
}

function Layout({ preview, children }: { preview: string; children: ReactNode }) {
  return (
    <Html lang="en">
      <Head />
      <Preview>{preview}</Preview>
      <Body style={styles.body}>
        <Container style={styles.card}>
          <Text style={{ ...styles.muted, fontWeight: 600, color: brand.primary, marginBottom: 16 }}>{brand.name}</Text>
          {children}
          <Hr style={{ borderColor: '#e5e7eb', margin: '24px 0 16px' }} />
          <Text style={styles.muted}>
            {brand.org} · This is an automated message. Never share your codes or password with anyone — staff will
            never ask for them.
          </Text>
        </Container>
      </Body>
    </Html>
  )
}

type Data = Record<string, unknown>
const s = (v: unknown, d = '') => (typeof v === 'string' || typeof v === 'number' ? String(v) : d)

const templates: Record<TemplateName, (d: Data) => { subject: string; node: ReactNode; text: string }> = {
  otp_verify: (d) => ({
    subject: `${s(d.code)} is your DIU Admission verification code`,
    text: `Your verification code is ${s(d.code)}. It expires in ${s(d.minutes, '10')} minutes.`,
    node: (
      <Layout preview={`Your code: ${s(d.code)}`}>
        <Heading style={styles.h1}>Verify your email</Heading>
        <Text style={styles.p}>Hi {s(d.name, 'there')}, use this code to verify your email address:</Text>
        <Section>
          <Text style={styles.code}>{s(d.code)}</Text>
        </Section>
        <Text style={styles.p}>
          It expires in {s(d.minutes, '10')} minutes. If you didn&apos;t create an account, ignore this email.
        </Text>
      </Layout>
    ),
  }),
  otp_reset: (d) => ({
    subject: `${s(d.code)} is your DIU Admission password reset code`,
    text: `Your password reset code is ${s(d.code)}. It expires in ${s(d.minutes, '10')} minutes.`,
    node: (
      <Layout preview={`Reset code: ${s(d.code)}`}>
        <Heading style={styles.h1}>Reset your password</Heading>
        <Text style={styles.p}>Hi {s(d.name, 'there')}, use this code to reset your password:</Text>
        <Section>
          <Text style={styles.code}>{s(d.code)}</Text>
        </Section>
        <Text style={styles.p}>
          It expires in {s(d.minutes, '10')} minutes. Resetting signs you out of every device.
        </Text>
      </Layout>
    ),
  }),
  invite: (d) => ({
    subject: `You're invited to the DIU Admission console`,
    text: `You've been invited as ${s(d.role)}. Accept within ${s(d.hours, '72')} hours: ${s(d.url)}`,
    node: (
      <Layout preview="Your staff invitation">
        <Heading style={styles.h1}>You&apos;re invited</Heading>
        <Text style={styles.p}>
          Hi {s(d.name, 'there')}, you&apos;ve been invited to the DIU Admission console as{' '}
          <strong>{s(d.role).replace('_', ' ')}</strong>.
        </Text>
        <Section style={{ padding: '8px 0 16px' }}>
          <Button href={s(d.url)} style={styles.button}>
            Accept invitation
          </Button>
        </Section>
        <Text style={styles.p}>This single-use link expires in {s(d.hours, '72')} hours.</Text>
      </Layout>
    ),
  }),
  result_available: (d) => ({
    subject: `Your ${s(d.examTitle, 'admission test')} result is available`,
    text: `Your result is available. Sign in to see it: ${s(d.portalUrl)}`,
    node: (
      <Layout preview="Your result is available">
        <Heading style={styles.h1}>Your result is available</Heading>
        <Text style={styles.p}>
          Hi {s(d.name, 'there')}, results for {s(d.examTitle, 'the admission test')} have been published.
        </Text>
        <Section style={{ padding: '8px 0 16px' }}>
          <Button href={s(d.portalUrl)} style={styles.button}>
            Sign in to view
          </Button>
        </Section>
        <Text style={styles.p}>For your privacy, scores are only shown in the portal.</Text>
      </Layout>
    ),
  }),
  disqualified: (d) => ({
    subject: `Update on your ${s(d.examTitle, 'admission test')}`,
    text: `An update about your exam is available in the portal: ${s(d.portalUrl)}`,
    node: (
      <Layout preview="An update about your exam">
        <Heading style={styles.h1}>An update about your exam</Heading>
        <Text style={styles.p}>
          Hi {s(d.name, 'there')}, an update about your {s(d.examTitle, 'admission test')} is available in the portal.
        </Text>
        <Section style={{ padding: '8px 0 16px' }}>
          <Button href={s(d.portalUrl)} style={styles.button}>
            Sign in to view
          </Button>
        </Section>
      </Layout>
    ),
  }),
  smtp_test: () => ({
    subject: 'DIU Admission — SMTP test',
    text: 'SMTP is configured correctly.',
    node: (
      <Layout preview="SMTP test">
        <Heading style={styles.h1}>It works</Heading>
        <Text style={styles.p}>Email delivery from DIU Admission is configured correctly.</Text>
      </Layout>
    ),
  }),
}

export async function renderEmail(name: TemplateName, data: Data) {
  const t = templates[name]
  if (!t) throw new Error(`Unknown email template ${name}`)
  const out = t(data)
  return { subject: out.subject, html: await render(out.node), text: out.text }
}

export const TEMPLATE_NAMES = Object.keys(templates) as TemplateName[]
