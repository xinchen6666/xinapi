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
import { useMutation } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { PasswordInput } from '@/components/password-input'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { getServerErrorMessage } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { createCustomProxy } from '../api'
import {
  customProxyAddressSchema,
  customProxySchema,
  type CustomProxyValues,
} from '../lib/schema'
import type { CreatedCustomProxy, CustomProxyCreate } from '../types'

type Props = {
  sessionId: string
  onClose: () => void
  onReadProxies: () => void
  onCreated: (proxy: CreatedCustomProxy) => void
}

export function CustomProxyCreateDialog(props: Props) {
  const { t } = useTranslation()
  const id = useId()
  const user = useAuthStore((state) => state.auth.user)
  const canCreate = hasPermission(
    user,
    ADMIN_PERMISSION_RESOURCES.ACCOUNT_EGRESS,
    ADMIN_PERMISSION_ACTIONS.MANAGE_EGRESS
  )
  const addressField = useRef<HTMLInputElement>(null)
  const payload = useRef<CustomProxyCreate | null>(null)
  const submitted = useRef(false)
  const [attempted, setAttempted] = useState(false)
  const [addressInvalid, setAddressInvalid] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const form = useForm<CustomProxyValues>({
    resolver: zodResolver(customProxySchema),
    defaultValues: { name: '' },
  })
  useEffect(() => {
    const field = addressField.current
    return () => {
      if (field) field.value = ''
      payload.current = null
    }
  }, [])
  const mutation = useMutation({
    mutationFn: async () => {
      const input = payload.current
      payload.current = null
      if (!input) throw new Error(t('Account authorization request is invalid'))
      return createCustomProxy(input, props.sessionId)
    },
    networkMode: 'always',
    retry: false,
    gcTime: 0,
    meta: { errorToast: false },
  })
  const submit = form.handleSubmit(async (values) => {
    if (!canCreate || submitted.current) return
    const address = customProxyAddressSchema.safeParse(
      addressField.current?.value ?? ''
    )
    if (!address.success) {
      setAddressInvalid(true)
      return
    }
    submitted.current = true
    setAttempted(true)
    setAddressInvalid(false)
    setErrorMessage('')
    payload.current = { name: values.name, proxy_url: address.data }
    if (addressField.current) addressField.current.value = ''
    try {
      props.onCreated(await mutation.mutateAsync())
    } catch (error) {
      setErrorMessage(getServerErrorMessage(error))
    } finally {
      payload.current = null
      mutation.reset()
    }
  })
  return (
    <Dialog
      open
      title={t('Create custom proxy')}
      description={t(
        'Save an HTTP(S) or SOCKS5 proxy on the server, then select it as the account egress.'
      )}
      onOpenChange={(open) => {
        if (!open && !mutation.isPending) props.onClose()
      }}
      footer={
        <>
          <Button
            variant='outline'
            disabled={mutation.isPending}
            onClick={props.onClose}
          >
            {t('Close')}
          </Button>
          {attempted ? (
            <Button disabled={mutation.isPending} onClick={props.onReadProxies}>
              {t('Refresh proxy list')}
            </Button>
          ) : (
            <Button
              type='submit'
              form={id}
              disabled={!canCreate || mutation.isPending}
            >
              {t('Create and select proxy')}
            </Button>
          )}
        </>
      }
    >
      <form
        id={id}
        autoComplete='off'
        onSubmit={(event) => {
          event.stopPropagation()
          void submit(event)
        }}
      >
        <FieldGroup>
          <Field
            data-invalid={!!form.formState.errors.name}
            data-disabled={attempted}
          >
            <FieldLabel htmlFor={`${id}-name`}>{t('Proxy name')}</FieldLabel>
            <Input
              id={`${id}-name`}
              disabled={attempted}
              {...form.register('name')}
              aria-invalid={!!form.formState.errors.name}
            />
            {form.formState.errors.name && (
              <FieldError>
                {t('Enter a proxy name with 1 to 100 characters.')}
              </FieldError>
            )}
          </Field>
          <Field data-invalid={addressInvalid} data-disabled={attempted}>
            <FieldLabel htmlFor={`${id}-address`}>
              {t('Proxy address')}
            </FieldLabel>
            <PasswordInput
              ref={addressField}
              id={`${id}-address`}
              inputMode='url'
              autoComplete='off'
              autoCapitalize='none'
              spellCheck={false}
              disabled={attempted}
              aria-invalid={addressInvalid}
            />
            <FieldDescription>
              {t(
                'Supported schemes: http, https, socks5 and socks5h. Optional URL-encoded username and password belong in the address.'
              )}
            </FieldDescription>
            <FieldDescription>
              {t(
                'The address is cleared from this browser after submission. The server stores proxy credentials; the response contains its ID and name only.'
              )}
            </FieldDescription>
            {addressInvalid && (
              <FieldError>
                {t(
                  'Enter an HTTP(S) or SOCKS5 proxy address. SOCKS5 requires an explicit port.'
                )}
              </FieldError>
            )}
          </Field>
          {errorMessage && (
            <Alert variant='destructive'>
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          )}
          {attempted && errorMessage && (
            <Alert>
              <AlertDescription>
                {t(
                  'Refresh the proxy list to confirm the result before creating another proxy.'
                )}
              </AlertDescription>
            </Alert>
          )}
        </FieldGroup>
      </form>
    </Dialog>
  )
}
