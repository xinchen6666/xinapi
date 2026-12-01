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
import { useQuery } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTablePage, useDataTable } from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import { AutomaticLoginDialog } from '@/features/account-authorization/components/automatic-login-dialog'
import { CredentialImportDialog } from '@/features/account-authorization/components/credential-import-dialog'
import {
  EMPTY_EGRESS,
  type AuthorizationStartValues,
  type AutomaticLoginValues,
  type CredentialImportValues,
} from '@/features/account-authorization/lib/schema'
import { formatTimestampToDate } from '@/lib/format'
import { getServerErrorStatus } from '@/lib/server-error-message'

import { listAccountOAuthOperations } from './oauth-api'
import { OAuthReceiptDialog } from './oauth-receipt-dialog'
import { OAuthStatus } from './oauth-receipt-facts'
import { OAuthStartDialog } from './oauth-start-dialog'
import type { AccountOAuthReceipt, AccountOAuthTarget } from './oauth-types'

const EMPTY_RECEIPTS: AccountOAuthReceipt[] = []
type AuthorizationDraft =
  | {
      kind: 'oauth'
      target?: AccountOAuthTarget
      values: AuthorizationStartValues
    }
  | { kind: 'import'; values: CredentialImportValues }
  | { kind: 'login'; target?: AccountOAuthTarget; values: AutomaticLoginValues }

function browserAuthorizationDraft(
  draft: AuthorizationDraft | null,
  receipt?: AccountOAuthReceipt
): { target?: AccountOAuthTarget; initialValues: AuthorizationStartValues } {
  if (draft?.kind === 'oauth') {
    return { target: draft.target, initialValues: draft.values }
  }
  if (draft?.kind === 'login') {
    return {
      target: draft.target,
      initialValues: {
        provider: 'openai',
        name: draft.values.name,
        egress: draft.values.egress,
      },
    }
  }
  if (draft?.kind === 'import') {
    return {
      initialValues: {
        provider: draft.values.provider,
        name: draft.values.name,
        egress: draft.values.egress,
      },
    }
  }
  const egress = { ...EMPTY_EGRESS }
  if (receipt?.egress_mode === 'custom_proxy') {
    egress.egress_mode = 'custom_proxy'
    egress.proxy_id = receipt.proxy_id ?? ''
  } else if (receipt?.egress_mode === 'subscription_node') {
    egress.egress_mode = 'subscription_node'
    egress.source_id = receipt.source_id ?? ''
    egress.node_id = receipt.node_id ?? ''
  }
  const target = receipt?.account_id
    ? {
        account_id: receipt.account_id,
        provider: receipt.provider,
        name: receipt.name ?? '',
      }
    : undefined
  return {
    target,
    initialValues: {
      provider: receipt?.provider ?? 'openai',
      name: receipt?.name ?? '',
      egress: target ? undefined : egress,
    },
  }
}

type Props = {
  userId: number
  sessionId: string
  startTarget: AccountOAuthTarget | 'new' | null
  onStart: (target?: AccountOAuthTarget) => void
  onCloseStart: () => void
  onAccessDenied: () => void
}

