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
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { getEgressProxies } from '@/features/account-egress/api'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

import type { CreatedCustomProxy } from '../types'
import { CustomProxyCreateDialog } from './custom-proxy-create-dialog'

type Props = {
  value: string
  onChange: (value: string) => void
  userId: number
  sessionId: string
  disabled?: boolean
  invalid?: boolean
}

export function CustomProxyField(props: Props) {
  const { t } = useTranslation()
  const id = useId()
  const user = useAuthStore((state) => state.auth.user)
  const canCreate = hasPermission(
    user,
    ADMIN_PERMISSION_RESOURCES.ACCOUNT_EGRESS,
    ADMIN_PERMISSION_ACTIONS.MANAGE_EGRESS
  )
  const queryClient = useQueryClient()
  const [page, setPage] = useState(1)
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState<CreatedCustomProxy | null>(null)
  const queryKey = [
    'account-egress',
    props.userId,
    'egress-options',
    props.sessionId,
    'proxies',
  ]
  const query = useQuery({
    queryKey: [...queryKey, page],
    queryFn: ({ signal }) => getEgressProxies(page, 50, signal),
    retry: false,
    gcTime: 0,
    meta: { errorToast: false },
  })
  const items = [
    { value: '', label: t('Choose an enabled proxy') },
    ...(query.isError ? [] : (query.data?.items ?? []))
      .filter((proxy) => proxy.enabled)
      .map((proxy) => ({ value: proxy.id, label: proxy.name })),
  ]
  if (props.value && !items.some((item) => item.value === props.value)) {
    items.push({
      value: props.value,
      label: created?.id === props.value ? created.name : props.value,
    })
  }
  return (
    <>
      <Field
        data-invalid={props.invalid}
        data-disabled={props.disabled || query.isPending}
      >
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <FieldLabel htmlFor={id}>{t('Custom proxy')}</FieldLabel>
          {canCreate && (
            <Button
              type='button'
              size='sm'
              variant='outline'
              disabled={props.disabled}
              onClick={() => setCreating(true)}
            >
              {t('Create custom proxy')}
            </Button>
          )}
        </div>
        {query.isError ? (
          <ErrorState
            className='min-h-24'
            title={t('Egress proxies are unavailable')}
            onRetry={() => void query.refetch()}
          />
        ) : (
          <Select
            items={items}
            value={props.value}
            disabled={props.disabled || query.isPending}
            onValueChange={(value) => props.onChange(value ?? '')}
          >
            <SelectTrigger
              id={id}
              className='w-full'
              aria-invalid={props.invalid}
            >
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
        )}
        <FieldDescription>
          {t(
            'Choose an enabled proxy, or create an HTTP(S) or SOCKS5 address with Manage account egress permission. Proxy credentials stay on the server.'
          )}
        </FieldDescription>
        {(query.data?.page.totalPages ?? 0) > 1 && (
          <div className='flex gap-2'>
            <Button
              type='button'
              size='sm'
              variant='outline'
              disabled={props.disabled || query.isFetching || page === 1}
              onClick={() => setPage(page - 1)}
            >
              {t('Previous')}
            </Button>
            <Button
              type='button'
              size='sm'
              variant='outline'
              disabled={
                props.disabled ||
                query.isFetching ||
                page >= (query.data?.page.totalPages ?? page)
              }
              onClick={() => setPage(page + 1)}
            >
              {t('Next')}
            </Button>
          </div>
        )}
      </Field>
      {creating && canCreate && (
        <CustomProxyCreateDialog
          sessionId={props.sessionId}
          onClose={() => setCreating(false)}
          onReadProxies={() => {
            setCreating(false)
            void query.refetch()
          }}
          onCreated={(proxy) => {
            setCreating(false)
            setCreated(proxy)
            props.onChange(proxy.id)
            void queryClient.invalidateQueries({ queryKey })
          }}
        />
      )}
    </>
  )
}
