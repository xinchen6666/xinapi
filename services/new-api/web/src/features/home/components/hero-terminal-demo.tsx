/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { ArrowDownLeft, ArrowUpRight, TerminalSquare } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useStatus } from '@/hooks/use-status'
import { isHttpUrl } from '@/lib/content-format'

const demos = [
  {
    label: 'SSE',
    path: '/v1/responses',
    body: { model: '$MODEL', input: 'Hello!', stream: true },
    response:
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Hello!"}',
  },
  {
    label: 'WebSocket',
    path: '/v1/responses',
    body: { type: 'response.create', model: '$MODEL', input: 'Hello!' },
    response:
      '{"type":"response.completed",\n "response":{"status":"completed"}}',
  },
  {
    label: 'Chat',
    path: '/v1/chat/completions',
    body: { model: '$MODEL', messages: [{ role: 'user', content: 'Hello!' }] },
    response:
      '{"choices":[{"message":{\n  "role":"assistant", "content":"Hello!"}}]}',
  },
  {
    label: 'Messages',
    path: '/v1/messages',
    body: {
      model: '$MODEL',
      max_tokens: 64,
      messages: [{ role: 'user', content: 'Hello!' }],
    },
    response:
      '{"type":"message", "content":[\n  {"type":"text", "text":"Hello!"}]}',
  },
] as const

type Demo = (typeof demos)[number]

// Only environment variable names enter the shell example, never the configured host or a member key.
function requestExample(demo: Demo): string {
  const fields = Object.entries(demo.body).map(
    ([key, value]) => `  "${key}": ${JSON.stringify(value)}`
  )
  const payload = ['{', fields.join(',\n'), '}', 'JSON'].join('\n')
  if (demo.label === 'WebSocket') {
    return [
      `wscat -c "$WS_URL${demo.path}" -w 10`,
      '-H "Authorization: Bearer $API_KEY"',
      `-x "$(cat <<JSON\n${payload}\n)"`,
    ].join(' \\\n  ')
  }
  const headers =
    demo.label === 'Messages'
      ? ['-H "x-api-key: $API_KEY"', '-H "anthropic-version: 2023-06-01"']
      : ['-H "Authorization: Bearer $API_KEY"']
  const flags = demo.label === 'SSE' ? '-N ' : ''
  return [
    `curl ${flags}"$BASE_URL${demo.path}"`,
    ...headers,
    ...(demo.label === 'SSE' ? ['-H "Accept: text/event-stream"'] : []),
    `--json @- <<JSON\n${payload}`,
  ].join(' \\\n  ')
}

const exampleToken =
  /"[^"\n]*"|\b(?:wscat|curl|true|64|JSON|event|data)\b|--json|-H|-N|-x|-c/g

function ExampleCode(props: { value: string }) {
  const segments = []
  let cursor = 0
  for (const match of props.value.matchAll(exampleToken)) {
    const part = match[0]
    segments.push(props.value.slice(cursor, match.index))
    cursor = match.index + part.length
    let tone = 'text-violet-300'
    if (part.startsWith('"')) {
      tone = props.value[cursor] === ':' ? 'text-sky-300' : 'text-emerald-200'
    } else if (part === 'curl' || part === 'wscat') {
      tone = 'text-blue-300 font-semibold'
    }
    segments.push(
      <span key={match.index} className={tone}>
        {part}
      </span>
    )
  }
  return (
    <pre className='m-0 min-w-0 font-mono text-[12px] leading-[1.75] break-words whitespace-pre-wrap text-slate-200 sm:text-[13px]'>
      <code className='wrap-anywhere'>
        {segments}
        {props.value.slice(cursor)}
      </code>
    </pre>
  )
}

