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
import { zodResolver } from '@hookform/resolvers/zod'
import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { useId, useRef, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { FieldGroup } from '@/components/ui/field'
import type { ApprovedNodeTarget } from '@/features/account-egress/console-api'
import type { Account } from '@/features/account-egress/types'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import {
  getServerErrorMessage,
  getServerErrorStatus,
} from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { switchAccountEgress } from '../api'
import {
  accountEgressSchema,
  accountEgressTarget,
  EMPTY_EGRESS,
  type AccountEgressValues,
} from '../lib/schema'
import type { AccountEgressTarget } from '../types'
import { EgressModeLabel } from './egress-mode-label'
import { EgressSelector } from './egress-selector'

type Props = {
  account: Account
  currentNode?: ApprovedNodeTarget | null
  userId: number
  sessionId: string
  onClose: () => void
  onReload: () => Promise<boolean>
  mutationKey: readonly unknown[]
}

export function AccountEgressSwitchDialog(props: Props) {
  const { t } = useTranslation()
  const id = useId()
  const queryClient = useQueryClient()
  const user = useAuthStore((state) => state.auth.user)
  const canManage = hasPermission(
    user,
    ADMIN_PERMISSION_RESOURCES.ACCOUNT_EGRESS,
    ADMIN_PERMISSION_ACTIONS.MANAGE_EGRESS
  )
  const submitted = useRef(false)
  const [target, setTarget] = useState<AccountEgressTarget | null>(null)
  const [needsReadback, setNeedsReadback] = useState(false)
  const [readingBack, setReadingBack] = useState(false)
  const [readbackFailed, setReadbackFailed] = useState(false)
  const form = useForm<AccountEgressValues>({
    resolver: zodResolver(accountEgressSchema),
    defaultValues: {
      egress: {
        ...EMPTY_EGRESS,
        egress_mode:
          props.account.egressMode === 'inherit'
            ? 'direct'
            : (props.account.egressMode ?? 'direct'),
        proxy_id:
          props.account.egressMode === 'custom_proxy'
            ? (props.account.outboundProxyId ?? '')
            : '',
        source_id:
          props.account.egressMode === 'subscription_node'
            ? (props.currentNode?.source_id ?? '')
            : '',
        node_id:
          props.account.egressMode === 'subscription_node'
            ? (props.currentNode?.node_id ?? '')
            : '',
      },
    },
  })
  const mutation = useMutation({
    mutationKey: props.mutationKey,
    mutationFn: async () => {
      if (!target) {
        throw new Error(t('Account authorization request is invalid'))
      }
      return switchAccountEgress(
        { account_id: props.account.id, ...target },
        props.sessionId
      )
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['account-egress', props.userId],
      })
      props.onClose()
    },
    onError: (error) => {
      const status = getServerErrorStatus(error)
      if (status == null || status >= 500) setNeedsReadback(true)
      else submitted.current = false
    },
    onSettled: () => setTarget(null),
    networkMode: 'always',
    retry: false,
    gcTime: 0,
    meta: { errorToast: false },
  })
  const accountBusy =
    useIsMutating({ mutationKey: props.mutationKey, exact: true }) > 0
  const busy = accountBusy || readingBack
  const actionsDisabled = !canManage || busy || needsReadback
  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open && !busy) props.onClose()
        }}
        title={t('Switch account egress')}
        description={<span className='break-all'>{props.account.name}</span>}
        footer={
          <>
            <Button variant='outline' disabled={busy} onClick={props.onClose}>
              {t('Close')}
            </Button>
            {needsReadback ? (
              <Button
                disabled={busy || !canManage}
                onClick={async () => {
                  if (busy || !canManage) return
                  setReadingBack(true)
                  setReadbackFailed(false)
                  try {
                    if (await props.onReload()) {
                      setNeedsReadback(false)
                      submitted.current = false
                      mutation.reset()
                    } else setReadbackFailed(true)
                  } catch {
                    setReadbackFailed(true)
                  } finally {
                    setReadingBack(false)
                  }
                }}
              >
                {t('Reload account')}
              </Button>
            ) : (
              <Button type='submit' form={id} disabled={actionsDisabled}>
                {t('Review egress change')}
              </Button>
            )}
          </>
        }
      >
        <form
          id={id}
          onSubmit={form.handleSubmit((values) => {
            if (actionsDisabled || submitted.current) return
            mutation.reset()
            setTarget(accountEgressTarget(values.egress))
          })}
        >
          <FieldGroup>
            <p className='text-sm'>
              {t('Current egress')}:{' '}
              <EgressModeLabel mode={props.account.egressMode} />
            </p>
            <Controller
              control={form.control}
              name='egress'
              render={({ field }) => (
                <EgressSelector
                  value={field.value}
                  onChange={field.onChange}
                  userId={props.userId}
                  sessionId={props.sessionId}
                  disabled={actionsDisabled}
                  invalid={!!form.formState.errors.egress}
                />
              )}
            />
            {mutation.isError && (
              <p role='alert' className='text-destructive text-sm'>
                {getServerErrorMessage(mutation.error)}
              </p>
            )}
            {needsReadback && (
              <p className='text-muted-foreground text-sm'>
                {t(
                  'The operation result is unknown. Refresh its status before trying again.'
                )}
              </p>
            )}
            {readbackFailed && (
              <p role='alert' className='text-destructive text-sm'>
                {t('Account details are unavailable')}
              </p>
            )}
          </FieldGroup>
        </form>
      </Dialog>
      {target && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setTarget(null)
          }}
          title={t('Confirm account egress change')}
          desc={t(
            'Future authorization exchanges and account requests use the selected egress after this change.'
          )}
          confirmText={t('Switch account egress')}
          disabled={actionsDisabled}
          isLoading={busy}
          handleConfirm={() => {
            if (actionsDisabled || submitted.current) return
            submitted.current = true
            mutation.mutate()
          }}
        >
          <p className='text-sm'>
            <EgressModeLabel mode={target.egress_mode} />
          </p>
        </ConfirmDialog>
      )}
    </>
  )
}
