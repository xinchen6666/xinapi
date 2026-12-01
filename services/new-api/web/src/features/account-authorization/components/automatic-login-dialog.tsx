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
import { Controller, useForm } from 'react-hook-form'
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
import { AccountOAuthError } from '@/features/account-egress/oauth-api'
import type {
  AccountOAuthReceipt,
  AccountOAuthTarget,
} from '@/features/account-egress/oauth-types'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { loginAccountAutomatically } from '../api'
import {
  accountEgressTarget,
  automaticLoginCredentialsSchema,
  automaticLoginSchema,
  EMPTY_EGRESS,
  type AutomaticLoginValues,
} from '../lib/schema'
import type { AccountAutomaticLogin } from '../types'
import { EgressSelector } from './egress-selector'

type Props = {
  target?: AccountOAuthTarget
  initialValues?: AutomaticLoginValues
  userId: number
  sessionId: string
  onClose: () => void
  onReadReceipts: (values: AutomaticLoginValues) => void
  onAuthorized: (
    receipt: AccountOAuthReceipt,
    values: AutomaticLoginValues
  ) => void
  onAccessDenied: () => void
}

export function AutomaticLoginDialog(props: Props) {
  const { t } = useTranslation()
  const id = useId()
  const emailField = useRef<HTMLInputElement>(null)
  const secretField = useRef<HTMLInputElement>(null)
  const totpField = useRef<HTMLInputElement>(null)
  const payload = useRef<AccountAutomaticLogin | null>(null)
  const submitted = useRef(false)
  const [attempted, setAttempted] = useState(false)
  const [invalidFields, setInvalidFields] = useState<string[]>([])
  const [errorMessage, setErrorMessage] = useState('')
  const form = useForm<AutomaticLoginValues>({
    resolver: zodResolver(automaticLoginSchema),
    defaultValues: {
      name: props.initialValues?.name ?? props.target?.name ?? '',
      egress: props.target
        ? undefined
        : (props.initialValues?.egress ?? { ...EMPTY_EGRESS }),
    },
  })
  useEffect(() => {
    const fields = [emailField.current, secretField.current, totpField.current]
    return () => {
      for (const field of fields) if (field) field.value = ''
      payload.current = null
    }
  }, [])
  const mutation = useMutation({
    mutationFn: async () => {
      const input = payload.current
      payload.current = null
      if (!input) throw new Error(t('Account authorization request is invalid'))
      return loginAccountAutomatically(input, props.sessionId)
    },
    networkMode: 'always',
    retry: false,
    gcTime: 0,
    meta: { errorToast: false },
  })
  const submit = form.handleSubmit(async (values) => {
    if (
      submitted.current ||
      (props.target && props.target.provider !== 'openai')
    ) {
      return
    }
    if (!props.target && !values.egress) {
      form.setError('egress', { type: 'required' })
      return
    }
    const credentials = automaticLoginCredentialsSchema.safeParse({
      email: emailField.current?.value.trim() ?? '',
      password: secretField.current?.value ?? '',
      totp_secret: totpField.current?.value.trim() ?? '',
    })
    if (!credentials.success) {
      setInvalidFields(
        credentials.error.issues.map((issue) => String(issue.path[0]))
      )
      return
    }
    const input: AccountAutomaticLogin = {
      provider: 'openai',
      name: values.name,
      email: credentials.data.email,
      password: credentials.data.password,
      ...(credentials.data.totp_secret
        ? { totp_secret: credentials.data.totp_secret }
        : {}),
    }
    if (props.target) input.account_id = props.target.account_id
    else if (values.egress) {
      Object.assign(input, accountEgressTarget(values.egress))
    }
    submitted.current = true
    setAttempted(true)
    setInvalidFields([])
    setErrorMessage('')
    payload.current = input
    for (const field of [
      emailField.current,
      secretField.current,
      totpField.current,
    ]) {
      if (field) field.value = ''
    }
    try {
      props.onAuthorized(await mutation.mutateAsync(), {
        name: values.name,
        egress: values.egress ? { ...values.egress } : undefined,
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
  return (
    <Dialog
      open
      title={
        props.target
          ? t('Reauthorize with automatic OpenAI login')
          : t('Automatic OpenAI login')
      }
      description={t(
        'The server signs in through the account egress. CPR saves the email, login secret and optional TOTP seed with AES-256-GCM encryption for automatic relogin after explicit refresh-token invalidation.'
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
            <Button
              type='submit'
              form={id}
              disabled={
                mutation.isPending ||
                (props.target && props.target.provider !== 'openai')
              }
            >
              {t('Sign in and authorize')}
            </Button>
          )}
        </>
      }
    >
      <form id={id} onSubmit={submit} autoComplete='off'>
        <FieldGroup>
          <Field
            data-invalid={!!form.formState.errors.name}
            data-disabled={attempted}
          >
            <FieldLabel htmlFor={`${id}-name`}>{t('Account name')}</FieldLabel>
            <Input
              id={`${id}-name`}
              disabled={attempted}
              autoComplete='off'
              {...form.register('name')}
              aria-invalid={!!form.formState.errors.name}
            />
            {form.formState.errors.name && (
              <FieldError>
                {t('Enter an account name with 1 to 100 characters.')}
              </FieldError>
            )}
          </Field>
          {props.target ? (
            <Field>
              <FieldLabel htmlFor={`${id}-account`}>
                {t('Account ID')}
              </FieldLabel>
              <Input
                id={`${id}-account`}
                value={props.target.account_id}
                readOnly
              />
              <FieldDescription>
                {t(
                  'Reauthorization uses the existing account and its current egress.'
                )}
              </FieldDescription>
            </Field>
          ) : (
            <Controller
              control={form.control}
              name='egress'
              render={({ field }) => (
                <EgressSelector
                  value={field.value ?? EMPTY_EGRESS}
                  onChange={field.onChange}
                  userId={props.userId}
                  sessionId={props.sessionId}
                  disabled={attempted}
                  invalid={!!form.formState.errors.egress}
                />
              )}
            />
          )}
          <Field
            data-invalid={invalidFields.includes('email')}
            data-disabled={attempted}
          >
            <FieldLabel htmlFor={`${id}-email`}>
              {t('OpenAI account email')}
            </FieldLabel>
            <Input
              ref={emailField}
              id={`${id}-email`}
              type='email'
              autoComplete='off'
              autoCapitalize='none'
              spellCheck={false}
              disabled={attempted}
              aria-invalid={invalidFields.includes('email')}
            />
            {invalidFields.includes('email') && (
              <FieldError>{t('Enter the OpenAI account email.')}</FieldError>
            )}
          </Field>
          <Field
            data-invalid={invalidFields.includes('password')}
            data-disabled={attempted}
          >
            <FieldLabel htmlFor={`${id}-secret`}>{t('Password')}</FieldLabel>
            <PasswordInput
              ref={secretField}
              id={`${id}-secret`}
              autoComplete='off'
              spellCheck={false}
              disabled={attempted}
              aria-invalid={invalidFields.includes('password')}
            />
            {invalidFields.includes('password') && (
              <FieldError>
                {t('Enter the OpenAI account password, up to 1024 characters.')}
              </FieldError>
            )}
          </Field>
          <Field
            data-invalid={invalidFields.includes('totp_secret')}
            data-disabled={attempted}
          >
            <FieldLabel htmlFor={`${id}-totp`}>
              {t('TOTP secret (optional)')}
            </FieldLabel>
            <PasswordInput
              ref={totpField}
              id={`${id}-totp`}
              autoComplete='off'
              autoCapitalize='none'
              spellCheck={false}
              disabled={attempted}
              aria-invalid={invalidFields.includes('totp_secret')}
            />
            <FieldDescription>
              {t(
                'Use your existing TOTP secret when the account requires it. Interactive email verification and security challenges can use official browser login.'
              )}
            </FieldDescription>
            {invalidFields.includes('totp_secret') && (
              <FieldError>
                {t('Enter a TOTP secret within the 256-character limit.')}
              </FieldError>
            )}
          </Field>
          <p className='text-muted-foreground text-sm'>
            {t(
              'This browser clears login material after submission and keeps it outside browser storage and query caches. Encrypted renewal credentials stay on the server.'
            )}
          </p>
          {mutation.isPending && (
            <p role='status' className='text-muted-foreground text-sm'>
              {t(
                'Signing in through the selected account egress. This can take up to three minutes…'
              )}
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