export function HeroTerminalDemo() {
  const { t } = useTranslation()
  const { status } = useStatus()
  const configured =
    typeof status?.server_address === 'string'
      ? status.server_address.trim()
      : ''
  const endpoint = new URL(
    isHttpUrl(configured) ? configured : window.location.origin
  )
  const prefix = endpoint.pathname
    .replace(/\/+$/, '')
    .replace(/\/v1(?:\/chat\/completions|\/responses|\/messages)?$/, '')
  const address = endpoint.origin + prefix
  return (
    <div className='gateway-terminal mx-auto w-full max-w-2xl min-w-0 overflow-hidden rounded-[20px] text-slate-100'>
      <Tabs defaultValue={demos[0].label} className='gap-0'>
        <div className='flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3 sm:px-6'>
          <div className='flex items-center gap-2 text-sm font-medium'>
            <TerminalSquare
              className='size-[18px] text-sky-300'
              aria-hidden='true'
            />
            {t('home.terminal.example')}
          </div>
          <span
            className='flex items-center gap-2 font-mono text-[11px] text-slate-300'
            dir='ltr'
          >
            <span
              className='size-1.5 rounded-full bg-emerald-300'
              aria-hidden='true'
            />
            new-api → cpr
          </span>
        </div>
        <TabsList
          variant='line'
          className='h-auto! w-full justify-start gap-0 border-b border-white/10 px-2 py-0 sm:gap-2 sm:px-4'
          aria-label={t('home.terminal.example')}
        >
          {demos.map((demo) => (
            <TabsTrigger
              key={demo.label}
              value={demo.label}
              className='h-11 min-w-0 flex-auto rounded-none px-1.5 text-xs font-medium text-slate-300 group-data-horizontal/tabs:after:bottom-0 group-data-[variant=line]/tabs-list:after:bg-sky-300 hover:text-white focus-visible:ring-inset data-active:text-white max-[360px]:px-0.5 max-[360px]:text-[11px] sm:flex-none sm:px-3 sm:text-[13px] dark:text-slate-300 dark:hover:text-white dark:data-active:text-white'
            >
              {demo.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {demos.map((demo) => {
          const request = requestExample(demo)
          const ws = demo.label === 'WebSocket'
          const base = ws ? address.replace(/^http/i, 'ws') : address
          return (
            <TabsContent
              key={demo.label}
              value={demo.label}
              className='min-w-0'
            >
              <div className='px-4 pt-2 pb-4 sm:min-h-[18.25rem] sm:px-6'>
                <div className='mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-slate-300'>
                  <span className='flex items-center gap-2'>
                    <ArrowUpRight
                      className='size-4 text-blue-300'
                      aria-hidden='true'
                    />
                    {t('home.terminal.requestLabel')}
                  </span>
                  <CopyButton
                    value={request}
                    aria-label={t('Copy code')}
                    size='sm'
                    className='h-9 rounded-lg text-xs text-slate-200 hover:bg-white/10 hover:text-white'
                  >
                    {t('Copy code')}
                  </CopyButton>
                </div>
                <ExampleCode value={request} />
              </div>
              <div className='border-y border-white/10 bg-white/4 px-4 py-4 sm:px-6'>
                <div className='mb-2 flex items-center gap-2 text-xs font-semibold text-slate-300'>
                  <ArrowDownLeft
                    className='size-4 shrink-0 text-emerald-300'
                    aria-hidden='true'
                  />
                  {t('home.terminal.responseLabel')}
                  <span className='ms-auto shrink-0 font-mono text-emerald-300'>
                    {ws ? '101 WS' : '200 OK'}
                  </span>
                </div>
                <ExampleCode value={demo.response} />
              </div>
              <div className='flex items-center gap-2 px-4 py-2 text-xs sm:px-6'>
                <code className='shrink-0 text-sky-300'>
                  {ws ? 'WS_URL' : 'BASE_URL'}
                </code>
                <code className='min-w-0 truncate text-slate-300' title={base}>
                  {base}
                </code>
                <CopyButton
                  value={base}
                  aria-label={t('Copy API URL')}
                  className='ms-auto size-9 text-slate-200 hover:bg-white/10 hover:text-white'
                />
              </div>
              <p className='px-4 pb-4 text-xs leading-5 text-slate-300 sm:px-6'>
                {t('home.terminal.hint', { base: ws ? 'WS_URL' : 'BASE_URL' })}
              </p>
            </TabsContent>
          )
        })}
      </Tabs>
    </div>
  )
}
