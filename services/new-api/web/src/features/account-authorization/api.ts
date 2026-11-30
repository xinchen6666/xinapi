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
import { isAxiosError } from 'axios'
import { t } from 'i18next'

import { AccountOAuthError } from '@/features/account-egress/oauth-api'
import type { AccountOAuthReceipt } from '@/features/account-egress/oauth-types'
import { api } from '@/lib/api'
import {
  getServerErrorSources,
  getServerErrorStatus,
  requireServerSuccess,
  safeServerErrorMessage,
} from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import type {
  AccountEgressResult,
  AccountEgressTarget,
  CredentialExportFormat,
  CredentialImport,
  AccountAutomaticLogin,
  CustomProxyCreate,
  CreatedCustomProxy,
} from './types'

type Result<T> = { success: boolean; data: T }
const prefix = '/api/account-egress'

export async function importAccountCredentials(
  input: CredentialImport,
  sessionId: string
): Promise<AccountOAuthReceipt> {
  try {
    const response = await api.post<Result<AccountOAuthReceipt>>(
      `${prefix}/credential-import`,
      input,
      {
        timeout: 80_000,
        singleUseAuthorization: true,
        expectedDashboardSession: sessionId,
        skipBusinessError: true,
      }
    )
    return requireServerSuccess(response.data).data
  } catch (error) {
    throw new AccountOAuthError(error)
  } finally {
    input.access_token = ''
    input.refresh_token = ''
    input.data = undefined
  }
}

export async function loginAccountAutomatically(
  input: AccountAutomaticLogin,
  sessionId: string
): Promise<AccountOAuthReceipt> {
  try {
    const response = await api.post<Result<AccountOAuthReceipt>>(
      `${prefix}/login`,
      input,
      {
        timeout: 190_000,
        singleUseAuthorization: true,
        expectedDashboardSession: sessionId,
        skipBusinessError: true,
      }
    )
    return requireServerSuccess(response.data).data
  } catch (error) {
    throw new AccountOAuthError(error)
  } finally {
    input.email = ''
    input.password = ''
    input.totp_secret = ''
  }
}

export async function createCustomProxy(
  input: CustomProxyCreate,
  sessionId: string
): Promise<CreatedCustomProxy> {
  try {
    const response = await api.post<Result<CreatedCustomProxy>>(
      `${prefix}/proxies`,
      input,
      {
        timeout: 30_000,
        singleUseAuthorization: true,
        expectedDashboardSession: sessionId,
        skipBusinessError: true,
      }
    )
    return requireServerSuccess(response.data).data
  } catch (error) {
    throw new AccountOAuthError(error)
  } finally {
    input.proxy_url = ''
  }
}

export async function switchAccountEgress(
  input: AccountEgressTarget & { account_id: string },
  sessionId: string
): Promise<AccountEgressResult> {
  try {
    const response = await api.post<Result<AccountEgressResult>>(
      `${prefix}/accounts/egress`,
      input,
      {
        timeout: 80_000,
        singleUseAuthorization: true,
        expectedDashboardSession: sessionId,
        skipBusinessError: true,
      }
    )
    return requireServerSuccess(response.data).data
  } catch (error) {
    throw new AccountOAuthError(error)
  }
}

const EXPORT_ERROR_KEYS: Record<string, string> = {
  account_export_session_changed:
    'Dashboard session changed. Start a new credential export from the current session.',
  account_export_format_invalid: 'Choose a supported account export format.',
  account_export_selection_invalid:
    'Choose between 1 and 200 distinct accounts.',
  account_export_provider_unsupported:
    'This export format supports OpenAI accounts.',
  account_export_selection_mismatch:
    'The exported accounts differ from the selected accounts. Refresh the account list.',
  account_export_fields_missing:
    'The selected format requires additional token fields. Choose token JSON to export the available credentials.',
  account_export_single_account_required:
    'Choose one account for Codex JSON, or CPA ZIP for multiple accounts.',
  account_export_client_incompatible:
    'Codex export requires credentials issued to the Codex OAuth client.',
}

class AccountCredentialExportError extends Error {
  readonly [safeServerErrorMessage] = true
  readonly status: number | undefined
  constructor(error: unknown) {
    const sources = getServerErrorSources(error)
    const code = sources.find((source) => typeof source.code === 'string')?.code
    const key =
      typeof code === 'string' && Object.hasOwn(EXPORT_ERROR_KEYS, code)
        ? EXPORT_ERROR_KEYS[code]
        : undefined
    super(key ?? 'Account credential export is unavailable')
    this.status = getServerErrorStatus(error)
  }
}

async function readExportError(blob: Blob, status: number): Promise<unknown> {
  if (blob.size <= 65_536) {
    try {
      const data: unknown = JSON.parse(await blob.text())
      if (
        data &&
        typeof data === 'object' &&
        'success' in data &&
        data.success === false
      ) {
        return { response: { status, data } }
      }
    } catch {
      return { status }
    }
  }
  return { status }
}

export async function exportAccountCredentials(
  accountIds: string[],
  format: CredentialExportFormat,
  sessionId: string
): Promise<void> {
  try {
    const response = await api.post<Blob>(
      `${prefix}/accounts/export`,
      { account_ids: accountIds, format },
      {
        responseType: 'blob',
        timeout: 80_000,
        singleUseAuthorization: true,
        expectedDashboardSession: sessionId,
        skipBusinessError: true,
      }
    )
    if (!sessionId || useAuthStore.getState().auth.session?.sid !== sessionId) {
      throw new AccountCredentialExportError({
        code: 'account_export_session_changed',
      })
    }
    const disposition = String(response.headers['content-disposition'] ?? '')
    if (!/^attachment(?:;|$)/i.test(disposition)) {
      throw new AccountCredentialExportError(
        await readExportError(response.data, response.status)
      )
    }
    let extension = 'txt'
    if (format === 'cpa_zip') extension = 'zip'
    else if (format === 'json' || format === 'sub2api' || format === 'codex') {
      extension = 'json'
    }
    let filename = `account-credentials-${Date.now()}.${extension}`
    const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1]
    const plain = /filename="?([^";]+)"?/i.exec(disposition)?.[1]
    try {
      const candidate = encoded ? decodeURIComponent(encoded) : plain
      if (candidate) {
        filename = Array.from(candidate, (character) => {
          const code = character.charCodeAt(0)
          return code < 32 ||
            code === 127 ||
            character === '/' ||
            character === '\\'
            ? '_'
            : character
        }).join('')
      }
    } catch {
      filename = `account-credentials-${Date.now()}.${extension}`
    }
    const url = URL.createObjectURL(response.data)
    const link = document.createElement('a')
    try {
      link.href = url
      link.download = filename
      document.body.append(link)
      link.click()
    } finally {
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
  } catch (error) {
    if (error instanceof AccountCredentialExportError) throw error
    if (isAxiosError(error) && error.response?.data instanceof Blob) {
      throw new AccountCredentialExportError(
        await readExportError(error.response.data, error.response.status)
      )
    }
    throw new AccountCredentialExportError(error)
  }
}

export function credentialExportErrorMessage(error: unknown): string {
  if (error instanceof AccountCredentialExportError) return t(error.message)
  return t('Account credential export is unavailable')
}
