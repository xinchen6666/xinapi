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
import { useMutation } from '@tanstack/react-query'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { Account } from '@/features/account-egress/types'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

import { credentialExportErrorMessage, exportAccountCredentials } from '../api'
import { accountSupportsCredentialExport } from '../lib/capabilities'
import type { CredentialExportFormat } from '../types'

type Props = { accounts: Account[]; sessionId: string; onClose: () => void }

export function AccountCredentialExportDialog(props: Props) {
  const { t } = useTranslation()
  const id = useId()
  const submitted = useRef(false)
  const user = useAuthStore((state) => state.auth.user)
  const [format, setFormat] = useState<CredentialExportFormat>('json')
  const canExport = hasPermission(
    user,
    ADMIN_PERMISSION_RESOURCES.ACCOUNT_EGRESS,
    ADMIN_PERMISSION_ACTIONS.AUTHORIZE
  )
  const mutation = useMutation({
    mutationFn: () =>
      exportAccountCredentials(
        props.accounts.map((account) => account.id),
        format,
        props.sessionId
      ),
    onSuccess: props.onClose,
    onSettled: () => {
      submitted.current = false
    },
    networkMode: 'always',
    retry: false,
    gcTime: 0,
    meta: { errorToast: false },
  })
  const items = [
    { value: 'access_token', label: t('Access tokens (TXT)') },
    { value: 'refresh_token', label: t('Refresh tokens (TXT)') },
    { value: 'json', label: t('Credential JSON') },
    { value: 'sub2api', label: 'Sub2API JSON' },
    { value: 'codex', label: 'Codex auth.json' },
    { value: 'cpa_zip', label: 'CPA ZIP' },
  ]
  const singleRequired = format === 'codex' && props.accounts.length !== 1
  const selectionInvalid =
    props.accounts.length < 1 ||
    props.accounts.length > 200 ||
    new Set(props.accounts.map((account) => account.id)).size !==
      props.accounts.length
  const providerUnsupported = props.accounts.some(
    (account) => !accountSupportsCredentialExport(account)
  )
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open && !mutation.isPending) props.onClose()
      }}
      title={t('Export account credentials')}
      desc={t(
        'The download contains usable account secrets for {{count}} selected accounts. Save it privately and share it only with trusted clients.',
        { count: props.accounts.length }
      )}
      confirmText={t('Download credentials')}
      disabled={
        !canExport || selectionInvalid || singleRequired || providerUnsupported
      }
      isLoading={mutation.isPending}
      handleConfirm={() => {
        if (
          !canExport ||
          selectionInvalid ||
          singleRequired ||
          providerUnsupported ||
          mutation.isPending ||
          submitted.current
        ) {
          return
        }
        submitted.current = true
        mutation.mutate()
      }}
    >
      <Field>
        <FieldLabel htmlFor={id}>{t('Export format')}</FieldLabel>
        <Select
          items={items}
          value={format}
          disabled={mutation.isPending}
          onValueChange={(value) => {
            if (
              value === 'access_token' ||
              value === 'refresh_token' ||
              value === 'json' ||
              value === 'sub2api' ||
              value === 'codex' ||
              value === 'cpa_zip'
            ) {
              setFormat(value)
              mutation.reset()
            }
          }}
        >
          <SelectTrigger id={id} className='w-full'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {items.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <FieldDescription>
          {t(
            'Codex requires one account. CPA ZIP and Codex require compatible OAuth credentials. Export files stay outside the query cache.'
          )}
        </FieldDescription>
      </Field>
      <ul
        className='max-h-32 space-y-1 overflow-auto text-sm'
        aria-label={t('Selected accounts')}
      >
        {props.accounts.map((account) => (
          <li key={account.id} className='break-words'>
            {account.name}
          </li>
        ))}
      </ul>
      {selectionInvalid && (
        <p role='alert' className='text-destructive text-sm'>
          {t('Choose between 1 and 200 distinct accounts.')}
        </p>
      )}
      {singleRequired && (
        <p role='alert' className='text-destructive text-sm'>
          {t(
            'Choose one account for Codex JSON, or CPA ZIP for multiple accounts.'
          )}
        </p>
      )}
      {providerUnsupported && (
        <p role='alert' className='text-destructive text-sm'>
          {t('This export format supports OpenAI accounts.')}
        </p>
      )}
      {mutation.isError && (
        <p role='alert' className='text-destructive text-sm'>
          {credentialExportErrorMessage(mutation.error)}
        </p>
      )}
    </ConfirmDialog>
  )
}
