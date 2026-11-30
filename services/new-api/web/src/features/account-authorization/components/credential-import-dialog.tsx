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
import { Controller, useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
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
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { AccountOAuthError } from '@/features/account-egress/oauth-api'
import type { AccountOAuthReceipt } from '@/features/account-egress/oauth-types'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { importAccountCredentials } from '../api'
import {
  accountEgressTarget,
  credentialImportSchema,
  EMPTY_EGRESS,
  type CredentialImportValues,
} from '../lib/schema'
import type { CredentialImport } from '../types'
import { EgressSelector } from './egress-selector'

const MAX_JSON_BYTES = 16 * 1024 * 1024

type Props = {
  initialValues?: CredentialImportValues
  userId: number
  sessionId: string
  onClose: () => void
  onReadReceipts: (values: CredentialImportValues) => void
  onImported: (
    receipt: AccountOAuthReceipt,
    values: CredentialImportValues
  ) => void
  onAccessDenied: () => void
}

export function CredentialImportDialog(props: Props) {
  const { t } = useTranslation()
  const id = useId()
  const textarea = useRef<HTMLTextAreaElement>(null)
  const payload = useRef<CredentialImport | null>(null)
  const submitted = useRef(false)
  const [attempted, setAttempted] = useState(false)
  const [credentialError, setCredentialError] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const form = useForm<CredentialImportValues>({
    resolver: zodResolver(credentialImportSchema),
    defaultValues: props.initialValues ?? {
      provider: 'openai',
      name: '',
      method: 'access_token',
      egress: { ...EMPTY_EGRESS },
    },
  })
  const provider = useWatch({ control: form.control, name: 'provider' })
  const method = useWatch({ control: form.control, name: 'method' })
  useEffect(() => {
    const field = textarea.current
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
      return importAccountCredentials(input, props.sessionId)
    },
    networkMode: 'always',
    retry: false,
    gcTime: 0,
    meta: { errorToast: false },
  })
  const submit = form.handleSubmit(async (values) => {
    if (submitted.current) return
    const material = textarea.current?.value.trim() ?? ''
    const input: CredentialImport = {
      provider: values.provider,
      name: values.name,
      ...accountEgressTarget(values.egress),
    }
    if (values.method === 'json') {
      try {
        if (!material || new Blob([material]).size > MAX_JSON_BYTES) {
          throw new Error()
        }
        const data: unknown = JSON.parse(material)
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          throw new Error()
        }
        input.data = data as Record<string, unknown>
      } catch {
        setCredentialError(t('Enter a credential JSON object, up to 16 MiB.'))
        return
      }
    } else {
      const max = values.method === 'access_token' ? 16_384 : 65_536
      if (!material || material.length > max || /\s/.test(material)) {
        setCredentialError(
          t('Enter one token within the provider length limit.')
        )
        return
      }
      input[values.method] = material
    }
    submitted.current = true
    setAttempted(true)
    setCredentialError('')
    setErrorMessage('')
    payload.current = input
    if (textarea.current) textarea.current.value = ''
    try {
      props.onImported(await mutation.mutateAsync(), {
        ...values,
        egress: { ...values.egress },
      })
    } catch (error) {
      setErrorMessage(getServerErrorMessage(error))
      if (error instanceof AccountOAuthError && error.accessDenied) {
        props.onAccessDenied()
      }
    } finally {
      payload.current = null
      mutation.reset()
    }
  })
  const providers = [
    { value: 'openai', label: 'OpenAI' },
    { value: 'xai', label: 'xAI' },
  ]
  const methods = [{ value: 'json', label: t('Credential JSON') }]
  if (provider === 'openai') {
    methods.unshift(
      { value: 'access_token', label: t('Access token') },
      { value: 'refresh_token', label: t('Refresh token') }
    )
  }
  let materialLabel = t('Credential JSON')
  if (method === 'access_token') materialLabel = t('Access token')
  else if (method === 'refresh_token') materialLabel = t('Refresh token')
  return (
    <Dialog
      open
      title={t('Import account credentials')}
      description={t(
        'The provider verifies imported credentials through the selected account egress. Credentials are cleared after submission.'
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
            <Button
              disabled={mutation.isPending}
              onClick={() => props.onReadReceipts(form.getValues())}
            >
              {t('View authorization receipts')}
            </Button>
          ) : (
            <Button type='submit' form={id} disabled={mutation.isPending}>
              {t('Import and verify')}
            </Button>
          )}
        </>
      }
    >
      <form id={id} onSubmit={submit} autoComplete='off'>
        <FieldGroup>
          <Controller
            control={form.control}
            name='provider'
            render={({ field }) => (
              <Field data-disabled={attempted}>
                <FieldLabel htmlFor={`${id}-provider`}>
                  {t('Provider')}
                </FieldLabel>
                <Select
                  items={providers}
                  value={field.value}
                  disabled={attempted}
                  onValueChange={(value) => {
                    if (value !== 'openai' && value !== 'xai') return
                    field.onChange(value)
                    form.setValue(
                      'method',
                      value === 'xai' ? 'json' : 'access_token'
                    )
                    if (textarea.current) textarea.current.value = ''
                    setCredentialError('')
                  }}
                >
                  <SelectTrigger id={`${id}-provider`} className='w-full'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {providers.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            )}
          />
          <Field
            data-invalid={!!form.formState.errors.name}
            data-disabled={attempted}
          >
            <FieldLabel htmlFor={`${id}-name`}>{t('Account name')}</FieldLabel>
            <Input
              id={`${id}-name`}
              disabled={attempted}
              {...form.register('name')}
              aria-invalid={!!form.formState.errors.name}
            />
            {form.formState.errors.name && (
              <FieldError>
                {t('Enter an account name with 1 to 100 characters.')}
              </FieldError>
            )}
          </Field>
          <Controller
            control={form.control}
            name='method'
            render={({ field }) => (
              <Field data-disabled={attempted}>
                <FieldLabel htmlFor={`${id}-method`}>
                  {t('Import method')}
                </FieldLabel>
                <Select
                  items={methods}
                  value={field.value}
                  disabled={attempted}
                  onValueChange={(value) => {
                    field.onChange(value)
                    if (textarea.current) textarea.current.value = ''
                    setCredentialError('')
                  }}
                >
                  <SelectTrigger id={`${id}-method`} className='w-full'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {methods.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                {provider === 'xai' && (
                  <FieldDescription>
                    {t(
                      'xAI import uses a complete OAuth JSON document with access token, refresh token, and provider metadata.'
                    )}
                  </FieldDescription>
                )}
              </Field>
            )}
          />
          <Controller
            control={form.control}
            name='egress'
            render={({ field }) => (
              <EgressSelector
                value={field.value}
                onChange={field.onChange}
                userId={props.userId}
                sessionId={props.sessionId}
                disabled={attempted}
                invalid={!!form.formState.errors.egress}
              />
            )}
          />
          <Field data-invalid={!!credentialError} data-disabled={attempted}>
            <FieldLabel htmlFor={`${id}-material`}>{materialLabel}</FieldLabel>
            <Textarea
              ref={textarea}
              id={`${id}-material`}
              rows={5}
              autoComplete='off'
              autoCapitalize='none'
              spellCheck={false}
              disabled={attempted}
              aria-invalid={!!credentialError}
            />
            {method === 'json' && (
              <>
                <FieldLabel htmlFor={`${id}-file`}>
                  {t('Choose a credential JSON file')}
                </FieldLabel>
                <Input
                  id={`${id}-file`}
                  type='file'
                  accept='.json,application/json'
                  disabled={attempted}
                  onChange={async (event) => {
                    const file = event.currentTarget.files?.[0]
                    event.currentTarget.value = ''
                    if (!file) return
                    if (file.size > MAX_JSON_BYTES) {
                      setCredentialError(
                        t('Enter a credential JSON object, up to 16 MiB.')
                      )
                      return
                    }
                    try {
                      const content = await file.text()
                      if (textarea.current && !submitted.current) {
                        textarea.current.value = content
                      }
                      setCredentialError('')
                    } catch {
                      setCredentialError(
                        t(
                          'Credential JSON file reading failed. Select the file again.'
                        )
                      )
                    }
                  }}
                />
              </>
            )}
            <FieldDescription>
              {t(
                'Credential material stays in this form and the single-use request. It is excluded from browser storage and query caches.'
              )}
            </FieldDescription>
            {credentialError && <FieldError>{credentialError}</FieldError>}
          </Field>
          {mutation.isPending && (
            <p role='status' className='text-muted-foreground text-sm'>
              {t('Verifying credentials through the selected account egress…')}
            </p>
          )}
          {errorMessage && (
            <Alert variant='destructive'>
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          )}
          {attempted && errorMessage && (
            <Alert>
              <AlertDescription>
                {t(
                  'Read the session receipt to confirm the result before starting another authorization.'
                )}
              </AlertDescription>
            </Alert>
          )}
        </FieldGroup>
      </form>
    </Dialog>
  )
}
