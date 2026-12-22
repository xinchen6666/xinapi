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
import { CherryStudio, Claude, OpenAI } from '@lobehub/icons'
import { Route, Terminal } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { HeroButtons } from '../hero-buttons'
import { HeroTerminalDemo } from '../hero-terminal-demo'

const clients = [
  {
    name: 'Codex CLI',
    icon: <OpenAI size={20} />,
    href: 'https://developers.openai.com/codex/cli/',
  },
  {
    name: 'Claude Code',
    icon: <Claude.Color size={21} />,
    href: 'https://code.claude.com/docs/',
  },
  {
    name: 'Cherry Studio',
    icon: <CherryStudio.Color size={20} />,
    href: 'https://cherry-ai.com',
  },
  {
    name: 'CC Switch',
    icon: <Terminal className='size-5' />,
    href: 'https://ccswitch.io',
  },
]

function RouteLines() {
  return (
    <svg
      aria-hidden='true'
      className='gateway-lines pointer-events-none absolute inset-0 -z-10 size-full'
      viewBox='0 0 1440 700'
      preserveAspectRatio='none'
      fill='none'
    >
      {Array.from({ length: 28 }, (_, i) => (
        <path
          key={i}
          d={`M -20 ${555 + i * 8} C 320 ${790 + i * 3}, 590 ${700 - i * 8}, 810 ${385 + i * 2} S 1210 ${-85 + i * 11}, 1480 ${115 + i * 9}`}
          stroke='currentColor'
          strokeWidth='0.8'
        />
      ))}
    </svg>
  )
}

export function Hero(props: { isAuthenticated: boolean }) {
  const { t } = useTranslation()
  return (
    <section className='gateway-hero relative isolate overflow-hidden'>
      <RouteLines />
      <div className='gateway-container grid grid-cols-1 items-center gap-8 py-10 sm:gap-10 sm:py-14 lg:grid-cols-[0.96fr_1.04fr] lg:gap-12 lg:py-16 xl:gap-16 xl:py-20'>
        <div className='min-w-0 max-lg:contents'>
          <div className='min-w-0 max-lg:mx-auto max-lg:max-w-2xl max-lg:text-center'>
            <div className='gateway-kicker mb-5 flex items-center gap-2.5 max-lg:justify-center'>
              <Route className='size-[18px] shrink-0' aria-hidden='true' />
              {t('home.hero.eyebrow')}
            </div>
            <h1 className='gateway-headline font-bold text-balance'>
              {t('home.hero.titlePrimary')}{' '}
              <span className='gateway-accent block'>
                {t('home.hero.titleHighlight')}
              </span>
            </h1>
            <p className='gateway-copy mt-5 max-w-[32rem] text-base leading-[1.8] text-pretty max-lg:mx-auto sm:text-[17px]'>
              {t('home.hero.subtitle')}
            </p>
            <div className='mt-8 max-lg:flex max-lg:justify-center max-lg:[&>div]:justify-center'>
              <HeroButtons
                isAuthenticated={props.isAuthenticated}
                placement='hero'
              />
            </div>
          </div>
          <div className='min-w-0 max-lg:order-last max-lg:mx-auto max-lg:w-full max-lg:max-w-2xl max-lg:text-center lg:mt-10 lg:border-t lg:border-current/10 lg:pt-5'>
            <p className='text-muted-foreground mb-2.5 text-xs font-medium'>
              {t('home.hero.ecosystemTitle')}
            </p>
            <div className='grid grid-cols-2 items-center justify-items-center gap-x-2 gap-y-1 sm:flex sm:justify-between lg:max-xl:grid lg:max-xl:justify-items-start'>
              {clients.map((client) => (
                <a
                  key={client.name}
                  href={client.href}
                  target='_blank'
                  rel='noopener noreferrer'
                  className='text-foreground/85 hover:text-foreground focus-visible:outline-ring inline-flex min-h-10 items-center gap-1.5 rounded-md text-[13px] font-semibold tracking-tight underline-offset-4 hover:underline focus-visible:outline-2'
                >
                  <span aria-hidden='true'>{client.icon}</span>
                  {client.name}
                </a>
              ))}
            </div>
          </div>
        </div>
        <HeroTerminalDemo />
      </div>
    </section>
  )
}
