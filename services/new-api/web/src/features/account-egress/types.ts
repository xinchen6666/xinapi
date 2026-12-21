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
import type { AccountEgressMode } from '@/features/account-authorization/types'

export type AccountSummary = {
  total: number
  normal: number
  quotaPaused: number
  quotaExhausted: number
  rateLimited: number
  disabled: number
  error: number
}

export type Account = {
  id: string
  name: string
  provider: string
  authenticationKind?: string
  hasLoginCredentials?: boolean
  status: string
  enabled: boolean
  planType: string | null
  outboundProxyId: string | null
  egressMode?: AccountEgressMode
  routeGeneration?: number
}

export type EgressProxy = {
  id: string
  name: string
  enabled: boolean
  accountCount: number
  hasAuthentication: boolean
}

export type ListPage<T> = {
  items: T[]
  page: {
    page: number
    pageSize: number
    total: number
    totalPages: number
  }
}