export function OAuthPanel(props: Props) {
  const { t } = useTranslation()
  const [importing, setImporting] = useState<{
    initialValues?: CredentialImportValues
  } | null>(null)
  const [login, setLogin] = useState<{
    target?: AccountOAuthTarget
    initialValues?: AutomaticLoginValues
  } | null>(null)
  const [oauthValues, setOAuthValues] = useState<AuthorizationStartValues>()
  const [retryDraft, setRetryDraft] = useState<AuthorizationDraft | null>(null)
  const [active, setActive] = useState<{
    operationId: string
    authorizationUrl?: string
    draft?: AuthorizationDraft
  } | null>(null)
  const query = useQuery({
    queryKey: [
      'account-egress',
      props.userId,
      'oauth',
      props.sessionId,
      'operations',
    ],
    queryFn: ({ signal }) => listAccountOAuthOperations(signal),
    retry: false,
    gcTime: 0,
    meta: { errorToast: false },
  })
  const onAccessDenied = props.onAccessDenied
  useEffect(() => {
    if (getServerErrorStatus(query.error) === 403) onAccessDenied()
  }, [query.error, onAccessDenied])
  const columns: ColumnDef<AccountOAuthReceipt>[] = [
    {
      accessorKey: 'operation_id',
      header: t('Account name'),
      meta: { mobileTitle: true },
      cell: ({ row }) => (
        <Button
          variant='link'
          className='h-auto text-sm break-all whitespace-normal'
          onClick={() => setActive({ operationId: row.original.operation_id })}
        >
          {row.original.name || row.original.operation_id}
        </Button>
      ),
    },
    {
      accessorKey: 'provider',
      header: t('Provider'),
      cell: ({ row }) =>
        row.original.provider === 'openai' ? 'OpenAI' : 'xAI',
    },
    {
      accessorKey: 'status',
      header: t('Status'),
      cell: ({ row }) => <OAuthStatus status={row.original.status} />,
    },
    {
      accessorKey: 'account_id',
      header: t('Account ID'),
      cell: ({ row }) => (
        <span className='break-all'>
          {row.original.status === 'completed'
            ? row.original.account_id || '—'
            : '—'}
        </span>
      ),
    },
    {
      accessorKey: 'expires_at',
      header: t('Expires at'),
      cell: ({ row }) =>
        formatTimestampToDate(
          Date.parse(row.original.expires_at),
          'milliseconds'
        ),
    },
    {
      id: 'actions',
      header: t('Actions'),
      cell: ({ row }) => (
        <Button
          variant='outline'
          size='sm'
          onClick={() => setActive({ operationId: row.original.operation_id })}
        >
          {t('View receipt')}
        </Button>
      ),
    },
  ]
  const { table } = useDataTable({
    data: query.isError ? EMPTY_RECEIPTS : (query.data ?? EMPTY_RECEIPTS),
    columns,
    getRowId: (row) => row.operation_id,
    enableSorting: false,
    enableRowSelection: false,
  })
  return (
    <>
      <p className='text-muted-foreground text-sm'>
        {t(
          'OpenAI supports OAuth, access token, refresh token and JSON imports. xAI supports official OAuth and complete OAuth JSON imports.'
        )}
      </p>
      {query.isError ? (
        <ErrorState
          title={t('Account authorization service is unavailable')}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <DataTablePage
          table={table}
          columns={columns}
          isLoading={query.isPending}
          isFetching={query.isFetching}
          emptyTitle={t('Start an authorization to create a session receipt')}
          mobileProps={{ enableRowSelection: false }}
          toolbar={
            <div className='flex flex-wrap justify-end gap-2'>
              <Button
                variant='outline'
                size='sm'
                disabled={query.isFetching}
                onClick={() => void query.refetch()}
              >
                {t('Refresh receipts')}
              </Button>
              <Button
                size='sm'
                variant='outline'
                onClick={() => {
                  setImporting({
                    initialValues:
                      retryDraft?.kind === 'import'
                        ? retryDraft.values
                        : undefined,
                  })
                  setRetryDraft(null)
                  setOAuthValues(undefined)
                  props.onCloseStart()
                }}
              >
                {t('Import account credentials')}
              </Button>
              <Button
                size='sm'
                variant='outline'
                onClick={() => {
                  setLogin(
                    retryDraft?.kind === 'login'
                      ? {
                          target: retryDraft.target,
                          initialValues: retryDraft.values,
                        }
                      : {}
                  )
                  setRetryDraft(null)
                  setOAuthValues(undefined)
                  props.onCloseStart()
                }}
              >
                {t('Automatic OpenAI login')}
              </Button>
              <Button
                size='sm'
                onClick={() => {
                  const draft = browserAuthorizationDraft(retryDraft)
                  setOAuthValues(draft.initialValues)
                  setRetryDraft(null)
                  props.onStart(draft.target)
                }}
              >
                {t('Official login')}
              </Button>
            </div>
          }
        />
      )}
      {importing && (
        <CredentialImportDialog
          userId={props.userId}
          sessionId={props.sessionId}
          initialValues={importing.initialValues}
          onReadReceipts={(values) => {
            setRetryDraft({ kind: 'import', values })
            setImporting(null)
            void query.refetch()
          }}
          onClose={() => {
            setImporting(null)
            void query.refetch()
          }}
          onAccessDenied={props.onAccessDenied}
          onImported={(receipt, values) => {
            const draft: AuthorizationDraft = { kind: 'import', values }
            setImporting(null)
            setRetryDraft(receipt.status === 'completed' ? null : draft)
            setActive({ operationId: receipt.operation_id, draft })
            void query.refetch()
          }}
        />
      )}
      {login && (
        <AutomaticLoginDialog
          target={login.target}
          initialValues={login.initialValues}
          userId={props.userId}
          sessionId={props.sessionId}
          onClose={() => {
            setLogin(null)
            setOAuthValues(undefined)
            props.onCloseStart()
            void query.refetch()
          }}
          onReadReceipts={(values) => {
            const target = login.target
              ? { ...login.target, name: values.name }
              : undefined
            setRetryDraft({ kind: 'login', target, values })
            setLogin(null)
            setOAuthValues(undefined)
            props.onCloseStart()
            void query.refetch()
          }}
          onAuthorized={(receipt, values) => {
            const target = login.target
              ? { ...login.target, name: values.name }
              : undefined
            const draft: AuthorizationDraft = { kind: 'login', target, values }
            setLogin(null)
            setOAuthValues(undefined)
            props.onCloseStart()
            setRetryDraft(receipt.status === 'completed' ? null : draft)
            setActive({ operationId: receipt.operation_id, draft })
            void query.refetch()
          }}
          onAccessDenied={props.onAccessDenied}
        />
      )}
      {props.startTarget && !login && (
        <OAuthStartDialog
          userId={props.userId}
          sessionId={props.sessionId}
          target={props.startTarget === 'new' ? undefined : props.startTarget}
          initialValues={oauthValues}
          onAutomaticLogin={(values) => {
            setLogin({
              target:
                props.startTarget && props.startTarget !== 'new'
                  ? { ...props.startTarget, name: values.name }
                  : undefined,
              initialValues: { name: values.name, egress: values.egress },
            })
            setOAuthValues(undefined)
          }}
          onClose={() => {
            setOAuthValues(undefined)
            props.onCloseStart()
          }}
          onAccessDenied={props.onAccessDenied}
          onReadReceipts={(values) => {
            const target =
              props.startTarget && props.startTarget !== 'new'
                ? { ...props.startTarget, name: values.name }
                : undefined
            setRetryDraft({ kind: 'oauth', target, values })
            setOAuthValues(undefined)
            props.onCloseStart()
            void query.refetch()
          }}
          onStarted={(receipt, values) => {
            const target =
              props.startTarget && props.startTarget !== 'new'
                ? { ...props.startTarget, name: values.name }
                : undefined
            const draft: AuthorizationDraft = { kind: 'oauth', target, values }
            setRetryDraft(
              ['pending', 'completed'].includes(receipt.status) ? null : draft
            )
            setActive({
              operationId: receipt.operation_id,
              authorizationUrl: receipt.authorization_url,
              draft,
            })
            setOAuthValues(undefined)
            props.onCloseStart()
            void query.refetch()
          }}
        />
      )}
      {active && (
        <OAuthReceiptDialog
          key={active.operationId}
          userId={props.userId}
          sessionId={props.sessionId}
          operationId={active.operationId}
          authorizationUrl={active.authorizationUrl}
          onClose={() => {
            setActive(null)
            void query.refetch()
          }}
          onAccessDenied={props.onAccessDenied}
          onNewAuthorization={(receipt) => {
            const draft = active.draft ?? null
            const official =
              receipt.reason === 'manual_verification_required' ||
              receipt.reason === 'login_unavailable'
            setActive(null)
            setRetryDraft(null)
            if (draft?.kind === 'login' && !official) {
              setLogin({ target: draft.target, initialValues: draft.values })
              return
            }
            if (draft?.kind === 'import' && !official) {
              setImporting({ initialValues: draft.values })
              return
            }
            const browser = browserAuthorizationDraft(draft, receipt)
            setOAuthValues(browser.initialValues)
            props.onStart(browser.target)
          }}
        />
      )}
    </>
  )
}
