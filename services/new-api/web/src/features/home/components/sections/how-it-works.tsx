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
import {
  ArrowUpRight,
  FileCheck2,
  KeyRound,
  TerminalSquare,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

export function HowItWorks() {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const canRead =
    !!user &&
    user.role >= ROLE.ADMIN &&
    hasPermission(
      user,
      ADMIN_PERMISSION_RESOURCES.ACCOUNT_EGRESS,
      ADMIN_PERMISSION_ACTIONS.READ
    )
  const steps = [
    {
      icon: FileCheck2,
      role: t('home.workflow.step1.role'),
      title: t('home.workflow.step1.title'),
      desc: t('home.workflow.step1.desc'),
      visible:
        canRead &&
        hasPermission(
          user,
          ADMIN_PERMISSION_RESOURCES.ACCOUNT_EGRESS,
          ADMIN_PERMISSION_ACTIONS.MANAGE_SOURCES
        ),
      link: <Link to='/account-egress' search={{ section: 'sources' }} />,
      label: t('Sources and nodes'),
    },
    {
      icon: KeyRound,
      role: t('home.workflow.step2.role'),
      title: t('home.workflow.step2.title'),
      desc: t('home.workflow.step2.desc'),
      visible:
        canRead &&
        hasPermission(
          user,
          ADMIN_PERMISSION_RESOURCES.ACCOUNT_EGRESS,
          ADMIN_PERMISSION_ACTIONS.AUTHORIZE
        ),
      link: <Link to='/account-authorization' />,
      label: t('Authorization center'),
    },
    {
      icon: TerminalSquare,
      role: t('home.workflow.step3.role'),
      title: t('home.workflow.step3.title'),
      desc: t('home.workflow.step3.desc'),
      visible: !!user,
      link: <Link to='/keys' />,
      label: t('home.hero.manageKeys'),
    },
  ]
  return (
    <section
      className='bg-muted/35 border-y py-14 sm:py-20'
      aria-labelledby='workflow-title'
    >
      <div className='gateway-container'>
        <p className='gateway-kicker'>{t('home.workflow.sectionEyebrow')}</p>
        <h2 id='workflow-title' className='gateway-heading'>
          {t('home.workflow.sectionTitle')}
        </h2>
        <p className='gateway-copy mt-4 max-w-2xl leading-7'>
          {t('home.workflow.sectionDesc')}
        </p>
        <ol className='mt-10 grid gap-8 md:grid-cols-3 md:gap-10'>
          {steps.map(({ icon: Icon, ...step }, i) => (
            <li key={step.title} className='relative min-w-0 ps-14 md:ps-0'>
              <div className='absolute start-0 top-0 flex w-full items-center gap-4 md:relative md:mb-6'>
                <span className='gateway-accent bg-background grid size-10 place-items-center rounded-[12px] border shadow-xs'>
                  <Icon aria-hidden='true' className='size-5' />
                </span>
                {i < steps.length - 1 && (
                  <span
                    aria-hidden='true'
                    className='border-border hidden grow border-t border-dashed md:block'
                  />
                )}
              </div>
              <p className='gateway-accent text-xs font-semibold'>
                0{i + 1}{' '}
                <span className='px-1.5' aria-hidden='true'>
                  /
                </span>{' '}
                {step.role}
              </p>
              <h3 className='mt-2 text-lg font-semibold text-balance'>
                {step.title}
              </h3>
              <p className='gateway-copy mt-3 text-sm leading-6'>{step.desc}</p>
              {step.visible && (
                <Button
                  variant='link'
                  className='gateway-accent mt-3 h-auto min-h-10 max-w-full px-0 text-start whitespace-normal'
                  render={step.link}
                >
                  {step.label}
                  <ArrowUpRight aria-hidden='true' />
                </Button>
              )}
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
