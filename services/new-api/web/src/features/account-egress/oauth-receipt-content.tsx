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
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'

import type { useOAuthReceipt } from './hooks/use-oauth-receipt'
import { OAuthReceiptFacts, OAuthStatus } from './oauth-receipt-facts'

const RECEIPT_REASON_KEYS: Record<string, string> = {
  token_import_rejected:
    'Credential import failed. Review the credential format and start a new import.',
  login_rejected:
    'Automatic login failed. Review the account credentials or continue with official browser login.',
  manual_verification_required:
    'Manual verification is required. Continue with official browser login to complete the security challenge.',
  credentials_rejected:
    'The provider rejected the login credentials. Review them and start a new login.',
  refresh_token_rejected:
    'The provider rejected the refresh token. Reauthorize the account.',
  upstream_network_error:
    'The provider connection failed. Check the selected egress and start a new authorization.',
  upstream_rate_limited:
    'The provider rate limit was reached. Wait, then start a new authorization with the same egress.',
  token_response_invalid:
    'The provider returned an incomplete token response. Start a new authorization.',
  login_unavailable:
    'Automatic login is unavailable. Continue with official browser login.',
  start_failed:
    'Authorization start failed. Review the account and egress, then start a new attempt.',
  receipt_mismatch:
    'The receipt differs from this operation. Refresh authorization receipts to confirm the result.',
  receipt_unknown:
    'The operation result is unknown. Refresh its status before trying again.',
  receipt_unavailable:
    'The authorization receipt is unavailable. Refresh authorization receipts to confirm the result.',
  start_unknown:
    'The authorization start result is unknown. Refresh authorization receipts before starting another attempt.',
  completion_unknown:
    'The authorization completion result is unknown. Refresh the receipt before starting another attempt.',
}

export function OAuthReceiptContent(props: {
  state: ReturnType<typeof useOAuthReceipt>
}) {
  const { t } = useTranslation()
  const {
    receipt,
    attempted,
    link,
    expired,
    canComplete,
    pending,
    form,
    prepareCompletion,
    errorMessage,
  } = props.state
  const reason = receipt.data?.reason
  const reasonKey =
    reason && Object.hasOwn(RECEIPT_REASON_KEYS, reason)
      ? RECEIPT_REASON_KEYS[reason]
      : undefined
  return (
    <>
      {receipt.isPending && <LoadingState />}
      {receipt.isError && (
        <ErrorState
          className='min-h-32'
          title={t('Account authorization operation is unavailable')}
          onRetry={() => void receipt.refetch()}
        />
      )}
      {receipt.data && !receipt.isError && (
        <FieldGroup>
          <div>
            <OAuthStatus status={receipt.data.status} />
          </div>
          {receipt.data.status === 'completed' && (
            <Alert>
              <AlertDescription>
                {t(
                  'Account connected. Open Upstream accounts to assign its team group.'
                )}
              </AlertDescription>
            </Alert>
          )}
          {canComplete && (
            <ol className='list-decimal space-y-2 pl-5 text-sm'>
              <li>
                {t(
                  'Open the authorization link and sign in to your provider account.'
                )}
              </li>
              <li>
                {t(
                  'After approval, copy the full localhost callback address from the browser address bar, including code and state. The local page may show a connection error.'
                )}
              </li>
              <li>
                {t(
                  'Return here, paste the callback address, and submit it once.'
                )}
              </li>
            </ol>
          )}
          {receipt.data.status === 'pending' &&
            link &&
            !expired &&
            !attempted && (
              <div className='flex flex-wrap gap-2'>
                <Button
                  nativeButton={false}
                  render={
                    <a
                      href={link}
                      target='_blank'
                      rel='noopener noreferrer'
                      referrerPolicy='no-referrer'
                    />
                  }
                >
                  {t('Open provider authorization')}
                </Button>
                <CopyButton
                  value={link}
                  size='sm'
                  variant='outline'
                  tooltip={t('Copy authorization link')}
                >
                  {t('Copy authorization link')}
                </CopyButton>
              </div>
            )}
          {receipt.data.status === 'pending' && !link && !attempted && (
            <Alert>
              <AlertDescription>
                {t(
                  'Continue in the provider tab already opened for this operation, then paste its callback URL here.'
                )}
              </AlertDescription>
            </Alert>
          )}
          {receipt.data.status === 'completing' && (
            <Alert>
              <AlertDescription>
                {t(
                  'The authorization is processing. This page only refreshes the receipt.'
                )}
              </AlertDescription>
            </Alert>
          )}
          {(attempted || receipt.data.status === 'unknown') &&
            receipt.data.status !== 'completed' &&
            receipt.data.status !== 'failed' &&
            receipt.data.status !== 'cancelled' &&
            receipt.data.status !== 'expired' && (
              <Alert>
                <AlertDescription>
                  {t(
                    'Authorization material was cleared. Refresh the receipt to confirm the outcome before starting another attempt.'
                  )}
                </AlertDescription>
              </Alert>
            )}
          {(receipt.data.status === 'expired' ||
            (expired && receipt.data.status === 'pending')) && (
            <Alert>
              <AlertDescription>
                {t(
                  'This authorization has expired. Start a new authorization.'
                )}
              </AlertDescription>
            </Alert>
          )}
          {canComplete && (
            <form
              id='account-oauth-callback'
              onSubmit={prepareCompletion}
              autoComplete='off'
            >
              <FieldGroup>
                <Field data-invalid={!!form.formState.errors.callback_url}>
                  <FieldLabel htmlFor='oauth-callback-url'>
                    {t('Authorization callback URL')}
                  </FieldLabel>
                  <Textarea
                    id='oauth-callback-url'
                    rows={3}
                    autoComplete='off'
                    spellCheck={false}
                    disabled={pending}
                    {...form.register('callback_url')}
                    aria-invalid={!!form.formState.errors.callback_url}
                  />
                  <FieldDescription>
                    {t(
                      'Paste the full callback URL. It is cleared immediately after this single submission.'
                    )}
                  </FieldDescription>
                  {form.formState.errors.callback_url && (
                    <FieldError>
                      {t('Enter a complete HTTP or HTTPS callback URL.')}
                    </FieldError>
                  )}
                </Field>
                <div className='flex justify-end'>
                  <Button type='submit' disabled={pending}>
                    {t('Submit authorization callback')}
                  </Button>
                </div>
              </FieldGroup>
            </form>
          )}
          {(receipt.data.status === 'failed' ||
            ((receipt.data.status === 'cancelled' ||
              receipt.data.status === 'unknown') &&
              reasonKey)) && (
            <Alert
              variant={
                receipt.data.status === 'failed' ? 'destructive' : 'default'
              }
            >
              <AlertDescription>
                {t(
                  reasonKey ??
                    'Account authorization failed. Review the credentials and egress, then start a new attempt.'
                )}
              </AlertDescription>
            </Alert>
          )}
          <details className='rounded-lg border p-3'>
            <summary className='cursor-pointer text-sm'>
              {t('Connection details')}
            </summary>
            <div className='pt-3'>
              <OAuthReceiptFacts receipt={receipt.data} />
            </div>
          </details>
          {errorMessage && (
            <Alert variant='destructive'>
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          )}
        </FieldGroup>
      )}
    </>
  )
}
