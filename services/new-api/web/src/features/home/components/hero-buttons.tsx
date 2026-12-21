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
import { Link } from '@tanstack/react-router'
import { ArrowRight, ArrowUpRight, BookOpen } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { useTopNavLinks } from '@/hooks/use-top-nav-links'

interface HeroButtonsProps {
  isAuthenticated: boolean
  placement: 'hero' | 'cta'
}

export function HeroButtons(props: HeroButtonsProps) {
  const { t } = useTranslation()
  const links = useTopNavLinks()
  const docs = links.find((link) => link.module === 'docs')
  const catalog = links.find((link) => link.module === 'pricing')
  const hero = props.placement === 'hero'
  const showDashboard =
    props.isAuthenticated && links.some((link) => link.module === 'console')
  const memberPath = hero ? '/keys' : '/usage-logs'
  const memberLabel = hero
    ? t('home.hero.manageKeys')
    : t('home.cta.viewUsageLogs')

  return (
    <div className='flex flex-wrap items-center gap-3 max-sm:justify-center'>
      {(!props.isAuthenticated || showDashboard) && (
        <Button
          className='gateway-primary group text-background h-auto min-h-12 max-w-full rounded-[12px] bg-(--gateway-blue) px-5 text-[15px] font-semibold whitespace-normal hover:brightness-110 max-[460px]:grow [a]:hover:bg-(--gateway-blue)'
          render={<Link to={showDashboard ? '/dashboard' : '/sign-in'} />}
        >
          {props.isAuthenticated
            ? t('Go to Dashboard')
            : t('home.hero.enterConsole')}
          <ArrowRight
            aria-hidden='true'
            className='ms-1 size-4 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5'
          />
        </Button>
      )}
      {(props.isAuthenticated || catalog) && (
        <Button
          variant='outline'
          className='border-foreground/15 bg-background h-auto min-h-12 max-w-full rounded-[12px] px-5 text-[15px] font-semibold whitespace-normal max-[460px]:grow'
          render={<Link to={props.isAuthenticated ? memberPath : '/pricing'} />}
        >
          {props.isAuthenticated ? memberLabel : t('home.hero.modelCatalog')}
        </Button>
      )}
      {hero && docs && (
        <Button
          variant='ghost'
          className='text-muted-foreground hidden min-h-11 rounded-[12px] px-3 sm:inline-flex lg:max-xl:hidden'
          render={
            docs.external ? (
              <a href={docs.href} target='_blank' rel='noopener noreferrer' />
            ) : (
              <Link to={docs.href} />
            )
          }
        >
          <BookOpen className='size-4' aria-hidden='true' />
          {t('Docs')}
          {docs.external && (
            <ArrowUpRight className='size-3.5' aria-hidden='true' />
          )}
        </Button>
      )}
    </div>
  )
}
