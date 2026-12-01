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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { getAccountDetail } from '@/features/account-egress/console-api'
import { OAuthPanel } from '@/features/account-egress/oauth-panel'
import type { AccountOAuthTarget } from '@/features/account-egress/oauth-types'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { accountSupportsOAuth } from './lib/capabilities'

type Props = { accountId?: string; onClearTarget: () => void }

export function AccountAuthorization(props: Props) {
  const userId = useAuthStore((state) => state.auth.user?.id)
  const sessionId = useAuthStore((state) => state.auth.session?.sid ?? '')
  return (
    <AuthorizationWorkspace
      key={`${userId}:${sessionId}`}
      {...props}
      sessionId={sessionId}
    />
  )
}

function AuthorizationWorkspace(props: Props & { sessionId: string }) {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const userId = user?.id
  const queryClient = useQueryClient()
  const [revoked, setRevoked] = useState(false)
  const [startTarget, setStartTarget] = useState<
    AccountOAuthTarget | 'new' | null
  >(null)
  const canAuthorize =
    !!user &&
    !!props.sessionId &&
    user.role >= ROLE.ADMIN &&
    hasPermission(
      user,
      ADMIN_PERMISSION_RESOURCES.ACCOUNT_EGRESS,
      ADMIN_PERMISSION_ACTIONS.READ
    ) &&
    hasPermission(
      user,
      ADMIN_PERMISSION_RESOURCES.ACCOUNT_EGRESS,
      ADMIN_PERMISSION_ACTIONS.AUTHORIZE
    )
  const targetQuery = useQuery({
    queryKey: [
      'account-egress',
      userId,
      'account-detail',
      props.sessionId,
      props.accountId,
    ],
    queryFn: ({ signal }) => getAccountDetail(props.accountId ?? '', signal),
    enabled: canAuthorize && !!props.accountId,
    retry: false,
    gcTime: 0,
    meta: { errorToast: false },
  })
  const onAccessDenied = useCallback(() => {
    setRevoked(true)
    setStartTarget(null)
    const auth = useAuthStore.getState().auth
    const current = auth.user
    if (
      current &&
      current.id === userId &&
      auth.session?.sid === props.sessionId
    ) {
      auth.setUser({
        ...current,
        permissions: {
          ...current.permissions,
          admin_permissions: {
            ...current.permissions?.admin_permissions,
            account_egress: {
              ...current.permissions?.admin_permissions?.account_egress,
              authorize: false,
            },
          },
        },
      })
    }
    void queryClient
      .cancelQueries({ queryKey: ['account-egress', userId, 'oauth'] })
      .then(() =>
        queryClient.removeQueries({
          queryKey: ['account-egress', userId, 'oauth'],
        })
      )
  }, [props.sessionId, queryClient, userId])
  let requestedTarget: AccountOAuthTarget | null = null
  const account = targetQuery.data?.account
  if (props.accountId && account && accountSupportsOAuth(account)) {
    requestedTarget = {
      account_id: account.id,
      provider: account.provider,
      name: account.name,
    }
  }
  return (
    <SectionPageLayout fixedContent stackActionsOnMobile>
      <SectionPageLayout.Title>
        {t('Authorization center')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <Button
          variant='outline'
          nativeButton={false}
          render={
            <Link to='/account-egress' search={{ section: 'accounts' }} />
          }
        >
          {t('Upstream accounts')}
        </Button>
        {canAuthorize && !revoked && (
          <Button
            variant='outline'
            nativeButton={false}
            render={<Link to='/channels' />}
          >
            {t('Configure API Key channel')}
          </Button>
        )}
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        {canAuthorize && !revoked && user ? (
          <div className='flex h-full min-h-0 flex-col gap-3'>
            <Alert className='shrink-0'>
              <AlertDescription>
                {t(
                  'OpenAI automatic login runs through the account egress. API Key channels are configured in Channels. Cookie and setup imports are pending provider support.'
                )}
              </AlertDescription>
            </Alert>
            {props.accountId && targetQuery.isPending && <LoadingState />}
            {props.accountId &&
              (targetQuery.isError ||
                (targetQuery.isSuccess && !requestedTarget)) && (
                <ErrorState
                  title={t('Account details are unavailable')}
                  action={
                    <Button
                      variant='outline'
                      onClick={() => {
                        props.onClearTarget()
                        setStartTarget('new')
                      }}
                    >
                      {t('Start new authorization')}
                    </Button>
                  }
                />
              )}
            <OAuthPanel
              userId={user.id}
              sessionId={props.sessionId}
              startTarget={props.accountId ? requestedTarget : startTarget}
              onStart={(target) => {
                props.onClearTarget()
                setStartTarget(target ?? 'new')
              }}
              onCloseStart={() => {
                if (props.accountId) props.onClearTarget()
                setStartTarget(null)
              }}
              onAccessDenied={onAccessDenied}
            />
          </div>
        ) : (
          <ErrorState
            title={t('Account authorization permission is required')}
          />
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
