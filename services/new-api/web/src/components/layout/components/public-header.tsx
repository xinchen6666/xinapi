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
import { Link, useNavigate, useRouterState } from '@tanstack/react-router'
import { ArrowUpRight, Menu, X } from 'lucide-react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import {
  sideDrawerContentClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { LanguageSwitcher } from '@/components/language-switcher'
import { NotificationPopover } from '@/components/notification-popover'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { ThemeSwitch } from '@/components/theme-switch'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { SystemUpdateAction } from '@/features/system-update/system-update-action'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useNotifications } from '@/hooks/use-notifications'
import { useSystemConfig } from '@/hooks/use-system-config'
import { useTopNavLinks } from '@/hooks/use-top-nav-links'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { defaultTopNavLinks } from '../config/top-nav.config'
import type { TopNavLink } from '../types'
import { HeaderLogo } from './header-logo'

const AUTH_PROMPT_SECONDS = 5

type AuthPromptTarget = {
  title: string
  href: string
}

export interface PublicHeaderProps {
  navLinks?: TopNavLink[]
  mobileLinks?: TopNavLink[]
  navContent?: React.ReactNode
  showThemeSwitch?: boolean
  showLanguageSwitcher?: boolean
  logo?: React.ReactNode
  siteName?: string
  homeUrl?: string
  leftContent?: React.ReactNode
  rightContent?: React.ReactNode
  showNavigation?: boolean
  showAuthButtons?: boolean
  showNotifications?: boolean
  className?: string
}

