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
import type { AccountOAuthProvider } from '@/features/account-egress/oauth-types'

export type EgressMode = 'direct' | 'subscription_node' | 'custom_proxy'
export type AccountEgressMode = EgressMode | 'inherit'

export type EgressSelection = {
  egress_mode: EgressMode
  source_id: string
  node_id: string
  proxy_id: string
}

export type AccountEgressTarget = {
  egress_mode: EgressMode
  source_id?: string
  node_id?: string
  proxy_id?: string
}

export type CredentialImportMethod = 'access_token' | 'refresh_token' | 'json'

export type CredentialImport = AccountEgressTarget & {
  provider: AccountOAuthProvider
  name: string
  account_id?: string
  access_token?: string
  refresh_token?: string
  data?: Record<string, unknown>
}

export type AccountAutomaticLogin = Partial<AccountEgressTarget> & {
  provider: 'openai'
  name: string
  account_id?: string
  email: string
  password: string
  totp_secret?: string
}

export type CustomProxyCreate = {
  name: string
  proxy_url: string
}

export type CreatedCustomProxy = {
  id: string
  name: string
}

export type CredentialExportFormat =
  | 'access_token'
  | 'refresh_token'
  | 'json'
  | 'sub2api'
  | 'codex'
  | 'cpa_zip'

export type AccountEgressResult = {
  account_id: string
  egress_mode: EgressMode
  proxy_id?: string | null
  route_generation: number
  config_revision: number
}