export function PublicHeader(props: PublicHeaderProps) {
  const {
    navLinks = defaultTopNavLinks,
    showThemeSwitch = true,
    showLanguageSwitcher = true,
    logo: customLogo,
    siteName: customSiteName,
    homeUrl = '/',
    showAuthButtons = true,
    showNotifications = true,
  } = props

  const { t } = useTranslation()
  const navigate = useNavigate()
  const desktop = useMediaQuery('(min-width: 75rem)')
  const [mobileOpen, setMobileOpen] = useState(false)
  const [authPromptTarget, setAuthPromptTarget] =
    useState<AuthPromptTarget | null>(null)
  const [authPromptSecondsLeft, setAuthPromptSecondsLeft] =
    useState(AUTH_PROMPT_SECONDS)
  const user = useAuthStore((state) => state.auth.user)
  const {
    systemName,
    logo: systemLogo,
    loading,
    logoLoaded,
  } = useSystemConfig()
  const dynamicLinks = useTopNavLinks()
  const notifications = useNotifications()
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const isAuthenticated = !!user
  const displaySiteName = customSiteName || systemName
  const links = dynamicLinks.length > 0 ? dynamicLinks : navLinks
  const mobileLinks = props.mobileLinks ?? links
  const showNavigation = props.showNavigation !== false
  const showMenu = showNavigation && mobileLinks.length > 0

  let logoContent: ReactNode = (
    <HeaderLogo
      src={systemLogo}
      loading={loading}
      logoLoaded={logoLoaded}
      className='size-full rounded-lg object-contain'
    />
  )
  if (customLogo) logoContent = customLogo
  if (loading) logoContent = <Skeleton className='size-full rounded-lg' />

  let authContent = (
    <Button
      size='sm'
      className='bg-foreground text-background [a]:hover:bg-foreground/85 h-9 rounded-[10px] px-4 text-sm'
      render={<Link to='/sign-in' />}
    >
      {t('Sign in')}
    </Button>
  )
  if (isAuthenticated) authContent = <ProfileDropdown />
  if (loading) authContent = <Skeleton className='h-8 w-20 rounded-lg' />

  useEffect(() => {
    if (desktop) setMobileOpen(false)
  }, [desktop])

  useEffect(() => {
    if (!authPromptTarget) return

    const intervalId = window.setInterval(() => {
      setAuthPromptSecondsLeft((seconds) => Math.max(seconds - 1, 0))
    }, 1000)

    const timeoutId = window.setTimeout(() => {
      const redirect = authPromptTarget.href
      setAuthPromptTarget(null)
      navigate({ to: '/sign-in', search: { redirect } })
    }, AUTH_PROMPT_SECONDS * 1000)

    return () => {
      window.clearInterval(intervalId)
      window.clearTimeout(timeoutId)
    }
  }, [authPromptTarget, navigate])

  const closeAuthPrompt = useCallback(() => {
    setAuthPromptTarget(null)
    setAuthPromptSecondsLeft(AUTH_PROMPT_SECONDS)
  }, [])

  const navigateToSignIn = useCallback(() => {
    const redirect = authPromptTarget?.href || '/'
    setAuthPromptTarget(null)
    navigate({ to: '/sign-in', search: { redirect } })
  }, [authPromptTarget?.href, navigate])

  const handleNavLinkClick = useCallback(
    (
      event: React.MouseEvent<HTMLAnchorElement>,
      link: TopNavLink,
      closeMobile = false
    ) => {
      if (link.disabled) {
        event.preventDefault()
        return
      }

      if (closeMobile) setMobileOpen(false)
      if (link.requiresAuth && !isAuthenticated) {
        event.preventDefault()
        setAuthPromptSecondsLeft(AUTH_PROMPT_SECONDS)
        setAuthPromptTarget({
          title: t(link.title),
          href: link.href,
        })
      }
    },
    [isAuthenticated, t]
  )

  const renderLink = (link: TopNavLink, mobile: boolean) => {
    const active = pathname === link.href
    const className = cn(
      'flex min-w-0 items-center gap-1 rounded-[9px] font-medium transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring',
      mobile
        ? 'min-h-12 px-3 text-base'
        : 'px-2 py-2 text-[13px] xl:px-2.5 xl:text-sm',
      active ? 'bg-accent text-accent-foreground' : 'text-muted-foreground',
      link.disabled && 'pointer-events-none opacity-50'
    )
    const key = `${link.title}:${link.href}`
    const label = (
      <span className={mobile ? 'wrap-anywhere' : 'truncate'}>
        {t(link.title)}
      </span>
    )
    if (link.external) {
      return (
        <a
          key={key}
          href={link.href}
          className={className}
          title={t(link.title)}
          target='_blank'
          rel='noopener noreferrer'
          aria-disabled={link.disabled}
          tabIndex={link.disabled ? -1 : undefined}
          onClick={(event) => handleNavLinkClick(event, link, mobile)}
        >
          {label}
          <ArrowUpRight aria-hidden='true' className='size-3.5 shrink-0' />
        </a>
      )
    }
    return (
      <Link
        key={key}
        to={link.href}
        title={t(link.title)}
        disabled={link.disabled}
        className={className}
        aria-current={active ? 'page' : undefined}
        onClick={(event) => handleNavLinkClick(event, link, mobile)}
      >
        {label}
      </Link>
    )
  }

  return (
    <>
      <header
        className={cn(
          'bg-background/95 supports-backdrop-filter:bg-background/85 fixed inset-x-0 top-0 z-50 h-16 border-b backdrop-blur-xl',
          props.className
        )}
      >
        <div className='mx-auto flex h-16 max-w-[1248px] items-center gap-2 px-4 sm:px-7 lg:gap-4 lg:px-10'>
          <div className='@container/system-brand flex min-w-0 flex-1 items-center gap-1'>
            <Link
              to={homeUrl}
              className='group flex min-w-0 items-center gap-2.5'
              aria-label={displaySiteName}
            >
              <div className='flex size-8 shrink-0 items-center justify-center'>
                {logoContent}
              </div>
              <span
                className='max-w-48 truncate text-lg font-bold tracking-tight'
                title={displaySiteName}
              >
                {loading ? <Skeleton className='h-4 w-16' /> : displaySiteName}
              </span>
            </Link>
            <SystemUpdateAction presentation='version' />
          </div>
          {showNavigation && desktop && (
            <nav className='flex max-w-[63%] min-w-0 items-center gap-0.5'>
              {links.map((link) => renderLink(link, false))}
            </nav>
          )}
          <div className='flex shrink-0 items-center gap-0.5 lg:min-w-fit lg:flex-1 lg:justify-end lg:gap-1'>
            {showLanguageSwitcher && <LanguageSwitcher />}
            {showThemeSwitch && <ThemeSwitch />}
            {showNotifications && (
              <NotificationPopover
                open={notifications.popoverOpen}
                onOpenChange={notifications.setPopoverOpen}
                unreadCount={notifications.unreadCount}
                activeTab={notifications.activeTab}
                onTabChange={notifications.setActiveTab}
                notice={notifications.notice}
                announcements={notifications.announcements}
                loading={notifications.loading}
              />
            )}
            {showAuthButtons && (
              <div
                className={cn(
                  'ms-1 items-center sm:ms-3',
                  isAuthenticated || desktop || !showMenu ? 'flex' : 'hidden'
                )}
              >
                {authContent}
              </div>
            )}
            {showMenu && !desktop && (
              <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
                <SheetTrigger
                  render={
                    <Button
                      variant='ghost'
                      size='icon-lg'
                      aria-label={t('Toggle navigation menu')}
                    />
                  }
                >
                  <Menu aria-hidden='true' className='size-5' />
                </SheetTrigger>
                <SheetContent
                  className={sideDrawerContentClassName('w-[min(90vw,22rem)]')}
                  showCloseButton={false}
                >
                  <SheetHeader
                    className={sideDrawerHeaderClassName(
                      'flex-row items-center justify-between gap-3'
                    )}
                  >
                    <SheetTitle className='min-w-0 truncate'>
                      {displaySiteName}
                    </SheetTitle>
                    <SheetClose
                      render={
                        <Button
                          size='icon-lg'
                          variant='ghost'
                          aria-label={t('Close')}
                        />
                      }
                    >
                      <X aria-hidden='true' className='size-5' />
                    </SheetClose>
                  </SheetHeader>
                  <nav className={sideDrawerFormClassName('gap-1')}>
                    {mobileLinks.map((link) => renderLink(link, true))}
                    {showAuthButtons && !isAuthenticated && (
                      <Button
                        className='bg-foreground text-background [a]:hover:bg-foreground/85 mt-auto h-11 w-full rounded-[10px]'
                        onClick={() => setMobileOpen(false)}
                        render={<Link to='/sign-in' />}
                      >
                        {t('Sign in')}
                      </Button>
                    )}
                  </nav>
                </SheetContent>
              </Sheet>
            )}
          </div>
        </div>
      </header>

      <Dialog
        open={!!authPromptTarget}
        onOpenChange={(open) => {
          if (!open) {
            closeAuthPrompt()
          }
        }}
        title={t('Sign in required')}
        description={t('Please sign in to view {{module}}.', {
          module: authPromptTarget?.title || '',
        })}
        contentClassName='sm:max-w-md'
        contentHeight='auto'
        footer={
          <>
            <Button variant='outline' onClick={closeAuthPrompt}>
              {t('Cancel')}
            </Button>
            <Button onClick={navigateToSignIn}>{t('Sign in now')}</Button>
          </>
        }
      >
        <div className='bg-muted/40 text-muted-foreground rounded-lg px-3 py-2 text-sm'>
          {t('Redirecting to sign in in {{seconds}} seconds.', {
            seconds: authPromptSecondsLeft,
          })}
        </div>
      </Dialog>
    </>
  )
}
